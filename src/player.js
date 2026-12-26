// Preview engine: composites the sequence on a canvas, drives media elements, mixes sound with Web Audio
const setG = (param, v, ac) => param.setTargetAtTime(v, ac.currentTime, 0.015);
const balance = (p) => [p > 0 ? 1 - p : 1, p < 0 ? 1 + p : 1];

const NO_EXT = { l: 0, r: 0 };

const Player = {
  time: 0,
  playing: false,
  loop: false,
  canvas: null, ctx: null,
  els: {}, // clipId -> { el, src, node chain }
  buses: {}, // trackId -> mixer strip
  audioCtx: null, master: null, meters: null,
  lastTs: 0,
  shuttle: 1,
  stopAt: null,
  zoom: 'fit', panX: 0, panY: 0,
  textCache: {},
  peek: null, // { id, t, solo }: while an edge is trimmed the preview shows this moment, the playhead stays where it is

  init() {
    this.canvas = document.getElementById('previewCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    new ResizeObserver(() => this.fitCanvas()).observe(document.getElementById('previewWrap'));
    requestAnimationFrame(ts => this.tick(ts));
  },

  // ---------- audio graph
  strip(dest) { // balance + gain + stereo meter
    const ac = this.audioCtx;
    const inp = ac.createGain(); inp.channelCount = 2; inp.channelCountMode = 'explicit';
    const sp = ac.createChannelSplitter(2), l = ac.createGain(), r = ac.createGain(), mg = ac.createChannelMerger(2), gain = ac.createGain();
    inp.connect(sp); sp.connect(l, 0); sp.connect(r, 1); l.connect(mg, 0, 0); r.connect(mg, 0, 1); mg.connect(gain); gain.connect(dest);
    const ms = ac.createChannelSplitter(2), an = [0, 1].map(i => { const a = ac.createAnalyser(); a.fftSize = 1024; ms.connect(a, i); return a; });
    gain.connect(ms);
    return { inp, l, r, gain, an, buf: new Float32Array(1024) };
  },
  peak(st) { // [L, R] linear peaks
    if (!st || !this.playing) return [0, 0];
    return st.an.map(a => { a.getFloatTimeDomainData(st.buf); let m = 0; for (const v of st.buf) { const x = Math.abs(v); if (x > m) m = x; } return m; });
  },
  ensureAudio() {
    if (this.audioCtx) { if (this.audioCtx.state === 'suspended') this.audioCtx.resume(); return; }
    this.audioCtx = new AudioContext();
    this.monitor = this.audioCtx.createGain(); this.monitor.gain.value = App.settings.monitorVol ?? 1;
    this.monitor.connect(this.audioCtx.destination);
    this.master = this.strip(this.monitor);
    for (const id in this.els) this.connectAudio(this.els[id], Store.getClip(id));
  },
  bus(tr) { return this.buses[tr.id] || (this.buses[tr.id] = this.strip(this.master.inp)); },
  fxKey(c) { return (c.effects || []).filter(e => e.on && EFFECTS[e.type].audio).map(e => e.type + e.id).join(); },
  connectAudio(rec, clip) {
    if (!this.audioCtx || rec.el.tagName !== 'AUDIO' || !clip) return;
    try {
      const ac = this.audioCtx;
      if (!rec.node) { rec.node = ac.createMediaElementSource(rec.el); rec.out = this.strip(ac.createGain()); rec.out.gain.gain.value = 0; }
      const key = this.fxKey(clip) + '|' + clip.trackId;
      if (rec.key === key) return;
      rec.key = key;
      rec.node.disconnect(); for (const n of rec.fxTail || []) n.disconnect(); rec.out.gain.disconnect();
      let cur = rec.node; rec.fx = []; rec.fxTail = [];
      for (const e of clip.effects) {
        const d = EFFECTS[e.type]; if (!e.on || !d.audio || !d.node) continue;
        const n = d.node(ac); rec.fx.push({ id: e.id, d, n });
        if (Array.isArray(n)) for (const x of n) { cur.connect(x); cur = x; } else { cur.connect(n.in); cur = n.out; }
        rec.fxTail.push(cur);
      }
      cur.connect(rec.out.inp);
      const tr = Store.getTrack(clip.trackId);
      if (tr) rec.out.gain.connect(this.bus(tr).inp);
    } catch (e) { console.warn(e); }
  },
  syncBuses() {
    if (!this.audioCtx) return;
    const ac = this.audioCtx, P = Store.project;
    for (const tr of P.tracks) {
      if (tr.type !== 'audio') continue;
      const b = this.bus(tr), [l, r] = balance(tr.pan || 0);
      setG(b.gain.gain, Store.audible(tr) ? tr.volume ?? 1 : 0, ac); setG(b.l.gain, l, ac); setG(b.r.gain, r, ac);
    }
    setG(this.master.gain.gain, P.master ?? 1, ac);
  },
  // clip level at timeline time t including fades and audio transitions
  clipGain(c, t) {
    const lt = t - c.start, d = clipDur(c);
    let g = Math.max(0, valAt(c, 'volume', lt)) * Math.pow(10, (c.gain || 0) / 20);
    if (c.audioFadeIn > 0 && lt < c.audioFadeIn) g *= Math.max(0, lt / c.audioFadeIn);
    if (c.audioFadeOut > 0 && d - lt < c.audioFadeOut) g *= Math.max(0, (d - lt) / c.audioFadeOut);
    for (const tx of Store.project.transitions) {
      if (tx.a !== c.id && tx.b !== c.id) continue;
      const w = transWindow(tx); if (!w || t < w.s || t >= w.e) continue;
      const p = (t - w.s) / (w.e - w.s);
      g *= fadeCurve(tx.type, tx.b === c.id ? p : 1 - p);
    }
    return g;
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
    const pad = document.fullscreenElement ? 0 : 12;
    const W = wrap.clientWidth - pad, H = wrap.clientHeight - pad;
    const { width, height } = Store.project.settings;
    const fit = this.zoom === 'fit' || document.fullscreenElement;
    const s = fit ? Math.min(W / width, H / height) : this.zoom;
    if (fit) this.panX = this.panY = 0;
    this.canvas.style.width = Math.max(10, Math.floor(width * s)) + 'px';
    this.canvas.style.height = Math.max(10, Math.floor(height * s)) + 'px';
    this.canvas.style.transform = `translate(${this.panX}px,${this.panY}px)`;
    if (window.Overlay && Overlay.ready) Overlay.draw();
  },

  // ---------- media elements per clip
  elFor(clip) {
    let rec = this.els[clip.id];
    const m = Store.getMedia(clip.mediaId);
    if (!m || m.type === 'image') return null;
    const st = MediaLib.cache[m.id];
    if (!st || st.status !== 'ready') return null;
    const file = m.proxy || m.path;
    if (rec && rec.file === file) { rec.used = this.time; return rec; }
    if (rec) this.dropEl(clip.id);
    this.trimEls();
    const load = App.info.mediaBases.map(() => 0); for (const id in this.els) load[this.els[id].slot]++;
    const slot = load.indexOf(Math.min(...load)), src = MediaLib.url(m, slot);
    const el = document.createElement(clip.kind === 'audio' ? 'audio' : 'video');
    el.crossOrigin = 'anonymous';
    el.preload = 'auto';
    el.playsInline = true;
    if (clip.kind === 'video') el.muted = true; // its sound is the linked audio clip
    el.src = src;
    rec = { el, file, slot, used: this.time, fresh: true };
    // the playhead may have moved on while this element was busy: catch up, then draw
    const ready = () => { rec.fresh = true; if (!this.playing) { this.sync(false); this.render(); } };
    el.addEventListener('loadeddata', ready);
    el.addEventListener('seeked', ready);
    if (clip.kind === 'video') { const next = () => { rec.fresh = true; el.requestVideoFrameCallback(next); }; el.requestVideoFrameCallback(next); }
    this.els[clip.id] = rec;
    this.connectAudio(rec, clip);
    return rec;
  },
  // clips far from the playhead give their decoder and buffers back
  MAX_ELS: 24,
  trimEls() {
    const ids = Object.keys(this.els); if (ids.length < this.MAX_ELS) return;
    const far = ids.map(id => { const c = Store.getClip(id); return { id, d: c ? Math.max(c.start - this.time, this.time - clipEnd(c)) : Infinity }; }).filter(x => x.d > 3).sort((a, b) => b.d - a.d);
    for (const x of far.slice(0, ids.length - this.MAX_ELS + 6)) this.dropEl(x.id);
  },
  dropEl(id) {
    const rec = this.els[id];
    if (!rec) return;
    try { rec.el.pause(); rec.el.removeAttribute('src'); rec.el.load(); } catch {}
    try { if (rec.node) { rec.node.disconnect(); rec.out.gain.disconnect(); } } catch {}
    delete this.els[id];
  },
  gc() {
    const ids = new Set(Store.project.clips.map(c => c.id));
    for (const id in this.els) if (!ids.has(id)) this.dropEl(id);
    const tr = new Set(Store.project.tracks.map(x => x.id));
    for (const id in this.buses) if (!tr.has(id)) { this.buses[id].gain.disconnect(); delete this.buses[id]; }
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
    rec.target = t;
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
    if (Monitor && Monitor.playing) Monitor.pause();
    if (this.time >= Store.duration() - 0.01) this.time = 0;
    this.playing = true;
    this.lastTs = performance.now();
    App.updatePlayBtn();
  },
  pause() {
    this.stopAt = null;
    if (!this.playing) return;
    this.playing = false;
    this.shuttle = 1;
    for (const id in this.els) { try { this.els[id].el.pause(); } catch {} }
    this.time = fq(this.time);
    App.updatePlayBtn();
    this.sync(false);
    this.render();
    App.updateTime();
  },
  toggle() { this.playing ? this.pause() : this.play(); },
  playInOut() { const r = Store.range(); this.pause(); this.seek(r.s); this.play(); this.stopAt = r.e; },
  playAround() { const c = this.time; this.pause(); this.seek(c - 2); this.play(); this.stopAt = c + 2; },
  seek(t) {
    this.time = Math.max(0, t);
    this.sync(false);
    this.render();
    Timeline.updatePlayhead();
    App.updateTime();
  },
  step(frames) { this.pause(); this.seek(fq(this.time + frames / Store.project.settings.fps)); },

  tick(ts) {
    if (this.playing) {
      const dt = clamp((ts - this.lastTs) / 1000, 0, 0.1); // the first frame may be older than play()
      this.time += dt * this.shuttle;
      const R = Store.range(), dur = Store.duration();
      if (this.stopAt !== null && this.time >= this.stopAt) { this.time = this.stopAt; this.pause(); }
      else if (this.loop && this.shuttle > 0 && R.e > R.s && this.time >= R.e && this.time < R.e + 0.5) { this.time = R.s; for (const id in this.els) this.els[id].el.pause(); }
      else if (this.time >= dur) { this.time = dur; this.pause(); }
      if (this.time < 0) { this.time = 0; this.pause(); }
      this.sync(this.playing);
      if (this.playing && this.needsFrame()) this.render();
      Timeline.updatePlayhead(true);
      App.updateTime();
    }
    this.lastTs = ts;
    if (window.Panels) Panels.tick();
    requestAnimationFrame(t2 => this.tick(t2));
  },

  // on fast screens draw only when the sequence reaches a new frame or a video delivers one
  needsFrame() {
    const f = Math.floor(this.time * Store.project.settings.fps + 1e-6); let on = f !== this._f; this._f = f;
    for (const id in this.els) { const r = this.els[id]; if (r.fresh) { r.fresh = false; if (!r.el.paused) on = true; } }
    return on;
  },

  // keep media elements in sync with the timeline
  sync(playing) {
    const pk = this.peek, t = pk ? pk.t : this.time, ext = extMap();
    this.syncBuses();
    const pre = pk ? 0 : !playing && Timeline.drag && Timeline.drag.type === 'scrub' ? 0 : 1.5; // while scrubbing only the visible clips are decoded
    for (const clip of Store.project.clips) {
      if (isStill(clip) || (pk && pk.solo && pk.id !== clip.id)) continue;
      const x = ext[clip.id] || NO_EXT;
      const s = clip.start - x.l, end = clipEnd(clip) + x.r;
      if (t < s - pre || t >= end + 0.2) { const r = this.els[clip.id]; if (r && !r.el.paused) r.el.pause(); continue; }
      const m = Store.getMedia(clip.mediaId);
      if (!m || m.type === 'image') continue;
      const rec = this.elFor(clip);
      if (!rec) continue;
      const el = rec.el;
      const active = t >= s && t < end && (clip.enabled !== false || !!pk);
      if (clip.kind === 'audio') {
        this.connectAudio(rec, clip);
        const g = active && !clip.muted && !clip.reverse && this.shuttle === 1 && playing ? this.clipGain(clip, t) : 0;
        if (rec.out) {
          if (el.muted) el.muted = false; // muted only until the audio graph exists
          const [l, r] = balance(clip.pan || 0);
          setG(rec.out.gain.gain, g, this.audioCtx); rec.out.l.gain.value = l; rec.out.r.gain.value = r;
          for (const f of rec.fx) { const e = clip.effects.find(q => q.id === f.id); if (e) f.d.set(f.n, e.p); }
        } else el.muted = g === 0;
      }
      if (!active) {
        // pre-roll: park at clip start
        if (!el.paused) el.pause();
        const want = clamp(this.srcTime(clip, s), 0, m.duration);
        if (t < s && Math.abs(el.currentTime - want) > 0.05 && !el.seeking && rec.target !== want) this.seekEl(rec, want);
        continue;
      }
      const raw = this.srcTime(clip, t), want = clamp(raw, 0, Math.max(0, m.duration - 0.03));
      if (playing && !clip.reverse && this.shuttle === 1 && raw >= 0 && raw < m.duration - 0.03) {
        const rate = clamp(clip.speed, 0.0625, 16);
        if (Math.abs(el.playbackRate - rate) > 0.001) el.playbackRate = rate;
        el.preservesPitch = clip.preservePitch !== false;
        rec.target = null;
        if (el.paused) { if (Math.abs(el.currentTime - want) > 0.06) this.seekEl(rec, want); el.play().catch(() => {}); }
        else if (Math.abs(el.currentTime - want) > 0.25 && !el.seeking) this.seekEl(rec, want);
      } else {
        if (!el.paused) el.pause();
        const to = want + (playing ? 0 : 0.001); // asked for once: a file shorter than declared would otherwise be sought forever
        if (!el.seeking && Math.abs(el.currentTime - want) > (playing ? 0.04 : 0.008) && rec.target !== to) this.seekEl(rec, to);
      }
    }
  },

  // ---------- rendering
  render() {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height, P = Store.project, pk = this.peek, t = (pk ? pk.t : this.time) + 1e-4;
    const solo = pk && pk.solo && Store.getClip(pk.id);
    if (solo) { // only the trimmed clip, without fades and transitions, so its edge frame is always visible
      if (!this.frameOf(solo)) return; // not decoded yet: keep the last picture instead of flashing black
      ctx.fillStyle = P.settings.bg || '#000'; ctx.fillRect(0, 0, W, H);
      this.drawClip(ctx, solo, t, W, H, 1, true);
      if (window.Overlay && Overlay.ready) Overlay.draw();
      return;
    }
    ctx.save();
    ctx.fillStyle = P.settings.bg || '#000';
    ctx.fillRect(0, 0, W, H);
    for (let i = P.tracks.length - 1; i >= 0; i--) { // V1 is the last video track in the list: drawn first
      const tr = P.tracks[i];
      if (tr.type !== 'video' || tr.hidden) continue;
      const inTx = new Set(), wins = [];
      for (const tx of P.transitions) {
        if (tx.trackId !== tr.id) continue;
        const w = transWindow(tx);
        if (w && t >= w.s && t < w.e) { wins.push([tx, w]); if (w.a) inTx.add(w.a.id); if (w.b) inTx.add(w.b.id); }
      }
      for (const c of P.clips) if (c.trackId === tr.id && !inTx.has(c.id) && t >= c.start && t < clipEnd(c)) this.drawClip(ctx, c, t, W, H);
      for (const [tx, w] of wins) this.drawTrans(ctx, tx, w, (t - w.s) / (w.e - w.s), t, W, H);
    }
    ctx.restore();
    if (window.Overlay && Overlay.ready) Overlay.draw();
  },

  drawTrans(ctx, tx, w, p, t, W, H) {
    const A = (al = 1) => w.a && this.drawClip(ctx, w.a, t, W, H, al), B = (al = 1) => w.b && this.drawClip(ctx, w.b, t, W, H, al);
    const at = (fn, dx, dy) => { ctx.save(); ctx.translate(dx, dy); fn(); ctx.restore(); };
    switch (tx.type) {
      case 'dipBlack': case 'dipWhite':
        if (p < 0.5) A(); else B();
        ctx.save(); ctx.globalAlpha = 1 - Math.abs(p * 2 - 1); ctx.fillStyle = tx.type === 'dipBlack' ? '#000' : '#fff'; ctx.fillRect(0, 0, W, H); ctx.restore();
        break;
      case 'push': at(A, -p * W, 0); at(B, (1 - p) * W, 0); break;
      case 'pushUp': at(A, 0, -p * H); at(B, 0, (1 - p) * H); break;
      case 'wipe': case 'wipeDown': case 'barn': case 'iris': {
        const reg = (inv) => {
          ctx.beginPath(); if (inv) ctx.rect(-1, -1, W + 2, H + 2);
          if (tx.type === 'wipe') ctx.rect(0, 0, p * W, H); else if (tx.type === 'wipeDown') ctx.rect(0, 0, W, p * H);
          else if (tx.type === 'barn') ctx.rect(W / 2 * (1 - p), 0, W * p, H); else ctx.arc(W / 2, H / 2, p * Math.hypot(W, H) / 2, 0, Math.PI * 2);
          ctx.clip('evenodd');
        };
        ctx.save(); reg(true); A(); ctx.restore();
        ctx.save(); reg(false); B(); ctx.restore();
        break;
      }
      default: A(w.b ? 1 : 1 - p); B(p);
    }
  },

  clipAlpha(clip, t) {
    let a = valAt(clip, 'transform.opacity', t - clip.start);
    const lt = t - clip.start, d = clipDur(clip);
    if (clip.fadeIn > 0 && lt < clip.fadeIn) a *= Math.max(0, lt / clip.fadeIn);
    if (clip.fadeOut > 0 && d - lt < clip.fadeOut) a *= Math.max(0, (d - lt) / clip.fadeOut);
    return clamp(a, 0, 1);
  },

  // size of a clip in sequence pixels at 100% scale (footage is fitted to the frame)
  baseSize(c) {
    if (isGraphic(c)) return graphicSize(c);
    const P = Store.project.settings, m = Store.getMedia(c.mediaId);
    if (!m) return null;
    let sw = m.width, sh = m.height;
    const rec = this.els[c.id], mc = MediaLib.cache[m.id];
    if (rec && rec.el.videoWidth) { sw = rec.el.videoWidth; sh = rec.el.videoHeight; }
    if (c.kind === 'image' && mc && mc.img) { sw = mc.img.naturalWidth; sh = mc.img.naturalHeight; }
    if (!sw || !sh) return null;
    const b = Math.min(P.width / sw, P.height / sh);
    return { w: sw * b, h: sh * b, native: 1 / b };
  },

  frameOf(clip) { // current picture of a footage clip
    const rec = this.elFor(clip);
    return !rec ? null : rec.el.readyState >= 2 && !rec.el.seeking && rec.el.videoWidth ? rec.el : rec.frameOk ? rec.frame : null;
  },

  drawClip(ctx, clip, t, W, H, mul = 1, solo = false) {
    if (clip.enabled === false && !solo) return;
    const lt = t - clip.start, q = W / Store.project.settings.width;
    const alpha = solo ? 1 : this.clipAlpha(clip, t) * mul;
    if (alpha <= 0) return;
    const steps = fxSteps(clip, lt);
    if (clip.kind === 'adjust') {
      if (!steps.length) return;
      ctx.save(); ctx.globalAlpha = mul; ctx.drawImage(GLFX.run(ctx.canvas, W, H, steps, q), 0, 0, W, H); ctx.restore();
      return;
    }
    const size = this.baseSize(clip);
    if (!size) return;
    const sc = valAt(clip, 'transform.scale', lt);
    let src;
    if (isGraphic(clip)) src = this.graphic(clip, q * clamp(sc, 0.25, 4));
    else if (clip.kind === 'image') src = MediaLib.cache[clip.mediaId]?.img;
    else src = this.frameOf(clip);
    if (!src) return;
    const dw = size.w * sc * q, dh = size.h * sc * q, tf = clip.transform;
    if (steps.length) { const k = Math.min(1, 2048 / Math.max(dw, dh, 1)); src = GLFX.run(src, dw * k, dh * k, steps, q * sc * k); }
    ctx.save();
    ctx.globalAlpha = alpha;
    if (!solo && clip.blend && clip.blend !== 'normal') ctx.globalCompositeOperation = BLEND[clip.blend][4] || clip.blend;
    ctx.translate(W / 2 + valAt(clip, 'transform.x', lt) * W, H / 2 + valAt(clip, 'transform.y', lt) * H);
    const rot = valAt(clip, 'transform.rotation', lt);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    ctx.scale(tf.flipH ? -1 : 1, tf.flipV ? -1 : 1);
    ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  },

  graphic(clip, k) {
    const key = JSON.stringify([clip.text, clip.shape, round3(k)]);
    const c = this.textCache[clip.id];
    if (c && c.key === key) return c.cv;
    const cv = renderGraphic(clip, k);
    this.textCache[clip.id] = { key, cv };
    return cv;
  },

  snapshotDataUrl(type = 'image/png') {
    const P = Store.project.settings;
    const old = { w: this.canvas.width, h: this.canvas.height };
    this.canvas.width = P.width; this.canvas.height = P.height;
    this.render();
    const url = this.canvas.toDataURL(type, 0.92);
    this.canvas.width = old.w; this.canvas.height = old.h;
    this.render();
    return url;
  }
};

// ---------------------------------------------------------------- titles and shapes
const measureCtx = document.createElement('canvas').getContext('2d');
const textFont = (tx, size) => `${tx.italic ? 'italic ' : ''}${tx.bold ? '700 ' : '400 '}${size}px "${tx.font}", "Segoe UI", sans-serif`;
// visible box in sequence pixels; the canvas has an extra margin for shadow and outline
function graphicSize(c) {
  if (c.kind === 'shape') { const s = c.shape, m = s.strokeW; return { w: s.w + m * 2, h: s.h + m * 2, box: { w: s.w + m, h: s.h + m } }; }
  const tx = c.text;
  measureCtx.font = textFont(tx, tx.size);
  const lines = String(tx.content || ' ').split('\n');
  const tw = Math.max(tx.size * 0.4, ...lines.map(l => measureCtx.measureText(l).width)), th = tx.size * 1.2 * lines.length;
  const pad = tx.bgOn ? tx.size * 0.35 : tx.outline || 0;
  const mg = tx.size * 0.3 + (tx.outline || 0);
  return { w: tw + 2 * (pad + mg), h: th + 2 * (pad + mg), box: { w: tw + pad * 2, h: th + pad * (tx.bgOn ? 1.2 : 2) }, tw, th };
}
function renderGraphic(c, k) {
  const g = graphicSize(c), cv = document.createElement('canvas');
  cv.width = clamp(Math.ceil(g.w * k), 2, 8192); cv.height = clamp(Math.ceil(g.h * k), 2, 8192);
  const ctx = cv.getContext('2d');
  ctx.scale(cv.width / g.w, cv.height / g.h); ctx.translate(g.w / 2, g.h / 2);
  if (c.kind === 'shape') {
    const s = c.shape;
    ctx.beginPath();
    if (s.type === 'ellipse') ctx.ellipse(0, 0, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
    else ctx.roundRect(-s.w / 2, -s.h / 2, s.w, s.h, Math.min(s.radius || 0, s.w / 2, s.h / 2));
    if (s.fillOn !== false) { ctx.fillStyle = s.fill; ctx.fill(); }
    if (s.strokeW > 0) { ctx.lineWidth = s.strokeW; ctx.strokeStyle = s.stroke; ctx.stroke(); }
    return cv;
  }
  const tx = c.text, size = tx.size;
  ctx.font = textFont(tx, size); ctx.textBaseline = 'middle'; ctx.textAlign = tx.align;
  const ax = tx.align === 'left' ? -g.tw / 2 : tx.align === 'right' ? g.tw / 2 : 0;
  if (tx.bgOn) {
    ctx.save(); ctx.globalAlpha = tx.bgOpacity ?? 0.6; ctx.fillStyle = tx.bg;
    ctx.beginPath(); ctx.roundRect(-g.box.w / 2, -g.box.h / 2, g.box.w, g.box.h, size * 0.18); ctx.fill(); ctx.restore();
  }
  const lh = size * 1.2, kk = cv.width / g.w; // canvas shadows ignore the transform
  String(tx.content || '').split('\n').forEach((line, i) => {
    const y = -g.th / 2 + lh * (i + 0.5);
    if (tx.shadow) { ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = size * 0.12 * kk; ctx.shadowOffsetY = size * 0.04 * kk; }
    if (tx.outline > 0) { ctx.lineJoin = 'round'; ctx.lineWidth = tx.outline * 2; ctx.strokeStyle = tx.outlineColor || '#000'; ctx.strokeText(line, ax, y); ctx.shadowColor = 'transparent'; }
    ctx.fillStyle = tx.color; ctx.fillText(line, ax, y); ctx.shadowColor = 'transparent';
  });
  return cv;
}
