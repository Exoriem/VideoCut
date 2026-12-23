// Renders build/icon.svg to build/icon.png (256x256) using Electron's canvas
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), 'utf8');
  const w = new BrowserWindow({ width: 300, height: 300, show: false });
  await w.loadURL('data:text/html,<html><body></body></html>');
  const url = await w.webContents.executeJavaScript(`new Promise(r=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=256;c.getContext('2d').drawImage(i,0,0,256,256);r(c.toDataURL('image/png'))};i.src='data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'})`);
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
