// VideoCut - main process
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const { pipeline } = require('stream');
const { spawn, execFile } = require('child_process');

const AUTHOR_URL = 'https://github.com/Exoriem';
let win = null;
let mediaPorts = [];
const mediaToken = crypto.randomBytes(16).toString('hex');
const tempDir = path.join(os.tmpdir(), 'videocut');
fs.mkdirSync(tempDir, { recursive: true });

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

// ---------------------------------------------------------------- ffmpeg paths
function fixAsar(p) {
  return p ? p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep) : p;
}
function canRun(bin) {
  return new Promise((resolve) => {
    try { execFile(bin, ['-version'], { windowsHide: true, timeout: 8000 }, (err) => resolve(!err)); } catch { resolve(false); }
  });
}
async function firstRunnable(list) {
  for (const bin of list) if (bin && await canRun(bin)) return bin;
  return null;
}
let ffmpegPath = null, ffprobePath = null;
async function resolveBinaries(custom) {
  const candidatesFF = [];
  const candidatesFP = [];
  if (custom && custom.trim()) {
    const dir = fs.existsSync(custom) && fs.statSync(custom).isDirectory() ? custom : path.dirname(custom);
    candidatesFF.push(path.join(dir, 'ffmpeg.exe'));
    candidatesFP.push(path.join(dir, 'ffprobe.exe'));
  }
  candidatesFF.push('ffmpeg');
  candidatesFP.push('ffprobe');
  try { candidatesFF.push(fixAsar(require('ffmpeg-static'))); } catch {}
  try { candidatesFP.push(fixAsar(require('ffprobe-static').path)); } catch {}
  [ffmpegPath, ffprobePath] = await Promise.all([firstRunnable(candidatesFF), firstRunnable(candidatesFP)]);
}

// ---------------------------------------------------------------- media server (range requests, CORS)
const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.ogg': 'video/ogg', '.ogv': 'video/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.flac': 'audio/flac', '.opus': 'audio/ogg', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp'
};
// Chromium opens at most 6 connections per host and port and a loaded <video> keeps one, so the media is served on several ports
const MEDIA_PORTS = 12;
const sendFile = (res, file, opts) => pipeline(fs.createReadStream(file, { highWaterMark: 512 * 1024, ...opts }), res, () => {}); // closes the file when a seek aborts the request
async function startMediaServer() {
  const one = () => new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges' };
        if (req.method === 'OPTIONS') { res.writeHead(204, headers); return res.end(); }
        if (url.pathname !== '/' + mediaToken + '/media') { res.writeHead(403, headers); return res.end(); }
        const file = url.searchParams.get('p');
        const stat = file && await fs.promises.stat(file).catch(() => null);
        if (!stat || !stat.isFile()) { res.writeHead(404, headers); return res.end(); }
        const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
        const range = req.headers.range;
        headers['Content-Type'] = type;
        headers['Accept-Ranges'] = 'bytes';
        headers['Cache-Control'] = 'no-store'; // local files: no second copy in the disk cache
        if (range) {
          const m = /bytes=(\d*)-(\d*)/.exec(range);
          let start = m[1] ? parseInt(m[1], 10) : 0;
          let end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
          if (!m[1] && m[2]) { start = stat.size - parseInt(m[2], 10); end = stat.size - 1; }
          end = Math.min(end, stat.size - 1);
          if (start > end || start >= stat.size) { headers['Content-Range'] = `bytes */${stat.size}`; res.writeHead(416, headers); return res.end(); }
          headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
          headers['Content-Length'] = end - start + 1;
          res.writeHead(206, headers);
          if (req.method === 'HEAD') return res.end();
          sendFile(res, file, { start, end });
        } else {
          headers['Content-Length'] = stat.size;
          res.writeHead(200, headers);
          if (req.method === 'HEAD') return res.end();
          sendFile(res, file);
        }
      } catch (e) {
        try { res.writeHead(500); res.end(); } catch {}
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  mediaPorts = await Promise.all(Array.from({ length: MEDIA_PORTS }, one));
}

// ---------------------------------------------------------------- settings
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch { return {}; }
}
function saveSettings(s) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

