// One-time offline transfer from the retired Electron build. Only reads a private
// copy of Stremio's own storage, never starts its UI server or navigates online.
// Never send credentials through arguments, logs, or a plaintext export file.
const {app, BrowserWindow, protocol} = require('electron');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
process.umask(0o077);
const profile=path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(),'.config'),'Stremio Enhanced');
const runtime=fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR||os.tmpdir(),'se-transfer-'));
app.setPath('userData',runtime);
app.commandLine.appendSwitch('disable-background-networking');
app.on('quit',()=>fs.rmSync(runtime,{recursive:true,force:true}));
app.on('window-all-closed',()=>{});
const program=path.join(__dirname,'..','target','release','stremio-enhanced');
async function transfer(mode,payload) {
    const child=spawn(program,[mode],{stdio:['pipe','pipe','ignore']});
    const done=new Promise((resolve,reject)=>{
        let text='';
        child.stdout.on('data',s=>{text+=s});
        child.on('error',reject);
        child.on('exit',code=>{
            try{
                if(code!==0) throw Error();
                const summary=JSON.parse(text.split('PROFILE ').pop());
                const {matching,written,fonts,integrations}=summary;
                if(![matching,written,fonts,integrations].every(Number.isInteger)) throw Error();
                console.log(mode,{matching,written,fonts,integrations});
                resolve(summary);
            }catch{reject(Error('Native import failed'))}
        });
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(payload));
    return done;
}
app.whenReady().then(async()=>{
    if(fs.existsSync(path.join(profile,'SingletonSocket'))) throw Error('Old app still open');
    fs.mkdirSync(path.join(runtime,'IndexedDB'),{recursive:true});
    fs.cpSync(path.join(profile,'Local Storage'),path.join(runtime,'Local Storage'),{recursive:true});
    for(const ext of ['leveldb','blob']){
        const name='http_localhost_8080.indexeddb.'+ext;
        const file=path.join(profile,'IndexedDB',name);
        if(fs.existsSync(file)) fs.cpSync(file,path.join(runtime,'IndexedDB',name),{recursive:true});
    }
    protocol.handle('http',()=>new Response('<!doctype html><title>Local migration</title>',{headers:{'Content-Type':'text/html'}}));
    protocol.handle('https',()=>new Response('',{status:403}));
    const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
    await win.loadURL('http://localhost:8080/');
    const data=await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{
        const request=indexedDB.open('stremio-subtitle-fonts',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('fonts',{keyPath:'family'});
        request.onerror=reject;
        request.onsuccess=()=>{
            const all=request.result.transaction('fonts').objectStore('fonts').getAll();
            all.onerror=reject;
            all.onsuccess=()=>resolve({settings:Object.fromEntries(Object.entries(localStorage)),fonts:all.result.map(({name,family,bytes})=>{
                const arr=new Uint8Array(bytes);
                let text='';
                for(let i=0;i<arr.length;i+=8192)text+=String.fromCharCode(...arr.subarray(i,i+8192));
                return {name,family,bytes:btoa(text)};
            })});
        };
    })`);
    win.destroy();
    const count=Object.keys(data.settings).length;
    if(!count || !data.settings.stremio_enhanced_settings_v1)throw Error('Profile not found');
    console.log('Source entries',count,'fonts',data.fonts.length);
    await transfer('--import-profile',data);
    const check=await transfer('--verify-profile',data);
    if(check.matching!==count || check.fonts!==data.fonts.length) throw Error('Existing settings differ');
    app.quit();
}).catch(()=>{
    console.error('The profile transfer did not verify. No existing preferences were replaced.');
    process.exitCode=1;
    app.quit();
});
