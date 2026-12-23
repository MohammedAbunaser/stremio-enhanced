const {app, BrowserWindow, dialog, shell} = require('electron')
const {spawn} = require('node:child_process')
const {join} = require('node:path')
const {mkdirSync} = require('node:fs')
const {createInterface} = require('node:readline')
const test = process.env.SE_TEST === '1'
if(test) app.setPath('userData',require('node:fs').mkdtempSync(join(app.getPath('temp'),'stremio-test-')))
const origin = test?'http://localhost:18081':'http://localhost:8080'
let win, closing = false
const children = []
function fail(error) {
    if (closing) return
    closing = true
    console.error(error)
    if (!test) dialog.showErrorBox('Stremio Enhanced', String(error))
    process.exitCode = 1; app.quit()
}
function start(file, markers) {
    const data = join(app.getPath('userData'), 'server')
    mkdirSync(data, {recursive:true})
    return new Promise((resolve,reject) => {
        const child = spawn('node', [join(__dirname,'tools',file)], {
            env:{...process.env, APP_PATH:data, NO_HTTPS_SERVER:'1', PORT:test?'18081':'8080',
                 PROXY_PORT:test?'22471':'11471', STREMIO_ENHANCED_STREAMING_PORT:test?'22470':'11470'},
            stdio:['ignore','pipe','inherit']
        })
        children.push(child)
        child.on('error',fail)
        child.on('exit',()=>fail(file+' stopped. Check ports 8080, 11470 and 11471 and your Node.js installation.'))
        const timer = setTimeout(()=>reject(Error(file+' startup timed out')),20000)
        createInterface({input:child.stdout}).on('line',line=>{
            markers = markers.filter(marker=>!line.includes(marker))
            if (!markers.length) {clearTimeout(timer); resolve()}
        })
    })
}
app.on('before-quit',()=>{closing=true; for(const child of children) child.kill()})
app.on('window-all-closed',()=>app.quit())
app.on('second-instance',()=>{win?.restore(); win?.focus()})
if (!app.requestSingleInstanceLock()) app.quit()
else app.whenReady().then(async()=>{
    await Promise.all([
        start('stremio-enhanced-server.cjs',['EngineFS server started at http://127.0.0.1:'+(test?22470:11470)]),
        start('serve-build.mjs',['UI serving at','CORS proxy listening at'])
    ])
    win = new BrowserWindow({width:1280,height:800,show:!test,autoHideMenuBar:true,
        backgroundColor:'#15122b',icon:join(__dirname,'stremio_enhanced.png'),
        webPreferences:{backgroundThrottling:!test,sandbox:true,contextIsolation:true,nodeIntegration:false}})
    const web = win.webContents
    function external(url) {
        if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(console.error)
    }
    web.setWindowOpenHandler(({url})=>{external(url); return {action:'deny'}})
    web.on('will-navigate',(event,url)=>{
        if(new URL(url).origin!==origin){event.preventDefault();external(url)}
    })
    if(test) web.session.webRequest.onBeforeRequest(({url},cb)=>cb({cancel:/^https?:/i.test(url) && !url.startsWith(origin+'/') && !url.startsWith('http://127.0.0.1:22471/')}))
    if(test) web.on('console-message',(event)=>console.log(event.message?.slice(0,150)))
    win.loadURL(origin+'/').catch(fail)
    if(test){
        await new Promise(resolve=>setTimeout(resolve,5000))
        const html=require('node:fs').readFileSync(join(__dirname,'web/node_modules/@stremio/stremio-video/src/HTMLVideo/HTMLVideo.js'),'utf8')
        const patched=require('./web/tools/linux.cjs')(html)
        const audioTest=patched.slice(patched.indexOf("var videoElement = document.createElement('video');"),patched.indexOf('videoElement.linuxLevel = setLevel;'))
        const result = await web.executeJavaScript(`(async()=>{
            const video = document.createElement("video")
            video.muted = true
            video.src = "/test.webm"
            await video.play()
            await new Promise(resolve=>setTimeout(resolve,500))
            if (!video.currentTime) throw Error("video stalled")
            function onPropChanged(){}
            ${audioTest}
            videoElement=video
            for(const value of [0,50,100,150,200]){
                setLevel(value)
                if(Math.round(videoElement.volume*(gain?.gain.value??1)*100)!==value) throw Error('Bad level '+value)
            }
            audio.close()
            window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,shiftKey:true,code:'KeyI'}))
            if(!document.body.innerText.includes('Playback insights')) throw Error('Missing overlay')
            const settings = await (await fetch("http://127.0.0.1:22471/settings")).json()
            return [document.body.innerText.slice(0,180),document.querySelectorAll('#app *').length,settings.options.length]
        })()`)
        console.log('UI and settings',result)
        if(result[1]<=5 || !result[2]) return fail('UI missing')
        app.quit()
    }
}).catch(fail)