// ---------------------------------------------------------------- loading screen
// The portable exe shows its own loading window while it unpacks (build/portable.nsi) and keeps it
// until VC_READY_FILE appears, so this one is only for the installed version and `npm start`.
let splash = null;
let splashPct = 0;
function createSplash() {
  if (process.env.VC_READY_FILE) return;
  splash = new BrowserWindow({
    width: 460, height: 190, frame: false, resizable: false, maximizable: false, fullscreenable: false,
    center: true, show: false, backgroundColor: '#161616', title: 'VideoCut',
    icon: path.join(__dirname, 'build', 'icon.png')
  });
  splash.once('ready-to-show', () => { if (splash) splash.show(); });
  splash.on('closed', () => { splash = null; });
  splash.webContents.once('did-finish-load', () => setSplash(splashPct));
  splash.loadFile(path.join(__dirname, 'src', 'splash.html'));
}
function setSplash(pct) {
  splashPct = Math.max(splashPct, pct);
  if (!splash || splash.webContents.isLoading()) return;
  const lang = loadSettings().lang || app.getLocale(); // the first start follows Windows
  const status = /^pl/i.test(lang) ? 'Uruchamianie…' : 'Starting…';
  const set = { ver: app.getVersion(), status, pct: splashPct + '%' };
  splash.webContents.executeJavaScript(`{ const s = ${JSON.stringify(set)}; for (const id in s) document.getElementById(id).textContent = s[id]; document.getElementById('fill').style.width = s.pct; }`).catch(() => {});
}
function showMain() {
  if (!win || win.isDestroyed() || win.isVisible()) return;
  win.maximize();
  win.show();
  if (splash) splash.destroy();
  if (process.env.VC_READY_FILE) { try { fs.writeFileSync(process.env.VC_READY_FILE, ''); } catch {} }
}

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1100, minHeight: 700,
    backgroundColor: '#161616',
    title: 'VideoCut',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  // shown once the interface is ready ('app:ready'); the timer is a safety net
  win.webContents.once('dom-ready', () => setSplash(70));
  win.once('ready-to-show', () => { setSplash(85); setTimeout(showMain, 10000); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  let allowClose = false;
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    win.webContents.send('app:request-close');
  });
  // developer self-test hook: VC_TEST_SCRIPT=<file.js> runs a script in the renderer and screenshots
  if (process.env.VC_TEST_SCRIPT) {
    win.webContents.on('console-message', (e) => { const m = e.message || arguments[2]; if (m) console.log('[renderer]', m); });
    win.webContents.once('did-finish-load', async () => {
      const code = fs.readFileSync(process.env.VC_TEST_SCRIPT, 'utf8');
      const capture = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(path.dirname(process.env.VC_TEST_SCRIPT), name), img.toPNG()); };
      ipcMain.handle('test:capture', (ev, name) => capture(name));
      try { const r = await win.webContents.executeJavaScript(code); console.log('[test result]', JSON.stringify(r)); }
      catch (err) { console.log('[test error]', err && err.message); }
      if (!process.env.VC_TEST_KEEP) { allowClose = true; app.quit(); }
    });
  }
  ipcMain.removeHandler('app:close-confirmed');
  ipcMain.handle('app:close-confirmed', () => { allowClose = true; win.close(); });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); const f = argv.find(a => a.toLowerCase().endsWith('.vcut')); if (f) win.webContents.send('app:open-file', f); }
});

let boot = null; // FFmpeg lookup and media server run while the interface loads
app.whenReady().then(() => {
  if (!gotLock) return;
  createSplash();
  setSplash(15);
  boot = Promise.all([resolveBinaries(loadSettings().ffmpegDir), startMediaServer()]).then(() => setSplash(50));
  createWindow();
});
app.whenReady().then(() => setTimeout(prunePeaks, 20000));
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { try { for (const f of fs.readdirSync(tempDir)) if (f.startsWith('txt_') || f.startsWith('exp_')) fs.unlinkSync(path.join(tempDir, f)); } catch {} });

// ---------------------------------------------------------------- IPC
ipcMain.handle('app:close', () => { win.close(); });
ipcMain.handle('app:ready', () => { setSplash(100); showMain(); });
ipcMain.handle('app:info', async () => (await boot, {
  mediaBases: mediaPorts.map(p => `http://127.0.0.1:${p}/${mediaToken}/media?p=`),
  ffmpeg: ffmpegPath, ffprobe: ffprobePath, tempDir,
  version: app.getVersion(),
  argvFile: process.argv.find(a => a.toLowerCase().endsWith('.vcut')) || null,
  videosDir: app.getPath('videos'),
  defaultDir: path.join(app.getPath('videos'), 'VideoCut') // projects and exports, unless changed in Preferences
}));
ipcMain.handle('settings:load', () => loadSettings());
ipcMain.handle('settings:save', async (e, s) => {
  const old = loadSettings();
  saveSettings(s);
  if ((old.ffmpegDir || '') !== (s.ffmpegDir || '')) await resolveBinaries(s.ffmpegDir);
  return { ffmpeg: ffmpegPath, ffprobe: ffprobePath };
});

