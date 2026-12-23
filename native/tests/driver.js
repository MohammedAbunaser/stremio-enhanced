(()=>{
 const base='FIXTURE_URL'
 const original=fetch.bind(window)
 const create=document.createElement.bind(document)
 document.createElement=(name,...args)=>{
   const start=performance.now()
   const value=create(name,...args)
   if(name==='video') emit('create-video-'+Math.round(performance.now()-start))
   return value
 }
 const canPlay=HTMLMediaElement.prototype.canPlayType
 HTMLMediaElement.prototype.canPlayType=function(type){
   const start=performance.now()
   const value=canPlay.call(this,type)
   if(performance.now()-start>15)emit('canPlay-'+Math.round(performance.now()-start))
   return value
 }
 let started=false
 const post=Worker.prototype.postMessage
 Worker.prototype.postMessage=function(m,...other){
    const request=m?.request
    if(started&&request){
        if(request.path[0]==='getState') emit('model-'+request.args[0])
        if(request.path[0]==='decodeStream') emit('decode')
        if(request.path[0]==='dispatch' && request.args[1]==='player') emit('player-action')
    }
    return post.call(this,m,...other)
 }
 const emit=s=>original(base+'/'+encodeURIComponent(s)).catch(()=>{})
 window.addEventListener('error',e=>emit('error '+e.message))
 window.addEventListener('unhandledrejection',e=>emit('rejected '+String(e.reason)))
 window.fetch=(input,...rest)=>{
   const u=String(input?.url||input)
   if(u.endsWith('/native-media'))emit('media-session')
   if(u.includes('/hlsv2/'))emit('hls')
   if(u.endsWith('/disk-media'))emit('cache-probe')
   return original(input,...rest)
 }
 addEventListener('DOMContentLoaded',async()=>{
    if(window.chrome?.webview){
        emit('native')
        window.chrome.webview.addEventListener('message', ev=>{
            const {args}=JSON.parse(ev.data)
            if(!args)return
            const [evt,p]=args
            if(evt==='linux-timing')emit('timing-'+JSON.stringify(p))
            if(evt==='mpv-event-video-ready')emit('ready-'+JSON.stringify(p))
            if(evt==='mpv-prop-change'&&['hwdec-current','video-codec','duration','audio-codec-name'].includes(p.name))
                emit(p.name+' '+p.data)
            if(evt==='mpv-prop-change'&&p.name==='track-list'&&p.data?.length)
                emit('tracks '+p.data.map(t=>t.type).join(','))
        })
    }
    for(let i=0;i<200 && document.querySelectorAll('#app *').length<25;i++)await new Promise(r=>setTimeout(r,50))
    emit('elements '+document.querySelectorAll('#app *').length)
    await new Promise(r=>setTimeout(r,400))
    emit('ready')
    async function poll(){
        try{
            const target=await (await original(base+'/poll')).text()
            if(target==='open'){
                const t=performance.now()
                setTimeout(()=>{
                    for(const r of performance.getEntriesByType('resource')){
                        if(r.startTime>t-5 && r.name.startsWith(location.origin) && /[.](js|css|wasm)$/.test(r.name))
                          emit('asset '+r.name.split('/').pop()+' '+Math.round(r.startTime-t)+'+'+Math.round(r.duration))
                    }
                },1800)
                const load=window.sourceLoad
                window.sourceLoad=()=>{emit('load'); load?.()}
                started=true
                emit('open')
                window.sourceStart?.()
                location.hash='#/player/ENCODED_MEDIA'
                setTimeout(()=>emit('status '+document.body.innerText.slice(0,100)+' videos='+document.querySelectorAll('video').length),2000)
            }else if(target==='focus-controls'){
                window.preparePlayerKeys()
            }else if(target){
                document.querySelector('[class*="slider-container"]')?.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:340,clientY:550}))
                const sliders=[...document.querySelectorAll('[class*="slider-container"]')].sort((a,b)=>b.offsetWidth-a.offsetWidth)
                const bar=sliders[0]
                if(!bar||bar.offsetWidth<300)throw Error('timeline unavailable')
                const box=bar.getBoundingClientRect()
                const opts={clientX:Math.round(box.x+box.width*Number(target)/180),clientY:box.y+box.height/2,button:0,bubbles:true}
                emit('seek-'+target)
                bar.dispatchEvent(new MouseEvent('mousedown',opts))
                window.dispatchEvent(new MouseEvent('mouseup',opts))
            }
        }catch(e){emit('poll '+e.message)}
        setTimeout(poll,35)
    }
    poll()
 })
})()
