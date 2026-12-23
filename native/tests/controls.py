import os, subprocess, time, json
from pathlib import Path


def key(*keys):
    # Only send events to the disposable test compositor.
    home=Path(os.environ['SE_TEST_HOME'])
    assert home==Path(os.environ['XDG_RUNTIME_DIR']) and home.name.startswith('run.')
    assert (home/os.environ['WAYLAND_DISPLAY']).is_socket()
    subprocess.run(['wtype',*keys],check=True,timeout=5)


def check_keys(events):
    def changes(start, prop):
        rows=[message.split(' ',4) for message,at in events.copy().items()
              if message.startswith('input ') and at>=start]
        return [row[4] for row in sorted(rows,key=lambda x:int(x[1])) if row[3]==prop]

    start=time.monotonic()
    # Some input paths emit a release/press pair on every repeat.
    if os.getenv('PAIRED_REPEAT'):
        repeat=['-p','space','-s','2','-P','space','-s','23']
        key('-s','150','-P','space','-s','240',*(repeat*42),'-p','space','-s','110')
    else:
        key('-s','150','-P','space','-s','1410','-p','space','-s','120')
    time.sleep(.3)
    pause=changes(start,'pause')
    speed=changes(start,'speed')
    print('hold changes',pause,speed,flush=True)
    assert len(changes(start,'keydown')) > 4, 'test keyboard did not repeat'
    assert not pause, 'holding Space toggled pause'
    assert [float(x) for x in speed]==[float(os.getenv('HOLD_RATE','2.5')),float(os.getenv('BASE_RATE','1'))], 'incorrect speed during hold or release'
    assert not changes(start,'keypress'), 'Space repeated into focused player controls'
    start=time.monotonic()
    key('-s','150','-k','space','-s','300','-k','space','-s','80')
    time.sleep(.3)
    assert changes(start,'pause')==['true','false'], 'a short Space tap should toggle pause once'
    assert not changes(start,'speed')


def check_close(process, home):
    socket=next(home.glob('sway-ipc.*.sock'))
    def sway(*args):
        return json.loads(subprocess.check_output(['swaymsg','-s',str(socket),'-r',*args],timeout=1))
    def mapped(node):
        return node.get('pid')==process.pid or any(mapped(child) for child in node['nodes']+node['floating_nodes'])
    shortcut=os.getenv('CLOSE_KEY','q')
    assert shortcut in ('q','w')
    assert mapped(sway('-t','get_tree')), 'test app must be mapped before close'
    assert sway('bindsym','Mod4+'+shortcut,'kill')[0]['success']
    start=time.monotonic()
    key('-M','logo','-k',shortcut,'-m','logo')
    while mapped(sway('-t','get_tree')):
        assert time.monotonic()-start<3, 'window still visible three seconds after close'
        time.sleep(.01)
    hidden=round((time.monotonic()-start)*1000)
    print('unmapped ms',hidden,flush=True)
    status=process.wait(timeout=3)
    elapsed=round((time.monotonic()-start)*1000)
    print('exit ms',elapsed,'status',status,flush=True)
    assert status==0 and hidden<300 and elapsed<1500, 'close should promptly unmap and exit cleanly'
