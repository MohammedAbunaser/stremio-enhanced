// Isolated comparison with the previous Linux player, no personal profile.
const {app,BrowserWindow}=require('electron')
const {join}=require('node:path')
app.setPath('userData',process.env.SE_TEST_HOME)
let win
app.whenReady().then(()=>{
  win=new BrowserWindow({width:1280,height:720,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
  win.webContents.setAudioMuted(true)
  win.webContents.session.webRequest.onBeforeRequest(({url},cb)=>cb({cancel:/^https?:/i.test(url)&&!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)}))
  win.webContents.on('console-message',event=>console.log(event.message?.slice(0,200)))
  win.loadURL('http://localhost:8080/')
})
