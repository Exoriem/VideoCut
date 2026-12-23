// Preview overlay: selection frame, resize handles, click-to-select and smart snapping guides
window.Overlay = {
  ready: false,
  cv: null, ctx: null, wrap: null,
  drag: null,
  guides: [],
  hoverId: null,
  HANDLE: 6, // half size in css px
  SNAP_PX: 8,

  init() {
    this.cv = document.getElementById('previewOverlay');
    this.ctx = this.cv.getContext('2d');
    this.wrap = document.getElementById('previewWrap');
    this.cv.addEventListener('mousedown', (e) => this.onDown(e));
    this.cv.addEventListener('mousemove', (e) => { if (!this.drag) this.onHover(e); });
    this.cv.addEventListener('mouseleave', () => { if (this.hoverId) { this.hoverId = null; this.draw(); } });
    this.cv.addEventListener('dblclick', (e) => this.onDbl(e));
    this.cv.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('mousemove', (e) => this.onMove(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    window.addEventListener('keydown', (e) => { if (e.key === 'Shift' && this.drag) this.onMove(this.lastEvt || e, true); });
    window.addEventListener('keyup', (e) => { if (e.key === 'Shift' && this.drag) this.onMove(Object.assign({}, this.lastEvt, { shiftKey: false }), true); });
    new ResizeObserver(() => this.draw()).observe(this.wrap);
    this.ready = true;
    this.draw();
  },

  // ---------- geometry
  view() {
    const P = Store.project.settings;
    const wr = this.wrap.getBoundingClientRect();
    const cr = Player.canvas.getBoundingClientRect();
    const s = cr.width / P.width;
    return { ox: cr.left - wr.left, oy: cr.top - wr.top, s, wr, PW: P.width, PH: P.height };
  },
  toScreen(v, x, y) { return [v.ox + x * v.s, v.oy + y * v.s]; },
  toProject(v, e) { return [(e.clientX - v.wr.left - v.ox) / v.s, (e.clientY - v.wr.top - v.oy) / v.s]; },

  // bounds of a clip in project pixels: centre, size, rotation (radians)
  bounds(c) {
    const P = Store.project.settings, lt = clamp(Player.time - c.start, 0, clipDur(c)), v = (k) => valAt(c, 'transform.' + k, lt);
    const s = c.kind === 'adjust' || c.kind === 'audio' ? null : Player.baseSize(c);
    if (!s) return null;
    const q = s.box || s, k = v('scale');
    return { cx: P.width / 2 + v('x') * P.width, cy: P.height / 2 + v('y') * P.height, w: q.w * k, h: q.h * k, rot: v('rotation') * Math.PI / 180, scale: k };
  },
  aabb(b) {
    const c = Math.abs(Math.cos(b.rot)), s = Math.abs(Math.sin(b.rot));
    const hw = (b.w * c + b.h * s) / 2, hh = (b.w * s + b.h * c) / 2;
    return { l: b.cx - hw, r: b.cx + hw, t: b.cy - hh, b: b.cy + hh, cx: b.cx, cy: b.cy };
  },
  local(b, px, py) { // project point -> clip local (unrotated, centred)
    const dx = px - b.cx, dy = py - b.cy, c = Math.cos(-b.rot), s = Math.sin(-b.rot);
    return [dx * c - dy * s, dx * s + dy * c];
  },
  world(b, lx, ly) {
    const c = Math.cos(b.rot), s = Math.sin(b.rot);
    return [b.cx + lx * c - ly * s, b.cy + lx * s + ly * c];
  },

  // visible visual clips at the playhead, topmost first
  activeClips() {
    const t = Player.time, P = Store.project;
    const out = [];
    for (const tr of P.tracks) {
      if (tr.type !== 'video' || tr.hidden) continue;
      const list = P.clips.filter(c => c.trackId === tr.id && c.enabled !== false && t >= c.start && t < clipEnd(c));
      for (let i = list.length - 1; i >= 0; i--) out.push({ c: list[i], locked: tr.locked });
    }
    return out;
  },
  selectedActive() {
    const ids = Store.selection;
    return this.activeClips().filter(a => ids.has(a.c.id) && !a.locked).map(a => a.c);
  },

  handles(b) {
    const hw = b.w / 2, hh = b.h / 2;
    return [
      { sx: -1, sy: -1, x: -hw, y: -hh, cur: 'nwse-resize' }, { sx: 1, sy: -1, x: hw, y: -hh, cur: 'nesw-resize' },
      { sx: 1, sy: 1, x: hw, y: hh, cur: 'nwse-resize' }, { sx: -1, sy: 1, x: -hw, y: hh, cur: 'nesw-resize' },
      { sx: 0, sy: -1, x: 0, y: -hh, cur: 'ns-resize' }, { sx: 1, sy: 0, x: hw, y: 0, cur: 'ew-resize' },
      { sx: 0, sy: 1, x: 0, y: hh, cur: 'ns-resize' }, { sx: -1, sy: 0, x: -hw, y: 0, cur: 'ew-resize' }
    ];
  },
  hit(e) {
    const v = this.view();
    const [px, py] = this.toProject(v, e);
    const tol = (this.HANDLE + 3) / v.s;
    this.rotHit = null;
    // handles / body of selected first
    for (const c of this.selectedActive()) {
      const b = this.bounds(c); if (!b) continue;
      const [lx, ly] = this.local(b, px, py);
      for (const h of this.handles(b)) if (Math.abs(lx - h.x) <= tol && Math.abs(ly - h.y) <= tol) return { c, b, handle: h };
      // just outside a corner: rotate, like Premiere's Motion frame
      const ox = Math.abs(lx) - b.w / 2, oy = Math.abs(ly) - b.h / 2;
      if (ox > 0 && oy > 0 && ox < 22 / v.s && oy < 22 / v.s) return { c, b, rotate: true };
      if (Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2) return { c, b, body: true };
    }
    for (const a of this.activeClips()) {
      if (a.locked) continue;
      const b = this.bounds(a.c); if (!b) continue;
      const [lx, ly] = this.local(b, px, py);
      if (Math.abs(lx) <= b.w / 2 && Math.abs(ly) <= b.h / 2) return { c: a.c, b, body: true, unselected: !Store.selection.has(a.c.id) };
    }
    return null;
  },

  // snap targets (project px): canvas edges/centre + other visible clips
  targets(excludeIds) {
    const P = Store.project.settings;
    const xs = [0, P.width / 2, P.width], ys = [0, P.height / 2, P.height];
    for (const a of this.activeClips()) {
      if (excludeIds.has(a.c.id)) continue;
      const b = this.bounds(a.c); if (!b) continue;
      const bb = this.aabb(b);
      xs.push(bb.l, bb.cx, bb.r); ys.push(bb.t, bb.cy, bb.b);
    }
    return { xs, ys };
  },
  bestSnap(values, targets, th) {
    let best = null;
    for (const v of values) for (const tg of targets) {
      const d = tg - v;
      if (Math.abs(d) <= th && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: tg };
    }
    return best;
  },

  // ---------- events
  onHover(e) {
    if (App.picker) { this.cv.style.cursor = 'crosshair'; return; }
    const cur = { hand: 'grab', zoom: 'zoom-in', type: 'text', rect: 'crosshair', ellipse: 'crosshair' }[Timeline.tool];
    if (cur) { this.cv.style.cursor = cur; return; }
    const h = this.hit(e);
    this.cv.style.cursor = h ? (h.rotate ? 'alias' : h.handle ? h.handle.cur : 'move') : 'default';
    const id = h && h.unselected ? h.c.id : null;
    if (id !== this.hoverId) { this.hoverId = id; this.draw(); }
  },
  onDown(e) {
    if (e.button !== 0) return;
    App.hideCtx();
    if (App.picker) { // eyedropper
      const r = Player.canvas.getBoundingClientRect(), k = Player.canvas.width / r.width, d = Player.ctx.getImageData(clamp((e.clientX - r.left) * k, 0, Player.canvas.width - 1), clamp((e.clientY - r.top) * k, 0, Player.canvas.height - 1), 1, 1).data;
      const fn = App.picker; App.picker = null; return fn('#' + [...d].slice(0, 3).map(x => x.toString(16).padStart(2, '0')).join(''));
    }
    const tool = Timeline.tool, v0 = this.view(), [x0, y0] = this.toProject(v0, e);
    if (tool === 'hand') { this.drag = { pan: true, x: e.clientX, y: e.clientY, px: Player.panX, py: Player.panY }; return; }
    if (tool === 'zoom') { const s = v0.s * (e.altKey ? 1 / 1.5 : 1.5); Player.zoom = clamp(s, 0.05, 8); Player.fitCanvas(); App.updateToggles(); return; }
    if (tool === 'type') { App.addText('title', null, null, { x: (x0 - v0.PW / 2) / v0.PW, y: (y0 - v0.PH / 2) / v0.PH }); App.setTool('select'); return; }
    if (tool === 'rect' || tool === 'ellipse') { this.drag = { shape: tool, x0, y0, x1: x0, y1: y0 }; return; }
    const h = this.hit(e);
    if (!h) { Store.clearSelection(); this.draw(); return; }
    e.preventDefault();
    if (h.unselected) Store.select([h.c.id], e.ctrlKey);
    const v = this.view();
    const [px, py] = this.toProject(v, e);
    if (h.rotate) { this.drag = { c: h.c, b: h.b, rotate: true, a0: Math.atan2(py - h.b.cy, px - h.b.cx), r0: h.b.rot }; return; }
    this.drag = {
      c: h.c, b: h.b, handle: h.handle || null, px, py,
      orig: { scale: h.b.scale },
      tg: this.targets(new Set([h.c.id])),
      started: false
    };
    this.lastEvt = e;
  },
  onMove(e, force) {
    const d = this.drag;
    if (!d) return;
    this.lastEvt = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    const v = this.view();
    const [px, py] = this.toProject(v, e);
    if (d.pan) { if (Player.zoom === 'fit') Player.zoom = v.s; Player.panX = d.px + e.clientX - d.x; Player.panY = d.py + e.clientY - d.y; return Player.fitCanvas(); }
    if (d.shape) { d.x1 = px; d.y1 = e.shiftKey ? d.y0 + Math.sign(py - d.y0) * Math.abs(px - d.x0) : py; return this.draw(); }
    if (d.rotate) {
      if (!d.started) { Store.checkpoint(L('Obrót', 'Rotation')); d.started = true; }
      let a = (d.r0 + Math.atan2(py - d.b.cy, px - d.b.cx) - d.a0) * 180 / Math.PI; a = ((a + 180) % 360 + 360) % 360 - 180;
      if (Timeline.snap && !e.shiftKey) { const n = Math.round(a / 45) * 45; if (Math.abs(a - n) < 3) a = n; }
      setProp(d.c, 'transform.rotation', Math.round(a * 10) / 10); return Player.render();
    }
    if (!d.started) {
      if (!force && Math.hypot((px - d.px) * v.s, (py - d.py) * v.s) < 3) return;
      Store.checkpoint(L('Przekształć w podglądzie', 'Transform')); d.started = true;
    }
    const P = Store.project.settings;
    const th = this.SNAP_PX / v.s;
    const snapOn = Timeline.snap && !e.shiftKey;
    const c = d.c, b = d.b;
    this.guides = [];
    if (!d.handle) {
      // move
      let cx = b.cx + (px - d.px), cy = b.cy + (py - d.py);
      if (snapOn) {
        const bb = this.aabb({ ...b, cx, cy });
        const sx = this.bestSnap([bb.l, bb.cx, bb.r], d.tg.xs, th);
        const sy = this.bestSnap([bb.t, bb.cy, bb.b], d.tg.ys, th);
        if (sx) { cx += sx.d; this.guides.push({ x: sx.at }); }
        if (sy) { cy += sy.d; this.guides.push({ y: sy.at }); }
      }
      setProp(c, 'transform.x', r5((cx - P.width / 2) / P.width));
      setProp(c, 'transform.y', r5((cy - P.height / 2) / P.height));
    } else {
      // resize from the opposite handle (anchor)
      const h = d.handle;
      const ax = -h.sx * b.w / 2, ay = -h.sy * b.h / 2;
      const vx = h.x - ax, vy = h.y - ay;
      const [lx, ly] = this.local(b, px, py);
      // follow the cursor on the dominant axis so the grabbed edge/corner stays under the mouse
      const rs = [];
      if (vx) rs.push((lx - ax) / vx);
      if (vy) rs.push((ly - ay) / vy);
      let ratio = Math.max(...rs);
      const minR = 8 / Math.min(b.w, b.h);
      ratio = Math.max(minR, ratio);
      if (snapOn && Math.abs(Math.sin(b.rot)) < 1e-6) {
        const [awx, awy] = this.world(b, ax, ay);
        const flip = Math.cos(b.rot) < 0 ? -1 : 1;
        const opts = [];
        if (h.sx) {
          const dirx = h.sx * flip;
          const edge = awx + dirx * b.w * ratio;
          const s = this.bestSnap([edge], d.tg.xs, th);
          if (s) opts.push({ r: (s.at - awx) / (dirx * b.w), d: Math.abs(s.d), g: { x: s.at } });
        }
        if (h.sy) {
          const diry = h.sy * flip;
          const edge = awy + diry * b.h * ratio;
          const s = this.bestSnap([edge], d.tg.ys, th);
          if (s) opts.push({ r: (s.at - awy) / (diry * b.h), d: Math.abs(s.d), g: { y: s.at } });
        }
        opts.sort((a, z) => a.d - z.d);
        if (opts.length && opts[0].r > minR) { ratio = opts[0].r; this.guides.push(opts[0].g); }
      }
      const [ncx, ncy] = this.world(b, ax * (1 - ratio), ay * (1 - ratio));
      setProp(c, 'transform.scale', r5(d.orig.scale * ratio));
      setProp(c, 'transform.x', r5((ncx - P.width / 2) / P.width));
      setProp(c, 'transform.y', r5((ncy - P.height / 2) / P.height));
      d.ratio = ratio;
    }
    Player.textCache = {};
    Player.render();
  },
  onUp() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.guides = [];
    if (d.shape) { const w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0); if (w > 4 && h > 4) App.addShape(d.shape, { x: (d.x0 + d.x1) / 2, y: (d.y0 + d.y1) / 2, w, h }); App.setTool('select'); return; }
    if (d.started) Store.changed();
    this.draw();
  },
  onWheel(e) {
    if (e.ctrlKey || e.altKey) { e.preventDefault(); Player.zoom = clamp(this.view().s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 0.05, 8); Player.fitCanvas(); return App.updateToggles(); }
    const c = App.activeSelectedVisual();
    if (!c || c.kind === 'adjust') return;
    e.preventDefault();
    if (!this._wheelT) Store.checkpoint(L('Skala', 'Scale'));
    clearTimeout(this._wheelT);
    this._wheelT = setTimeout(() => { this._wheelT = null; Store.changed(); }, 400);
    setProp(c, 'transform.scale', round3(clamp(valAt(c, 'transform.scale', Player.time - c.start) * (e.deltaY < 0 ? 1.05 : 1 / 1.05), 0.01, 20)));
    Player.textCache = {};
    Player.render();
  },
  onDbl(e) {
    const h = this.hit(e);
    if (h && h.c.kind === 'text') {
      App.showPanel('graphics'); setTimeout(() => { const ta = document.querySelector('#graphics textarea'); if (ta) { ta.focus(); ta.select(); } }, 30);
    }
  },

  // ---------- drawing
  draw() {
    if (!this.ready) return;
    const dpr = window.devicePixelRatio || 1;
    const W = this.wrap.clientWidth, H = this.wrap.clientHeight;
    if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) {
      this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr);
      this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const v = this.view();
    if (!v.s || document.fullscreenElement && Player.playing) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7c5cff';

    if (App.settings.safe) { // action safe 90 %, title safe 80 %
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
      for (const k of [0.9, 0.8]) { const w = v.PW * v.s, h = v.PH * v.s; ctx.strokeRect(Math.round(v.ox + w * (1 - k) / 2) + .5, Math.round(v.oy + h * (1 - k) / 2) + .5, w * k, h * k); }
    }
    if (this.drag && this.drag.shape) { const d = this.drag, [a, b] = this.toScreen(v, d.x0, d.y0), [p, q] = this.toScreen(v, d.x1, d.y1); ctx.strokeStyle = accent; ctx.beginPath(); if (d.shape === 'rect') ctx.rect(a, b, p - a, q - b); else ctx.ellipse((a + p) / 2, (b + q) / 2, Math.abs(p - a) / 2, Math.abs(q - b) / 2, 0, 0, 7); ctx.stroke(); }
    // guides
    if (this.guides.length) {
      ctx.save();
      ctx.strokeStyle = '#ff3ea5'; ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
      for (const g of this.guides) {
        ctx.beginPath();
        if (g.x !== undefined) { const [x] = this.toScreen(v, g.x, 0); ctx.moveTo(Math.round(x) + 0.5, v.oy - 10); ctx.lineTo(Math.round(x) + 0.5, v.oy + v.PH * v.s + 10); }
        else { const [, y] = this.toScreen(v, 0, g.y); ctx.moveTo(v.ox - 10, Math.round(y) + 0.5); ctx.lineTo(v.ox + v.PW * v.s + 10, Math.round(y) + 0.5); }
        ctx.stroke();
      }
      ctx.restore();
    }
    // hover outline
    if (this.hoverId && !this.drag) {
      const c = Store.getClip(this.hoverId);
      const b = c && this.bounds(c);
      if (b) this.drawBox(ctx, v, b, 'rgba(255,255,255,.55)', false, true);
    }
    // selection frames
    for (const c of this.selectedActive()) {
      const b = this.bounds(c); if (!b) continue;
      this.drawBox(ctx, v, b, accent, true, false);
      if (this.drag && this.drag.c === c && this.drag.handle) {
        const [x, y] = this.toScreen(v, b.cx, b.cy);
        const txt = Math.round(b.scale * 100) + '%';
        ctx.font = '600 11px Segoe UI'; const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.beginPath(); ctx.roundRect(x - tw / 2 - 6, y - 10, tw + 12, 20, 5); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x, y);
      }
    }
  },
  drawBox(ctx, v, b, color, withHandles, dashed) {
    const [x, y] = this.toScreen(v, b.cx, b.cy);
    const w = b.w * v.s, h = b.h * v.s;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(b.rot);
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    if (withHandles) {
      ctx.setLineDash([]);
      const hs = this.HANDLE;
      for (const hd of this.handles({ w, h })) {
        ctx.fillStyle = '#fff'; ctx.strokeStyle = color; ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (hd.sx && hd.sy) ctx.rect(hd.x - hs, hd.y - hs, hs * 2, hs * 2);
        else ctx.roundRect(hd.x - (hd.sx ? hs * 0.7 : hs * 1.3), hd.y - (hd.sy ? hs * 0.7 : hs * 1.3), hd.sx ? hs * 1.4 : hs * 2.6, hd.sy ? hs * 1.4 : hs * 2.6, 2);
        ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  }
};
