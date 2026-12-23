import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import http from 'node:http';
import { once } from 'node:events';
import { createNativeMedia } from '../../tools/nativeMedia.mjs';

const file='https://provider.example/path/stream';
const cdn='https://cdn.example/signed';
const bytes=Buffer.alloc(640000, 0x32);
async function fixture(t, fn) {
    const log=[];
    const media=createNativeMedia({requestRange: async (url, headers, signal) => {
        log.push([String(url), headers.Range]);
        const [,a,b] = /^bytes=(\d+)-(\d*)$/.exec(headers.Range);
        const start=Number(a), end=b===''?bytes.length-1:Number(b);
        const response=Readable.from([bytes.subarray(start,end+1)]);
        response.headers={'content-length':String(end-start+1),'content-range':'bytes '+start+'-'+end+'/'+bytes.length,
            'set-cookie':'SECRET', 'content-type':'video/mp4', etag:'"file1"'};
        response.statusCode=206;
        const result={url:new URL(cdn),response};
        if(fn)await fn(result, log, signal);
        return result;
    }});
    const token=media.register(file);
    const server=http.createServer((req,res)=>media.serve(token,req,res,{}));
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(()=>{ server.closeAllConnections(); server.close(); });
    const range=(value,method='GET')=>fetch('http://127.0.0.1:'+server.address().port+'/',{method, headers:{range:value}});
    return {token,media,log,range};
}
test('no preflight to provider and one resolution for concurrent reads',async t=>{
    const {range,log,media,token}=await fixture(t,async (_,logs)=>{
        if(logs.length===1)await new Promise(r=>setTimeout(r,30));
    });
    assert.equal(log.length,0);
    const [a,b]=await Promise.all([range('bytes=0-101'),range('bytes=222222-222250')]);
    assert.equal(a.status,206);
    assert.equal((await a.arrayBuffer()).byteLength,102);
    assert.equal((await b.arrayBuffer()).byteLength,29);
    assert.equal(b.headers.get('set-cookie'),null);
    assert.deepEqual(log,[[file,'bytes=0-101'],[cdn,'bytes=222222-222250']]);
    media.release(token);
    assert.equal((await range('bytes=20-30')).status,404);
});
test('expired ticket is resolved once and retried at the same byte',async t=>{
    const {range,log}=await fixture(t,({response},log)=>{
        if(log.length===2)response.statusCode=403;
    });
    await (await range('bytes=0-15')).arrayBuffer();
    const r=await range('bytes=360000-360099');
    assert.equal(r.status,206);
    assert.equal((await r.arrayBuffer()).byteLength,100);
    assert.deepEqual(log,[[file,'bytes=0-15'],[cdn,'bytes=360000-360099'],[file,'bytes=360000-360099']]);
});
test('refuses invalid targets, local addresses, playlists and multipart ranges',async t=>{
    const {media,range,log}=await fixture(t);
    for(const url of ['file:///tmp/v','https://user:pass@public.example/v','http://127.0.0.1/a',
        'http://[::1]/','http://10.2.3.4/', 'http://localhost/path', 'https://example.org/live.m3u8?hi=1',
        'http://127.0.0.1:11471/native-media/x', 'ftp://host/file', null, undefined]) {
        assert.equal(media.register(url), null);
    }
    assert.equal((await range('bytes=0-10,250-400')).status,416);
    assert.equal(log.length,0);
});
test('refuses to splice a different file into a live session',async t=>{
    const {range}=await fixture(t,({response},log)=>{
        if(log.length===2)response.headers.etag='"file2"';
    });
    await (await range('bytes=0-15')).arrayBuffer();
    const r=await range('bytes=330000-330099');
    assert.equal(r.status,502);
});
