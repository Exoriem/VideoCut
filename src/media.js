// Media library: import, probe, proxies, thumbnails, waveforms
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const THUMB_COUNT = 40;
const SYNTH = { matte: 'shape', adjust: 'adjust' }; // project items without a file -> clip kind

// runs at most n tasks at once, so a big project does not start hundreds of decoders and FFmpeg processes together
const limiter = (n) => { let on = 0; const q = [], next = () => { if (on >= n || !q.length) return; on++; const [fn, ok, no] = q.shift(); Promise.resolve().then(fn).then(ok, no).finally(() => { on--; next(); }); }; return (fn) => new Promise((ok, no) => { q.push([fn, ok, no]); next(); }); };
const LIMIT = { probe: limiter(4), test: limiter(6), proxy: limiter(1), peaks: limiter(2), thumbs: limiter(2) };

const MediaLib = {
  cache: {}, // mediaId -> { status, thumbs: [canvas], poster, peaks, img }

  // slot: which of the local media ports to use (connections per port are limited)
  url(m, slot = this._slot = (this._slot || 0) + 1) { const b = App.info.mediaBases; return b[slot % b.length] + encodeURIComponent(m.proxy || m.path); },
  c(id) { return this.cache[id] || (this.cache[id] = { status: 'loading', thumbs: [], peaks: null, poster: null, img: null }); },

  async importFiles(paths) {
    const added = []; Store.nextLabel = L('Import', 'Import');
    const probed = new Map(); for (const p of paths) if (p && !Store.project.media.some(m => m.path.toLowerCase() === p.toLowerCase())) probed.set(p, LIMIT.probe(() => this.probeFile(p)));
    for (const p of paths) {
      if (!p) continue;
      const existing = Store.project.media.find(m => m.path.toLowerCase() === p.toLowerCase());
      if (existing) { added.push(existing); continue; }
      const m = await (probed.get(p) || this.probeFile(p));
      if (!m) { toast(t('msg.unsupported', { f: p.split(/[\\/]/).pop() }), true); continue; }
      Store.checkpoint();
      m.bin = window.Panels ? Panels.bin : null;
      Store.project.media.push(m);
      added.push(m);
      Store.changed({ media: true });
      this.prepare(m);
    }
    Store.nextLabel = null;
    if (added.length) toast(t('msg.imported', { n: added.length }));
    return added;
  },

  async probeFile(p) {
    const name = p.split(/[\\/]/).pop();
    const ext = name.split('.').pop().toLowerCase();
    const info = await window.api.probe(p);
    if (!info || info.error) {
      if (IMAGE_EXT.includes(ext)) return { id: uid('m'), path: p, name, type: 'image', duration: 5, width: 0, height: 0, hasAudio: false, hasVideo: true, fps: 30 };
      return null;
    }
    let type = 'video';
    if (IMAGE_EXT.includes(ext) && ext !== 'gif') type = 'image';
    else if (info.isImage && ext !== 'gif') type = 'image';
    else if (!info.hasVideo && info.hasAudio) type = 'audio';
    else if (!info.hasVideo && !info.hasAudio) return null;
    if (ext === 'gif') type = 'video';
    if (type === 'video' && (!info.duration || info.duration < 0.05)) type = 'image';
    return {
      id: uid('m'), path: p, name, type,
      duration: type === 'image' ? 5 : info.duration,
      width: info.width || 0, height: info.height || 0,
      hasAudio: type !== 'image' && info.hasAudio, hasVideo: type !== 'audio',
      fps: info.fps || 30, pixFmt: info.pixFmt, colorSpace: info.colorSpace, vcodec: info.vcodec, acodec: info.acodec, proxy: null
    };
  },

  // ensure playable + build thumbnails/waveform
  async prepare(m) {
    const c = this.c(m.id);
    c.status = 'loading';
    Store.emit('media-status', m.id);
    if (SYNTH[m.type]) { c.status = 'ready'; Store.emit('media-status', m.id); return; }
    if (!(await window.api.exists(m.path))) { c.status = 'missing'; Store.emit('media-status', m.id); return; }
    if (m.proxy && !(await window.api.exists(m.proxy))) m.proxy = null;

    if (m.type === 'image') {
      const img = await this.loadImage(this.url(m));
      if (!img) { c.status = 'error'; Store.emit('media-status', m.id); return; }
      c.img = img;
      if (!m.width) { m.width = img.naturalWidth; m.height = img.naturalHeight; }
      const cv = document.createElement('canvas');
      cv.width = 160; cv.height = 90;
      drawContain(cv.getContext('2d'), img, 160, 90);
      c.thumbs = [cv]; c.poster = cv.toDataURL('image/jpeg', 0.8);
      c.status = 'ready';
      Store.emit('media-status', m.id);
      return;
    }

    let ok = await LIMIT.test(() => this.testPlayable(m));
    if (!ok && !m.proxy) {
      c.status = 'proxy';
      Store.emit('media-status', m.id);
      const proxy = await LIMIT.proxy(() => this.makeProxy(m));
      if (proxy) { m.proxy = proxy; ok = await this.testPlayable(m); }
    }
    if (!ok) { c.status = 'error'; Store.emit('media-status', m.id); return; }
    c.status = 'ready';
    Store.emit('media-status', m.id);
    Player.render();

    if (m.hasAudio && App.settings.waveforms !== false) {
      LIMIT.peaks(() => window.api.peaks(m.path)).then(pk => { if (pk) { c.peaks = pk; Store.emit('media-thumbs', m.id); } });
    }
    if (m.type === 'video') await LIMIT.thumbs(() => this.cache[m.id] === c && this.buildThumbs(m));
  },

  loadImage(src) {
    return new Promise(res => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  },

  testPlayable(m) {
    return new Promise((resolve) => {
      const el = document.createElement(m.type === 'audio' ? 'audio' : 'video');
      el.crossOrigin = 'anonymous'; el.preload = 'metadata'; el.muted = true;
      let done = false;
      const fin = (v) => { if (done) return; done = true; el.removeAttribute('src'); el.load(); resolve(v); };
      el.onloadeddata = () => fin(m.type === 'audio' || el.videoWidth > 0);
      el.onloadedmetadata = () => { if (m.type === 'audio') fin(true); else if (!el.videoWidth) setTimeout(() => fin(el.videoWidth > 0), 1500); };
      el.onerror = () => fin(false);
      setTimeout(() => fin(false), 10000);
      el.src = this.url(m);
    });
  },

  async makeProxy(m) {
    const out = await window.api.tempPath('proxy', m.type === 'audio' ? 'm4a' : 'mp4');
    const args = m.type === 'audio'
      ? ['-i', m.path, '-vn', '-c:a', 'aac', '-b:a', '160k', out]
      : ['-i', m.path, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-g', '15', '-vf', "scale=-2:'min(720,ih)'", '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', out];
    const id = uid('job');
    const res = await window.api.runFfmpeg({ id, args, duration: m.duration });
    return res.ok ? out : null;
  },

  async buildThumbs(m) {
    if (App.settings.thumbs === false) return;
    const c = this.c(m.id);
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous'; v.muted = true; v.preload = 'auto';
    v.src = this.url(m);
    await new Promise(r => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 8000); });
    if (!v.videoWidth) return;
    const n = Math.max(1, Math.min(THUMB_COUNT, Math.ceil(m.duration / 1.5)));
    const h = 72, w = Math.round(h * v.videoWidth / v.videoHeight);
    const thumbs = [];
    for (let i = 0; i < n; i++) {
      const tt = Math.min(m.duration - 0.05, (i + 0.5) * m.duration / n);
      await new Promise(r => { const to = setTimeout(r, 3000); v.onseeked = () => { clearTimeout(to); r(); }; v.currentTime = Math.max(0, tt); });
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d', { willReadFrequently: true }).drawImage(v, 0, 0, w, h);
      thumbs.push(cv);
      if (i === 0 || i === n - 1 || i % 8 === 0) { c.thumbs = thumbs.slice(); if (i === 0) c.poster = cv.toDataURL('image/jpeg', 0.8); Store.emit('media-thumbs', m.id); }
    }
    c.thumbs = thumbs;
    c.thumbW = w;
    v.removeAttribute('src'); v.load();
    Store.emit('media-thumbs', m.id);
  },

  thumbAt(m, time) {
    const c = this.cache[m.id];
    if (!c || !c.thumbs.length) return null;
    if (c.thumbs.length === 1) return c.thumbs[0];
    const i = clamp(Math.floor(time / m.duration * c.thumbs.length), 0, c.thumbs.length - 1);
    return c.thumbs[i];
  }
};

function drawContain(ctx, src, W, H) {
  const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
  if (!sw || !sh) return;
  const s = Math.min(W / sw, H / sh);
  const w = sw * s, h = sh * s;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}
