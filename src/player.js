// Preview engine: composites timeline on a canvas, drives media elements, Web Audio mixing
const Player = {
  time: 0,
  playing: false,
  loop: false,
  canvas: null, ctx: null,
  els: {}, // clipId -> { el, src, gain, bass, treble, node }
  audioCtx: null, master: null,
  lastTs: 0,
  shuttle: 1,
  textCache: {},
  scratch: null,

  init() {
    this.canvas = document.getElementById('previewCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.scratch = document.createElement('canvas');
    this.resize();
    new ResizeObserver(() => this.fitCanvas()).observe(document.getElementById('previewWrap'));
    requestAnimationFrame(ts => this.tick(ts));
  },

  ensureAudio() {
    if (this.audioCtx) { if (this.audioCtx.state === 'suspended') this.audioCtx.resume(); return; }
    this.audioCtx = new AudioContext();
    this.master = this.audioCtx.createGain();
    this.master.gain.value = parseFloat(document.getElementById('previewVolume').value);
    this.master.connect(this.audioCtx.destination);
    // hook up existing elements
    for (const id in this.els) this.connectAudio(this.els[id]);
  },

  connectAudio(rec) {
    if (!this.audioCtx || rec.node || !rec.el) return;
    try {
      rec.node = this.audioCtx.createMediaElementSource(rec.el);
      rec.bass = this.audioCtx.createBiquadFilter(); rec.bass.type = 'lowshelf'; rec.bass.frequency.value = 120;
      rec.treble = this.audioCtx.createBiquadFilter(); rec.treble.type = 'highshelf'; rec.treble.frequency.value = 3500;
      rec.gain = this.audioCtx.createGain(); rec.gain.gain.value = 0;
      rec.node.connect(rec.bass); rec.bass.connect(rec.treble); rec.treble.connect(rec.gain); rec.gain.connect(this.master);
    } catch (e) { console.warn(e); }
  },

  // ---------- canvas sizing
  quality() { return { full: 1, half: 0.5, quarter: 0.25 }[App.settings.previewQuality || 'half'] || 0.5; },
  resize() {
    const { width, height } = Store.project.settings;
    const q = this.quality();
    this.canvas.width = Math.max(2, Math.round(width * q));
    this.canvas.height = Math.max(2, Math.round(height * q));
    this.textCache = {};
    this.fitCanvas();
    this.render();
  },
  fitCanvas() {
    const wrap = document.getElementById('previewWrap');
    const W = wrap.clientWidth - (document.fullscreenElement ? 0 : 28), H = wrap.clientHeight - (document.fullscreenElement ? 0 : 28);
    const { width, height } = Store.project.settings;
    const s = Math.min(W / width, H / height);
    this.canvas.style.width = Math.max(10, Math.floor(width * s)) + 'px';
    this.canvas.style.height = Math.max(10, Math.floor(height * s)) + 'px';
    if (window.Overlay && Overlay.ready) Overlay.draw();
  },

  // ---------- media elements per clip
  elFor(clip) {
    let rec = this.els[clip.id];
    const m = Store.getMedia(clip.mediaId);
    if (!m || m.type === 'image') return null;
    const st = MediaLib.cache[m.id];
    if (!st || st.status !== 'ready') return null;
    const src = MediaLib.url(m);
    if (rec && rec.src === src) return rec;
    if (rec) this.dropEl(clip.id);
    const el = document.createElement(clip.kind === 'audio' ? 'audio' : 'video');
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.playsInline = true;
    el.src = src;
    rec = { el, src, ready: false };
    el.addEventListener('loadeddata', () => { rec.ready = true; if (!this.playing) this.render(); });
    el.addEventListener('seeked', () => { if (!this.playing) this.render(); });
    this.els[clip.id] = rec;
    this.connectAudio(rec);
    return rec;
  },
  dropEl(id) {
    const rec = this.els[id];
    if (!rec) return;
    try { rec.el.pause(); rec.el.removeAttribute('src'); rec.el.load(); } catch {}
    try { if (rec.gain) rec.gain.disconnect(); } catch {}
    delete this.els[id];
  },
  gc() {
    const ids = new Set(Store.project.clips.map(c => c.id));
    for (const id in this.els) if (!ids.has(id)) this.dropEl(id);
  },

  // seek a media element, keeping a copy of the current frame so the preview never flashes black
  seekEl(rec, t) {
    const el = rec.el;
    if (el.tagName === 'VIDEO' && el.readyState >= 2 && el.videoWidth && !el.seeking) {
      const cv = rec.frame || (rec.frame = document.createElement('canvas'));
      const k = Math.min(1, 1280 / el.videoWidth);
      const w = Math.round(el.videoWidth * k), h = Math.round(el.videoHeight * k);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      try { cv.getContext('2d').drawImage(el, 0, 0, w, h); rec.frameOk = true; } catch {}
    }
    el.currentTime = t;
  },

  // source time for timeline time
  srcTime(clip, t) {
    const local = (t - clip.start) * clip.speed;
    return clip.reverse ? clip.out - local : clip.in + local;
  },

  // ---------- transport
  play() {
    if (this.playing) return;
    this.ensureAudio();
    if (this.time >= Store.duration() - 0.01) this.time = 0;
    this.playing = true;
    this.lastTs = performance.now();
    App.updatePlayBtn();
  },
  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.shuttle = 1;
    for (const id in this.els) { try { this.els[id].el.pause(); } catch {} }
    App.updatePlayBtn();
    this.render();
  },
  toggle() { this.playing ? this.pause() : this.play(); },
  seek(t) {
    this.time = clamp(t, 0, Math.max(Store.duration(), 0));
    this.sync(false);
    this.render();
    Timeline.updatePlayhead();
    App.updateTime();
  },
  step(frames) { this.pause(); this.seek(this.time + frames / Store.project.settings.fps); },

  tick(ts) {
    if (this.playing) {
      const dt = Math.min(0.1, (ts - this.lastTs) / 1000);
      this.time += dt * this.shuttle;
      const dur = Store.duration();
      if (this.time >= dur) {
        if (this.loop && dur > 0) { this.time = 0; for (const id in this.els) this.els[id].el.pause(); }
        else { this.time = dur; this.pause(); }
      }
      if (this.time < 0) { this.time = 0; this.pause(); }
      this.sync(true);
      this.render();
      Timeline.updatePlayhead(true);
      App.updateTime();
    }
    this.lastTs = ts;
    requestAnimationFrame(t2 => this.tick(t2));
  },

  // keep media elements in sync with timeline
  sync(playing) {
    const t = this.time;
    const tracks = Store.project.tracks;
    for (const clip of Store.project.clips) {
      if (clip.kind === 'text' || clip.kind === 'image') continue;
      const m = Store.getMedia(clip.mediaId);
      if (!m || m.type === 'image') continue;
      const end = clipEnd(clip);
      const near = t >= clip.start - 1.5 && t < end + 0.2;
      if (!near) { const r = this.els[clip.id]; if (r && !r.el.paused) r.el.pause(); continue; }
      const rec = this.elFor(clip);
      if (!rec) continue;
      const el = rec.el;
      const active = t >= clip.start && t < end;
      const track = Store.getTrack(clip.trackId);
      // audio gain
      let g = 0;
      const audible = clip.kind === 'audio' || (clip.kind === 'video' && m.hasAudio && !clip.audioDetached);
      if (active && audible && !clip.muted && track && !track.muted && !clip.reverse && Math.abs(this.shuttle) === 1) {
        g = clip.volume;
        const lt = t - clip.start, d = end - clip.start;
        if (clip.audioFadeIn > 0 && lt < clip.audioFadeIn) g *= lt / clip.audioFadeIn;
        if (clip.audioFadeOut > 0 && d - lt < clip.audioFadeOut) g *= Math.max(0, (d - lt) / clip.audioFadeOut);
      }
      if (rec.gain) {
        rec.gain.gain.setTargetAtTime(g, this.audioCtx.currentTime, 0.015);
        rec.bass.gain.value = clip.bass || 0;
        rec.treble.gain.value = clip.treble || 0;
        el.muted = false;
      } else el.muted = g === 0;

      if (!active) {
        // pre-roll: park at clip start
        if (!el.paused) el.pause();
        const want = clip.reverse ? clip.out : clip.in;
        if (t < clip.start && Math.abs(el.currentTime - want) > 0.05 && !el.seeking) this.seekEl(rec, want);
        continue;
      }
      const want = clamp(this.srcTime(clip, t), 0, m.duration);
      const reverseMode = clip.reverse || this.shuttle !== 1;
      if (playing && !reverseMode) {
        const rate = clip.speed;
        if (Math.abs(el.playbackRate - rate) > 0.001) el.playbackRate = clamp(rate, 0.0625, 16);
        el.preservesPitch = clip.preservePitch !== false;
        if (el.paused) { if (Math.abs(el.currentTime - want) > 0.06) this.seekEl(rec, want); el.play().catch(() => {}); }
        else if (Math.abs(el.currentTime - want) > 0.25 && !el.seeking) this.seekEl(rec, want);
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && Math.abs(el.currentTime - want) > (playing ? 0.04 : 0.008)) this.seekEl(rec, want);
      }
    }
  },

  // ---------- rendering
  render() {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
    const P = Store.project;
    ctx.save();
    ctx.fillStyle = P.settings.bg || '#000';
    ctx.fillRect(0, 0, W, H);
    const t = this.time;
    // visual tracks: bottom of list (V1) drawn first
    const vTracks = P.tracks.filter(tr => tr.type === 'video').reverse();
    for (const tr of vTracks) {
      if (tr.hidden) continue;
      for (const clip of P.clips) {
        if (clip.trackId !== tr.id) continue;
        if (t < clip.start || t >= clipEnd(clip)) continue;
        this.drawClip(ctx, clip, t, W, H);
      }
    }
    ctx.restore();
    if (window.Overlay && Overlay.ready) Overlay.draw();
  },

  clipAlpha(clip, t) {
    let a = clip.transform.opacity;
    const lt = t - clip.start, d = clipDur(clip);
    if (clip.fadeIn > 0 && lt < clip.fadeIn) a *= lt / clip.fadeIn;
    if (clip.fadeOut > 0 && d - lt < clip.fadeOut) a *= Math.max(0, (d - lt) / clip.fadeOut);
    return clamp(a, 0, 1);
  },

  cssFilter(fx, scale) {
    const f = [];
    if (fx.brightness) f.push(`brightness(${1 + fx.brightness})`);
    if (fx.contrast !== 1) f.push(`contrast(${fx.contrast})`);
    if (fx.saturation !== 1) f.push(`saturate(${fx.saturation})`);
    if (fx.hue) f.push(`hue-rotate(${fx.hue}deg)`);
    if (fx.grayscale) f.push(`grayscale(${fx.grayscale})`);
    if (fx.sepia) f.push(`sepia(${fx.sepia})`);
    if (fx.invert) f.push('invert(1)');
    if (fx.blur) f.push(`blur(${fx.blur * scale}px)`);
    return f.length ? f.join(' ') : 'none';
  },

  drawClip(ctx, clip, t, W, H) {
    let src = null, sw = 0, sh = 0;
    if (clip.kind === 'text') {
      const img = this.textImage(clip, W, H);
      ctx.save();
      ctx.globalAlpha = this.clipAlpha(clip, t);
      ctx.drawImage(img, 0, 0, W, H);
      ctx.restore();
      return;
    }
    const m = Store.getMedia(clip.mediaId);
    if (!m) return;
    if (clip.kind === 'image') {
      const c = MediaLib.cache[m.id];
      if (!c || !c.img) return;
      src = c.img; sw = src.naturalWidth; sh = src.naturalHeight;
    } else {
      const rec = this.elFor(clip);
      if (!rec) return;
      if (rec.el.readyState >= 2 && !rec.el.seeking && rec.el.videoWidth) { src = rec.el; sw = src.videoWidth; sh = src.videoHeight; }
      else if (rec.frameOk) { src = rec.frame; sw = rec.el.videoWidth || rec.frame.width; sh = rec.el.videoHeight || rec.frame.height; }
      else return;
    }
    if (!sw || !sh) return;
    const P = Store.project.settings;
    const q = W / P.width;
    const tf = clip.transform, fx = clip.fx;
    const base = Math.min(W / sw, H / sh);
    const dw = sw * base * tf.scale, dh = sh * base * tf.scale;
    const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;
    ctx.save();
    ctx.globalAlpha = this.clipAlpha(clip, t);
    ctx.translate(cx, cy);
    if (tf.rotation) ctx.rotate(tf.rotation * Math.PI / 180);
    ctx.scale(tf.flipH ? -1 : 1, tf.flipV ? -1 : 1);
    ctx.filter = this.cssFilter(fx, q);
    if (fx.pixelate > 0) {
      // draw small then upscale without smoothing
      const block = Math.max(2, fx.pixelate * q * 1.0);
      const pw = Math.max(1, Math.round(dw / block)), ph = Math.max(1, Math.round(dh / block));
      const sc = this.scratch; sc.width = pw; sc.height = ph;
      const sctx = sc.getContext('2d');
      sctx.drawImage(src, 0, 0, pw, ph);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sc, -dw / 2, -dh / 2, dw, dh);
      ctx.imageSmoothingEnabled = true;
    } else {
      ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    }
    ctx.filter = 'none';
    if (fx.vignette > 0) {
      const r = Math.hypot(dw, dh) / 2;
      const g = ctx.createRadialGradient(0, 0, r * (1 - fx.vignette * 0.75) * 0.6, 0, 0, r);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${Math.min(1, fx.vignette * 1.1)})`);
      ctx.fillStyle = g;
      ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
    }
    ctx.restore();
  },

  // text renders to full-frame transparent canvas (also used by exporter at full res)
  textKey(clip, W, H) { return JSON.stringify([clip.text, clip.transform.x, clip.transform.y, clip.transform.scale, clip.transform.rotation, W, H]); },
  textImage(clip, W, H) {
    const key = this.textKey(clip, W, H);
    const cached = this.textCache[clip.id];
    if (cached && cached.key === key) return cached.cv;
    const cv = renderTextCanvas(clip, W, H, Store.project.settings.width);
    this.textCache[clip.id] = { key, cv };
    return cv;
  },

  snapshotDataUrl() {
    // full-res render
    const P = Store.project.settings;
    const old = { w: this.canvas.width, h: this.canvas.height };
    this.canvas.width = P.width; this.canvas.height = P.height;
    this.textCache = {};
    this.render();
    const url = this.canvas.toDataURL('image/png');
    this.canvas.width = old.w; this.canvas.height = old.h;
    this.textCache = {};
    this.render();
    return url;
  }
};

function renderTextCanvas(clip, W, H, projectW) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const tx = clip.text, tf = clip.transform;
  const q = W / projectW;
  const size = tx.size * q * tf.scale;
  ctx.font = `${tx.italic ? 'italic ' : ''}${tx.bold ? '700 ' : '400 '}${size}px "${tx.font}", "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = tx.align;
  const lines = String(tx.content || '').split('\n');
  const lh = size * 1.2;
  const widths = lines.map(l => ctx.measureText(l).width);
  const maxW = Math.max(1, ...widths);
  const totalH = lh * lines.length;
  const cx = W / 2 + tf.x * W, cy = H / 2 + tf.y * H;
  ctx.translate(cx, cy);
  if (tf.rotation) ctx.rotate(tf.rotation * Math.PI / 180);
  const ax = tx.align === 'left' ? -maxW / 2 : tx.align === 'right' ? maxW / 2 : 0;
  if (tx.bgOn) {
    const pad = size * 0.35;
    ctx.save();
    ctx.globalAlpha = tx.bgOpacity ?? 0.6;
    ctx.fillStyle = tx.bg;
    const r = size * 0.18;
    const x = -maxW / 2 - pad, y = -totalH / 2 - pad * 0.6, w = maxW + pad * 2, h = totalH + pad * 1.2;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
    ctx.restore();
  }
  lines.forEach((line, i) => {
    const y = -totalH / 2 + lh * (i + 0.5);
    if (tx.shadow) { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = size * 0.12; ctx.shadowOffsetY = size * 0.04; }
    if (tx.outline > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = tx.outline * q * tf.scale * 2;
      ctx.strokeStyle = tx.outlineColor || '#000';
      ctx.strokeText(line, ax, y);
      ctx.shadowColor = 'transparent';
    }
    ctx.fillStyle = tx.color;
    ctx.fillText(line, ax, y);
    ctx.shadowColor = 'transparent';
  });
  return cv;
}