ipcMain.handle('dialog:import', async (e, dir) => {
  const r = await dialog.showOpenDialog(win, {
    defaultPath: dir,
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Media', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mts', '3gp', 'ogv', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] },
      { name: '*', extensions: ['*'] }
    ]
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('dialog:openProject', async (e, dir) => {
  const r = await dialog.showOpenDialog(win, { defaultPath: dir, properties: ['openFile'], filters: [{ name: 'VideoCut', extensions: ['vcut'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:open', async (e, opts) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], ...opts });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:save', async (e, opts) => {
  const r = await dialog.showSaveDialog(win, opts);
  return r.canceled ? null : r.filePath;
});
ipcMain.handle('dialog:folder', async (e, dir) => {
  const r = await dialog.showOpenDialog(win, { defaultPath: dir, properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:confirm', async (e, { message, buttons, detail }) => {
  const r = await dialog.showMessageBox(win, { type: 'question', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true });
  return r.response;
});

ipcMain.handle('fs:readText', (e, p) => fs.readFileSync(p, 'utf8'));
ipcMain.handle('fs:writeText', (e, p, txt) => { fs.writeFileSync(p, txt, 'utf8'); return true; });
// creates the folder when needed; false if that is impossible (e.g. an unplugged drive)
ipcMain.handle('fs:ensureDir', (e, d) => { try { if (!path.isAbsolute(d)) return false; fs.mkdirSync(d, { recursive: true }); return true; } catch { return false; } });
ipcMain.handle('fs:exists', (e, p) => fs.existsSync(p));
ipcMain.handle('fs:writeDataUrl', (e, p, dataUrl) => {
  const b64 = dataUrl.split(',')[1];
  fs.writeFileSync(p, Buffer.from(b64, 'base64'));
  return p;
});
// files the project keeps using (freeze frames, voice-over) must not live in the temp folder
ipcMain.handle('fs:dataPath', (e, prefix, ext) => { const d = path.join(app.getPath('userData'), 'media'); fs.mkdirSync(d, { recursive: true }); return path.join(d, `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`); });
ipcMain.handle('fs:tempPath', (e, prefix, ext) => path.join(tempDir, `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`));
ipcMain.handle('shell:showItem', (e, p) => shell.showItemInFolder(p));
ipcMain.handle('shell:openAuthor', () => { if (!process.env.VC_TEST_SCRIPT) shell.openExternal(AUTHOR_URL); return AUTHOR_URL; });
ipcMain.handle('shell:openRepo', () => { const url = AUTHOR_URL + '/VideoCut'; if (!process.env.VC_TEST_SCRIPT) shell.openExternal(url); return url; });
ipcMain.handle('shell:openPath', (e, p) => shell.openPath(p));

// ffprobe
ipcMain.handle('media:probe', (e, file) => new Promise((resolve) => {
  if (!ffprobePath) return resolve({ error: 'NO_FFPROBE' });
  const p = spawn(ffprobePath, ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', file], { windowsHide: true });
  let out = '';
  p.stdout.on('data', d => out += d);
  p.on('error', err => resolve({ error: String(err) }));
  p.on('close', () => {
    try {
      const j = JSON.parse(out);
      const v = (j.streams || []).find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
      const a = (j.streams || []).find(s => s.codec_type === 'audio');
      let fps = 30;
      if (v && v.avg_frame_rate && v.avg_frame_rate !== '0/0') { const [n, d] = v.avg_frame_rate.split('/').map(Number); if (d) fps = n / d; }
      let rotation = 0;
      if (v) {
        if (v.tags && v.tags.rotate) rotation = parseInt(v.tags.rotate, 10) || 0;
        const sd = (v.side_data_list || []).find(s => s.rotation !== undefined);
        if (sd) rotation = -parseInt(sd.rotation, 10) || 0;
      }
      let w = v ? v.width : 0, h = v ? v.height : 0;
      if (Math.abs(rotation % 180) === 90) [w, h] = [h, w];
      resolve({
        duration: parseFloat((j.format && j.format.duration) || (v && v.duration) || (a && a.duration) || 0),
        hasVideo: !!v, hasAudio: !!a, width: w, height: h, fps,
        pixFmt: v ? v.pix_fmt : null, colorSpace: v ? v.color_space || null : null,
        vcodec: v ? v.codec_name : null, acodec: a ? a.codec_name : null,
        isImage: !!v && ['png', 'mjpeg', 'bmp', 'webp', 'gif', 'tiff'].includes(v.codec_name) && (!j.format.duration || parseFloat(j.format.duration) < 0.1 || j.format.format_name.includes('_pipe') || j.format.format_name === 'image2')
      });
    } catch (err) { resolve({ error: 'PARSE' }); }
  });
}));

// waveform peaks: 100 per second, mono
// and kept on disk, so an opened project does not decode all of its sound again
const peaksDir = () => path.join(app.getPath('userData'), 'peaks');
ipcMain.handle('media:peaks', async (e, file) => {
  const st = await fs.promises.stat(file).catch(() => null); if (!st) return null;
  const at = path.join(peaksDir(), crypto.createHash('sha1').update([file.toLowerCase(), st.size, st.mtimeMs].join('|')).digest('hex') + '.pk');
  const b = await fs.promises.readFile(at).catch(() => null);
  if (b && b.length) { fs.promises.utimes(at, new Date(), new Date()).catch(() => {}); return Float32Array.from(new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), v => v / 32768); }
  const pk = await readPeaks(file); if (!pk) return null;
  try { await fs.promises.mkdir(peaksDir(), { recursive: true }); await fs.promises.writeFile(at + '.tmp', Buffer.from(Uint16Array.from(pk, v => Math.round(v * 32768)).buffer)); await fs.promises.rename(at + '.tmp', at); } catch {}
  return Float32Array.from(pk);
});
async function prunePeaks() { // keep the 400 most recently used files
  try { const l = await Promise.all((await fs.promises.readdir(peaksDir())).map(async f => ({ f: path.join(peaksDir(), f), t: (await fs.promises.stat(path.join(peaksDir(), f))).mtimeMs }))); for (const x of l.sort((a, b) => b.t - a.t).slice(400)) await fs.promises.unlink(x.f); } catch {}
}
const readPeaks = (file) => new Promise((resolve) => {
  if (!ffmpegPath) return resolve(null);
  const p = spawn(ffmpegPath, ['-v', 'quiet', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
  const peaks = [];
  let carry = Buffer.alloc(0);
  let max = 0, count = 0;
  p.stdout.on('data', (chunk) => {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    const n = Math.floor(buf.length / 2);
    for (let i = 0; i < n; i++) {
      const v = Math.abs(buf.readInt16LE(i * 2));
      if (v > max) max = v;
      if (++count === 80) { peaks.push(max / 32768); max = 0; count = 0; }
    }
    carry = buf.subarray(n * 2);
  });
  p.on('error', () => resolve(null));
  p.on('close', () => { if (count) peaks.push(max / 32768); resolve(peaks); });
});

// generic ffmpeg runner with progress
const jobs = new Map();
// hardware encoders that really work on this computer (being listed by FFmpeg is not enough)
let hwList = null;
ipcMain.handle('ffmpeg:hw', async () => {
  if (hwList || !ffmpegPath) return hwList || [];
  const test = (enc) => new Promise((res) => execFile(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:r=30:d=0.2', '-c:v', enc, '-f', 'null', '-'], { windowsHide: true, timeout: 15000 }, (err) => res(!err)));
  const out = [];
  for (const k of ['nvenc', 'qsv', 'amf']) if (await test('h264_' + k)) out.push(k);
  return (hwList = out);
});
ipcMain.handle('ffmpeg:run', (e, { id, args, duration, output }) => new Promise((resolve) => {
  if (!ffmpegPath) return resolve({ ok: false, error: 'FFmpeg not found' });
  const full = ['-hide_banner', '-y', '-progress', 'pipe:1', '-nostats', ...args];
  const p = spawn(ffmpegPath, full, { windowsHide: true });
  jobs.set(id, p);
  let errLog = '';
  let cancelled = false;
  p.cancelled = () => { cancelled = true; };
  p.stdout.on('data', (d) => {
    const s = d.toString();
    const m = s.match(/out_time_(?:us|ms)=(\d+)/g);
    if (m && duration) {
      const last = m[m.length - 1];
      const us = parseInt(last.split('=')[1], 10);
      const prog = Math.max(0, Math.min(1, us / 1e6 / duration));
      if (!e.sender.isDestroyed()) e.sender.send('ffmpeg:progress', { id, progress: prog });
    }
  });
  p.stderr.on('data', (d) => { errLog += d.toString(); if (errLog.length > 20000) errLog = errLog.slice(-20000); });
  p.on('error', (err) => { jobs.delete(id); resolve({ ok: false, error: String(err) }); });
  p.on('close', async (code) => {
    jobs.delete(id);
    if (cancelled && output) await fs.promises.unlink(output).catch(() => {}); // no half-finished film
    resolve({ ok: code === 0 && !cancelled, cancelled, code, error: code === 0 ? null : errLog.slice(-3000) });
  });
}));
// export in parts (see Exporter.export): sound groups first, then the picture parts piped in order into one encoder
ipcMain.handle('ffmpeg:parts', async (e, { id, audio, video, args, duration, temp, output }) => {
  if (!ffmpegPath) return { ok: false, error: 'FFmpeg not found' };
  const live = new Set(); let cancelled = false, failed = null, done = 0, writing = false;
  const wa = audio.length ? (video.length ? 0.08 : 0.8) : 0;
  const report = (p) => { if (!e.sender.isDestroyed()) e.sender.send('ffmpeg:progress', { id, progress: Math.max(0, Math.min(1, p)) }); };
  const stop = () => { for (const p of live) try { p.kill(); } catch {} };
  const start = (a, stdio) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-y', '-nostats', ...a], { windowsHide: true, stdio }); live.add(p); let log = '';
    p.stderr.on('data', d => { log = (log + d).slice(-20000); });
    p.done = new Promise(res => { p.on('error', err => { live.delete(p); res(String(err)); }); p.on('close', code => { live.delete(p); res(code === 0 ? null : log.slice(-3000) || 'exit ' + code); }); }).then(err => { if (err && !failed) { failed = err; stop(); } return err; });
    if (cancelled || failed) p.kill();
    return p;
  };
  jobs.set(id, { parts: true, cancelled() { cancelled = true; stop(); } });
  try {
    const next = audio.map(a => a.args);
    await Promise.all([1, 2, 3].map(async () => { while (next.length && !failed && !cancelled) { await start(next.shift(), ['ignore', 'ignore', 'pipe']).done; report(wa * ++done / audio.length); } }));
    if (!failed && !cancelled) {
      writing = true;
      const enc = start(['-progress', 'pipe:1', ...args], [video.length ? 'pipe' : 'ignore', 'pipe', 'pipe']);
      enc.stdout.on('data', d => { const m = d.toString().match(/out_time_us=(\d+)/g); if (m) report(wa + (1 - wa) * parseInt(m[m.length - 1].split('=')[1], 10) / 1e6 / duration); });
      if (video.length) {
        enc.stdin.on('error', () => {});
        const open = (i) => { const p = video[i] && start(video[i].args, ['ignore', 'pipe', 'pipe']); if (p) p.stdout.pause(); return p; };
        let cur = open(0);
        for (let i = 0; cur && !failed && !cancelled; i++) { // the next part already warms up while this one is being encoded
          const nx = open(i + 1);
          await new Promise(res => { if (cur.stdout.destroyed) return res(); cur.stdout.on('error', res); cur.stdout.on('close', res); enc.once('close', res); cur.stdout.pipe(enc.stdin, { end: false }); });
          await cur.done; cur = nx;
        }
        enc.stdin.end();
      }
      await enc.done;
    }
  } finally {
    stop(); jobs.delete(id);
    for (const f of temp) if (path.dirname(f) === tempDir) fs.promises.unlink(f).catch(() => {});
    if (writing && (cancelled || failed)) await fs.promises.unlink(output).catch(() => {});
  }
  return { ok: !failed && !cancelled, cancelled, error: failed };
});
// export progress on the taskbar button; -1 = finished
ipcMain.on('app:task-progress', (e, v) => { if (!win || win.isDestroyed()) return; win.setProgressBar(v); if (v < 0 && !win.isFocused()) win.flashFrame(true); });
ipcMain.handle('ffmpeg:cancel', (e, id) => {
  const p = jobs.get(id);
  if (p && p.parts) { p.cancelled(); return true; }
  if (p) { p.cancelled(); try { p.stdin.write('q'); } catch {} setTimeout(() => { try { p.kill(); } catch {} }, 1500); }
  return true;
});
