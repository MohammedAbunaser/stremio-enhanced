"""Measure action-to-visible-frame on a private compositor. Only generated media is served."""
import base64, http.server, json, os, pathlib, re, shutil, signal, socket, subprocess, sys, threading, time, urllib.parse, zlib
from contextlib import contextmanager
from pathlib import Path

N=Path(__file__).resolve().parents[1]
ROOT=N.parent
HOME=Path(os.environ['SE_TEST_HOME']).resolve()
assert HOME.parent == N/'.dev' and HOME.name.startswith('run.') and HOME == Path(os.environ['XDG_RUNTIME_DIR'])
assert (HOME/os.environ['WAYLAND_DISPLAY']).is_socket()
MODE=sys.argv[1]
controls=os.getenv('CONTROLS')
shell=os.getenv('TEST_SHELL','cef' if controls else 'webkit')
assert shell in ('cef','webkit')
filename=sys.argv[2] if len(sys.argv)>2 else 'multi.mkv'
assert re.match(r'^[a-z0-9_-]+\.(mkv|mp4)$', filename)
video=N/'.dev/media'/filename
assert video.exists()
delay=float(os.getenv('RTT','0.060'))
speed=float(os.getenv('MBPS','80'))*125000
events={}
commands=[]
requests=[]
redirects=[]
signed=os.getenv('SIGNED')=='1'
expire=signed and os.getenv('EXPIRE')=='1'
invalidations=[]
now=time.monotonic
class Endpoint(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*args): pass
    def handle(self):
        try: super().handle()
        except (ConnectionResetError,BrokenPipeError): pass
    def do_HEAD(self): self.do_GET()
    def do_GET(self):
        try:self.handle_request()
        except (BrokenPipeError,ConnectionResetError):self.close_connection=True
    def handle_request(self):
        if self.path=='/resolve':
            redirects.append(self.headers.get('User-Agent','unknown')[:16])
            time.sleep(float(os.getenv('PROVIDER_DELAY','.22')))
            self.send_response(302)
            self.send_header('Location',source+'/file?ticket='+str(len(redirects)))
            self.send_header('Content-Length','0')
            self.send_header('Access-Control-Allow-Origin','*')
            self.end_headers()
            return
        if self.path=='/file' or self.path.startswith('/file?ticket='):
            if expire and self.path.endswith('ticket=1') and 'seek-135' in events:
                invalidations.append(True)
                self.send_response(403)
                self.send_header('Content-Length','0')
                self.end_headers()
                return
            size=video.stat().st_size
            spec=self.headers.get('Range')
            m=re.fullmatch(r'bytes=(\d+)-(\d*)',spec or '')
            pos,end=(int(m[1]),min(size,int(m[2])+1 if m[2] else size)) if m else (0,size)
            if pos>=size: self.send_error(416);return
            requests.append([pos,end,self.headers.get('User-Agent','')[:16]])
            if len(requests)<8: print('range',round((now()-events.get('open',now()))*1000),pos,end,flush=True)
            time.sleep(delay)
            self.send_response(206 if m else 200)
            if m:self.send_header('Content-Range',f'bytes {pos}-{end-1}/{size}')
            self.send_header('Accept-Ranges','bytes')
            self.send_header('Content-Type','video/mp4' if filename.endswith('.mp4') else 'video/x-matroska')
            self.send_header('Content-Length',str(end-pos))
            self.send_header('Access-Control-Allow-Origin','*')
            self.end_headers()
            if self.command=='HEAD':return
            with video.open('rb') as f:
                f.seek(pos)
                while pos<end:
                    b=f.read(min(end-pos,65536))
                    if not b:break
                    time.sleep(len(b)/speed)
                    self.wfile.write(b)
                    pos+=len(b)
            return
        if self.path=='/poll':
            data=commands.pop(0) if commands else ''
        else:
            event=urllib.parse.unquote(self.path[1:])[:320]
            if event not in events:
                events[event]=now()
                print('event',round((now()-events.get('open',now()))*1000),event,flush=True)
            data=''
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin','*')
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(data.encode())))
        self.end_headers()
        self.wfile.write(data.encode())

server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Endpoint)
threading.Thread(target=server.serve_forever,daemon=True).start()
url=f'http://127.0.0.1:{server.server_port}'
source=url.replace('127.0.0.1','fixture.test') if signed else url
stream={'url':source+('/resolve' if signed else '/file'),'name':'Test','behaviorHints':{'filename':filename,'videoSize':video.stat().st_size}}
encoded=urllib.parse.quote(base64.b64encode(zlib.compress(json.dumps(stream).encode())).decode(),safe='')
ui=HOME/'ui'
src=ROOT/('build-linux' if MODE=='baseline' else os.getenv('TEST_BUILD','web/build'))
ui.mkdir()
for child in src.iterdir():
    if child.name=='index.html' or child.name.startswith('service-worker'): continue
    if child.is_dir():shutil.copytree(child,ui/child.name,copy_function=os.link)
    else:os.link(child,ui/child.name)
markup=re.sub(r'<script [^>]*src="(?:https?:)?//[^>]*></script>','',(src/'index.html').read_text())
driver=(N/'tests/driver.js').read_text().replace('FIXTURE_URL',url).replace('ENCODED_MEDIA',encoded)
if controls:
    setup=(N/'tests/controls.js').read_text().replace('FIXTURE_URL',url)
    setup=setup.replace('HOLD_RATE',str(float(os.getenv('HOLD_RATE','2.5'))))
    driver=setup.replace('BASE_RATE',str(float(os.getenv('BASE_RATE','1'))))+'\n'+driver
