import {Readable} from 'node:stream'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
import http from 'node:http'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
const chunk=2**21, media=Buffer.alloc(chunk*10)
for(let i=0;i<media.length;i++)media[i]=i%251
for(const file of ['httpDiskCache.before-stream','httpDiskCache']){
 const root=await fs.mkdtemp('/tmp/se-range-')
 const {createHttpDiskCache}=await import('./'+file+'.mjs')
 let bytes=0
 const cache=createHttpDiskCache({getSettings:async()=>({cacheRoot:root,cacheSize:1e8}),requestRange:async(input,h,signal)=>{
    const [,start,end]=h.Range.match(/(\d+)-(\d+)/).map(Number)
    await wait(35,null,{signal})
    const response=Readable.from((async function*(){
      for(let i=start;i<=end;i+=65536){
        await wait(8,null,{signal})
        const data=media.subarray(i,Math.min(end+1,i+65536))
        bytes+=data.length
        yield data
      }
    })())
    response.statusCode=206
    response.headers={'content-type':'video/mp4','content-range':'bytes '+start+'-'+end+'/'+media.length}
    return {response,url:new URL(input)}
 }})
 const id=await cache.register('https://example.org/a')
 const server=http.createServer((req,res)=>cache.serve(id,req,res,{}))
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
 for(const [offset,length] of [[0,32768],[chunk*3-16384,65536],[chunk*5+123,65536],[chunk*7,chunk],[chunk*7+1000,512],[chunk*4-333,chunk*2+1032],[media.length-400,400]]){
    bytes=0
    const t=performance.now()
    const r=await fetch('http://127.0.0.1:'+server.address().port,{headers:{Range:'bytes='+offset+'-'+(offset+length-1)}})
    const first=Math.round(performance.now()-t)
    assert.equal(r.status,206)
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),media.subarray(offset,offset+length))
    console.log(file,offset,first+'ms',bytes+' bytes')
    await wait(50)
 }
 }finally{server.close();cache.close();await wait(100);await fs.rm(root,{recursive:true,force:true})}
}