policy="""<meta http-equiv="Content-Security-Policy" content="default-src 'self' http://127.0.0.1:* http://localhost:* blob: data: 'unsafe-eval' 'unsafe-inline';">"""
(ui/'index.html').write_text(markup.replace('<head>','<head>'+policy+'<script>'+driver+'</script>'))
env={**os.environ,'SE_SILENT':'1','HOME':str(HOME),'SE_BUILD_DIR':str(ui),'APP_PATH':str(HOME/'server'),'NO_HTTPS_SERVER':'1','STREMIO_ENHANCED_STREAMING_PORT':'11470','PORT':'8080','PROXY_PORT':'11471'}
if signed:
    env['SE_FIXTURE_PORT']=str(server.server_port)
    env['NODE_OPTIONS']='--require='+str(N/'tests/mock-cdn.cjs')
(HOME/'server').mkdir()
processes=[]
def start(args,name):
    f=open(HOME/(name+'.log'),'w')
    processes.append(subprocess.Popen(args,cwd=ROOT,env=env,stdout=f,stderr=f,start_new_session=True))
def snap(name):
    subprocess.run(['grim',str(HOME/(name+'.png'))],check=False)
def wait_event(name,limit=15):
    until=now()+limit
    while now()<until:
        if name in events:return events[name]
        if processes[-1].poll()!=None:raise AssertionError(('process exited',processes[-1].returncode))
        time.sleep(.02)
    raise AssertionError('did not reach '+name)
def frame(colour,start,limit=14):
    last=None
    while now()-start<limit:
        pixels=subprocess.check_output(['grim','-t','ppm','-g','300,290 8x8','-']).split(b'\n',3)[3]
        rgb=[sum(pixels[i::3])//64 for i in range(3)]
        code=''.join('1' if p>max(rgb)*.66 else '0' for p in rgb)
        if max(rgb)>75 and min(rgb)<65 and code==colour:
            return round((now()-start)*1000)
        last=rgb
        time.sleep(.015)
    raise AssertionError(('No visible frame',colour,last))
try:
    for port in (8080,11470,11471):
        with socket.socket() as check:
            check.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            check.bind(('127.0.0.1',port))
    if MODE=='baseline':
        start(['node','tools/stremio-enhanced-server.cjs'],'server')
        start(['node','tools/serve-build.mjs'],'web')
        time.sleep(1)
        start(['electron43','--ozone-platform=wayland',str(N/'tests/baseline.cjs')],'app')
    else:
        exe='stremio-enhanced-cef' if shell=='cef' else 'stremio-enhanced'
        # No desktop keyring on the headless compositor. This temporary
        # profile contains only synthetic settings and no account data.
        args=['--password-store=basic'] if shell=='cef' else []
        start([str(N/'target'/MODE/exe),*args],'app')
    wait_event('ready',20)
    snap('board')
    if controls=='idle':
        from controls import check_close
        check_close(processes[-1], HOME)
        sys.exit(0)
    commands.append('open')
    t=wait_event('open')
    if controls=='loading':
        from controls import check_close
        wait_event('load',5)
        while not redirects and now()-t<3:time.sleep(.01)
        assert redirects and not requests, 'must close during a delayed provider response'
        check_close(processes[-1], HOME)
        sys.exit(0)
    result={'open':frame('100',t,25)}
    print('first frame',result,flush=True)
    time.sleep(.5)
    snap('initial')
    if controls:
        from controls import check_keys, check_close
        if controls=='space':
            commands.append('focus-controls')
            wait_event('control-focused',3)
            wait_event('base-rate',3)
            time.sleep(.12)
            check_keys(events)
        check_close(processes[-1], HOME)
        sys.exit(0)
    for seek,colour in [(135,'101'),(35,'010'),(95,'110'),(165,'011'),(65,'001'),(5,'100')]:
        commands.append(str(seek))
        t=wait_event('seek-'+str(seek),5)
        result[str(seek)]=frame(colour,t,16)
        print('visible',seek,result[str(seek)],flush=True)
        time.sleep(.4)
    snap('final')
    print('timing ms',result,flush=True)
    (HOME/'timing.json').write_text(json.dumps(result))
    if MODE=='baseline':
        assert 'native' not in events
        sys.exit(0)
    if signed:
        assert 'media-session' in events, 'media alias was not registered'
        assert len(redirects)==(2 if expire else 1), 'unexpected provider visit count'
        if expire:assert len(invalidations)>0, 'did not encounter an expired signed link'
    assert events['load']-events['open']<0.45, 'UI spent too long preparing player state'
    assert 'native' in events, 'no native bridge, HTML playback is still in use'
    assert 'hls' not in events, 'native direct stream took a conversion detour'
    assert 'cache-probe' not in events, 'disk cache probe still gating direct playback'
    assert result['open'] < 2200 and max(list(result.values())[1:])<1600, 'visible frame budget exceeded'
except Exception:
    snap('failure')
    raise
finally:
    if signed:print('provider visits',len(redirects),redirects,flush=True)
    print(len(requests),'requests',requests[:12],flush=True)
    for p in reversed(processes):
        if p.poll() is not None:continue
        try:os.killpg(p.pid,signal.SIGTERM)
        except ProcessLookupError:pass
        try:p.wait(3)
        except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL)
    server.shutdown()
