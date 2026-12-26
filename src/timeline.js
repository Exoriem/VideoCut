// Timeline panel: drawing, tools and mouse work. The editing maths lives in edit.js
const TRACK_H = { video: 50, audio: 50 };
const RULER_H = 44;
const LABELS = { iris: ['#6f7fe8', 'Irys', 'Iris'], violet: ['#9a6bd6', 'Fiolet', 'Violet'], caribbean: ['#2fae8f', 'Karaibski', 'Caribbean'], lavender: ['#c884d8', 'Lawenda', 'Lavender'], cerulean: ['#3a9fc9', 'Błękit', 'Cerulean'], forest: ['#5f9e4a', 'Leśny', 'Forest'], rose: ['#e0708f', 'Róż', 'Rose'], mango: ['#e09a45', 'Mango', 'Mango'] };
const TOOLS = {
  select: ['V', 'Zaznaczanie', 'Selection Tool', 'cursor'], trackFwd: ['A', 'Zaznacz ścieżki w przód', 'Track Select Forward Tool', 'trackFwd'], trackBack: ['Shift+A', 'Zaznacz ścieżki w tył', 'Track Select Backward Tool', 'trackBack'],
  ripple: ['B', 'Ripple – przycinanie z przesunięciem reszty', 'Ripple Edit Tool', 'rippleTool'], roll: ['N', 'Rolling – przesuwanie punktu cięcia', 'Rolling Edit Tool', 'rollTool'], rate: ['R', 'Rozciąganie prędkości', 'Rate Stretch Tool', 'rateTool'],
  razor: ['C', 'Żyletka (Shift: wszystkie ścieżki)', 'Razor Tool (Shift: all tracks)', 'razor'], slip: ['Y', 'Slip – zmiana treści klipu', 'Slip Tool', 'slipTool'], slide: ['U', 'Slide – przesuwanie między sąsiadami', 'Slide Tool', 'slideTool'],
  pen: ['P', 'Pióro (klatki kluczowe)', 'Pen Tool (keyframes)', 'pen'], rect: ['', 'Prostokąt', 'Rectangle Tool', 'rect'], ellipse: ['', 'Elipsa', 'Ellipse Tool', 'ellipse'],
  hand: ['H', 'Rączka', 'Hand Tool', 'hand'], zoom: ['Z', 'Lupa (Alt: oddal)', 'Zoom Tool (Alt: zoom out)', 'zoomIn'], type: ['T', 'Tekst', 'Type Tool', 'text']
};
const volFrac = (v) => v <= 1 ? v * 0.7 : Math.min(1, 0.7 + (v - 1) * 0.3); // 0..+6 dB on the rubber band
const fracVol = (f) => f <= 0.7 ? f / 0.7 : 1 + (f - 0.7) / 0.3;

const Timeline = {
  pps: 60, tool: 'select', snap: true, drag: null, clipEls: {}, gap: null, drop: null,

  init() {
    const $ = (id) => document.getElementById(id);
    this.scrollEl = $('tlScroll'); this.contentEl = $('tlContent'); this.tracksEl = $('tracks'); this.headersEl = $('trackHeaders'); this.ruler = $('ruler');
    this.playheadEl = $('playhead'); this.snapLine = $('snapLine'); this.markersEl = $('markers'); this.selBox = $('selBox'); this.ioBand = $('ioBand'); this.tip = $('tlTip'); this.ghost = $('dropGhost');
    this.scrollEl.addEventListener('scroll', () => { this.headersEl.style.transform = `translateY(${-this.scrollEl.scrollTop}px)`; this.readView(); this.drawRuler(); this.queueVisuals(); });
    this.scrollEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.altKey) { e.preventDefault(); this.zoomAt(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX); }
      else if (!e.shiftKey && Math.abs(e.deltaX) < 1 && this.contentEl.scrollHeight <= this.scrollEl.clientHeight + 2) { e.preventDefault(); this.scrollEl.scrollLeft += e.deltaY; }
    }, { passive: false });
    document.getElementById('tlHeaders').addEventListener('wheel', (e) => { this.scrollEl.scrollTop += e.deltaY; });
    new ResizeObserver(() => { this.updateWidth(); this.readView(); this.drawRuler(); this.updatePlayhead(false); this.queueVisuals(); }).observe(this.scrollEl);
    this.ruler.addEventListener('mousedown', (e) => this.startScrub(e));
    this.ruler.addEventListener('contextmenu', (e) => { e.preventDefault(); App.showCtx(e.clientX, e.clientY, Menus.ctx(['markIn', 'markOut', 'clearInOut', '-', 'marker', 'nextMarker', 'prevMarker', 'clearMarkers'])); });
    document.querySelector('.ph-head').addEventListener('mousedown', (e) => { e.stopPropagation(); this.startScrub(e); });
    this.tracksEl.addEventListener('mousedown', (e) => this.onDown(e));
    this.tracksEl.addEventListener('dblclick', (e) => {
      const tr = e.target.closest('.trans'); if (tr) return App.showPanel('controls');
      const c = this.clipOf(e); if (!c || this.tool !== 'select') return;
      if (isGraphic(c)) App.showPanel('graphics'); else if (c.mediaId) Monitor.open(Store.getMedia(c.mediaId), Player.srcTime(c, this.xToTime(e)));
    });
    this.tracksEl.addEventListener('contextmenu', (e) => this.onContext(e));
    this.tracksEl.addEventListener('mousemove', (e) => this.onHover(e));
    this.tracksEl.addEventListener('mouseleave', () => this.razorLine(null));
    window.addEventListener('mousemove', (e) => this.onMove(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));
    this.bindDrop();
    this.setZoom(60);
  },

  // ---------- coordinates and zoom
  xToTime(e) { const r = this.scrollEl.getBoundingClientRect(); return Math.max(0, (e.clientX - r.left + this.scrollEl.scrollLeft) / this.pps); },
  clipOf(e) { const el = e.target.closest('.clip'); return el ? Store.getClip(el.dataset.id) : null; },
  zoomAt(f, clientX) {
    const r = this.scrollEl.getBoundingClientRect(), mx = clientX === undefined ? clamp(Player.time * this.pps - this.scrollEl.scrollLeft, 0, r.width) : clientX - r.left;
    const at = (mx + this.scrollEl.scrollLeft) / this.pps;
    this.zooming = true; clearTimeout(this._zt); this._zt = setTimeout(() => { this.zooming = false; this.queueVisuals(); }, 90);
    this.setZoom(this.pps * f, (pps) => at * pps - mx);
  },
  setZoom(pps, scroll) { // scroll: new scroll position for the new scale
    this.pps = clamp(pps, 0.5, 3000);
    const s = document.getElementById('zoomSlider');
    s.value = Math.log(this.pps / 0.5) / Math.log(6000) * 100;
    App.updateRange(s);
    this.updateWidth();
    if (scroll) this.scrollEl.scrollLeft = scroll(this.pps);
    this.readView(); this.drawRuler(); this.updatePlayhead(true, false);
    this.syncClips(); this.renderTrans(); this.renderGap(); this.renderMarkers(); this.queueVisuals();
  },
  zoomFromSlider(v) { this.zoomAt(0.5 * Math.pow(6000, v / 100) / this.pps); },
  zoomFit() {
    if (this._fit && this._fit.pps !== this.pps && Math.abs(this.pps - this._fit.fit) < 0.01) { const f = this._fit; this._fit = null; this.setZoom(f.pps, () => f.sl); return; } // "\" again returns to the previous zoom
    const fit = clamp((this.scrollEl.clientWidth - 40) / (Store.duration() || 30), 0.5, 3000);
    this._fit = { pps: this.pps, sl: this.scrollEl.scrollLeft, fit };
    this.setZoom(fit, () => 0);
  },
  updateWidth() {
    const d = Store.duration(), W = this.scrollEl.clientWidth;
    this.contentEl.style.width = Math.max(W, (d + Math.max(30, d * 0.3)) * this.pps) + 'px';
    Object.assign(this.ruler.style, { width: W + 'px', left: '0px', position: 'sticky' });
  },
  trackH(tr) { return tr.h || TRACK_H[tr.type]; },

  // ---------- rendering
  // Elements are kept and updated in place. Clips and transitions exist in the page only near the visible part,
  // so the cost depends on what is on screen and not on the length of the project.
  render() {
    if (!this.tracksEl) return;
    const P = Store.project, V = [], H = [], rows = new Map(), heads = new Map();
    this.updateWidth();
    let prev = null;
    for (const tr of P.tracks) {
      if (prev === 'video' && tr.type === 'audio') { H.push(this._divH || (this._divH = this.divider())); V.push(this._divV || (this._divV = this.divider())); }
      prev = tr.type;
      const key = this.headKey(tr), h = this.heads.get(tr.id);
      const head = h && h.key === key ? h.el : this.header(tr); heads.set(tr.id, { key, el: head }); H.push(head);
      const row = this.rows.get(tr.id) || document.createElement('div');
      const cls = 'track ' + tr.type + (tr.hidden ? ' hidden-track' : '') + (Store.audible(tr) || tr.type === 'video' ? '' : ' muted-track') + (tr.locked ? ' locked-track' : '');
      if (row.className !== cls) row.className = cls;
      row.style.height = this.trackH(tr) + 'px'; row.dataset.id = tr.id; row.dataset.type = tr.type;
      rows.set(tr.id, row); V.push(row);
    }
    this.rows = rows; this.heads = heads;
    this.arrange(this.headersEl, H); this.arrange(this.tracksEl, V);
    this.readView();
    this.syncClips(); this.renderTrans(); this.renderGap();
    this.tracksEl.querySelectorAll('.tl-empty').forEach(x => x.remove());
    if (!P.clips.length) { const e = document.createElement('div'); e.className = 'tl-empty'; e.textContent = t('tl.empty'); const v = Edit.ofType('video')[0]; this.row(v.id)?.appendChild(e); }
    this.tracksEl.dataset.tool = this.tool;
    this.markActiveTrack(); this.renderMarkers(); this.drawRuler(); this.updatePlayhead(); this.queueVisuals();
  },
  rows: new Map(), heads: new Map(), transEls: new Map(),
  divider() { const d = document.createElement('div'); d.className = 'track-divider'; return d; },
  arrange(parent, list) { // make list the children of parent, touching only what differs
    list.forEach((el, i) => { if (parent.children[i] !== el) parent.insertBefore(el, parent.children[i] || null); });
    while (parent.children.length > list.length) parent.lastChild.remove();
  },
  // everything a track header shows
  headKey(tr) { const src = window.Panels && Monitor.media; return JSON.stringify([LANG, tr.name, tr.label, tr.type, this.trackH(tr), tr.locked, tr.target, tr.sync !== false, tr.hidden, tr.muted, tr.solo, Recorder.trackId === tr.id, src && [src.type, src.hasAudio], Store.patch, src && Edit.patched(tr.type) === tr]); },
  // timeline seconds for which clips exist in the page
  span(margin = 600) { return [(this.sl - margin) / this.pps, (this.sl + this.vw + margin) / this.pps]; },
  sl: 0, vw: 0, // scroll position and width, read once per update: reading them between changes would force a page layout each time
  readView() { this.sl = this.scrollEl.scrollLeft; this.vw = this.scrollEl.clientWidth; },
  syncClips() {
    const [a, b] = this.span(), seen = new Set();
    for (const c of Store.project.clips) if (c.start < b && clipEnd(c) > a) { seen.add(c.id); this.renderClip(c); }
    for (const id in this.clipEls) if (!seen.has(id)) { this.clipEls[id].remove(); delete this.clipEls[id]; }
  },
  row(id) { return this.rows.get(id) || null; },
  header(tr) {
    const V = tr.type === 'video', h = this.trackH(tr), head = document.createElement('div');
    const p = Store.patch[V ? 'v' : 'a'], src = window.Panels && Monitor.media, has = src && (V ? src.type !== 'audio' : src.hasAudio), on = has && p !== false && Edit.patched(tr.type) === tr;
    head.className = 'track-head ' + tr.type; head.dataset.id = tr.id; head.style.height = h + 'px';
    const b = (act, on2, body, title, cls = '') => `<button class="th-btn ${cls} ${on2 ? 'on' : ''}" data-act="${act}" title="${title}">${body}</button>`;
    head.innerHTML = `<div class="th-line">
      ${has ? b('patch', on, V ? 'V1' : 'A1', L('Źródło: tu trafi materiał przy Wstaw / Nadpisz', 'Source patching for Insert and Overwrite'), 'txt patch') : '<span class="th-btn txt"></span>'}
      ${b('lock', tr.locked, icon(tr.locked ? 'lock' : 'unlock'), t('tl.lock'))}
      ${b('target', tr.target, escapeHtml(tr.name), L('Ścieżka docelowa (cięcia, wklejanie, Lift/Extract)', 'Track targeting'), 'txt target')}
      ${b('sync', tr.sync !== false, icon('sync'), L('Sync Lock – przesuwaj razem przy wstawianiu i ripple', 'Sync Lock'))}
      ${V ? b('hide', !tr.hidden, icon(tr.hidden ? 'eyeOff' : 'eye'), L('Widoczność ścieżki', 'Toggle Track Output')) : b('mute', tr.muted, 'M', L('Wycisz ścieżkę', 'Mute Track'), 'txt mute') + b('solo', tr.solo, 'S', L('Solo', 'Solo Track'), 'txt solo') + b('rec', Recorder.trackId === tr.id, icon('mic'), L('Nagraj głos (Voice-over)', 'Voice-over record'), 'rec')}
      </div>${h >= 62 ? `<div class="th-name">${escapeHtml(tr.label || (V ? L('Wideo ', 'Video ') : 'Audio ') + tr.name.slice(1))}</div>` : ''}<div class="th-size"></div>`;
    head.addEventListener('mousedown', (e) => { if (!e.target.closest('.th-btn,.th-size')) this.setActiveTrack(tr.id); });
    head.querySelectorAll('[data-act]').forEach(x => x.addEventListener('click', (e) => this.trackAction(Store.getTrack(tr.id), x.dataset.act, e)));
    head.addEventListener('dblclick', (e) => { if (e.target.closest('.th-btn,.th-size')) return; const T = Store.getTrack(tr.id); T.h = this.trackH(T) > 62 ? 0 : 90; this.render(); });
    head.addEventListener('contextmenu', (e) => {
      e.preventDefault(); this.setActiveTrack(tr.id);
      App.showCtx(e.clientX, e.clientY, [
        { label: L('Zmień nazwę…', 'Rename…'), fn: async () => { const n = await App.prompt(L('Nazwa ścieżki', 'Track name'), tr.label || ''); if (n !== null) { Store.checkpoint(L('Nazwa ścieżki', 'Rename track')); const T = Store.getTrack(tr.id); T.label = n; if (this.trackH(T) < 62) T.h = 66; Store.changed(); } } }, '-',
        ...Menus.ctx(['addVideoTrack', 'addAudioTrack']), { label: t('tl.deleteTrack'), fn: () => this.trackAction(Store.getTrack(tr.id), 'del') }, ...Menus.ctx(['deleteEmptyTracks', '-', 'expandTracks', 'minTracks'])]);
    });
    head.querySelector('.th-size').addEventListener('mousedown', (e) => { e.preventDefault(); this.drag = { type: 'height', tr, y: e.clientY, h }; });
    return head;
  },
  renderClip(c) {
    const row = this.row(c.trackId); if (!row) return;
    let el = this.clipEls[c.id];
    const lb = LABELS[c.label], m = Store.getMedia(c.mediaId), fxOn = c.effects.length > 0 || Object.values(c.kf).some(k => k.length);
    const off = m && m.type !== 'image' && MediaLib.cache[m.id]?.status === 'missing';
    const label = c.kind === 'text' ? (c.text.content || '').split('\n')[0] || c.name : c.name;
    const info = (c.speed !== 1 || c.reverse ? `[${c.reverse ? '-' : ''}${Math.round(c.speed * 10000) / 100}%] ` : '') + (c.muted ? '🔇' : '');
    if (!el) {
      el = this.clipEls[c.id] = document.createElement('div'); el.dataset.id = c.id;
      el.innerHTML = '<canvas class="clip-cv"></canvas><div class="clip-label"><span class="fxb">fx</span><span class="nm"></span><span></span></div><div class="clip-fade in"></div><div class="clip-fade out"></div><div class="clip-handle l"></div><div class="clip-handle r"></div>';
      const [cv, lab, fi, fo] = el.children; el._p = { cv, fx: lab.children[0], nm: lab.children[1], info: lab.children[2], fi, fo };
    }
    const p = el._p, key = [c.kind, c.label, c.enabled, off, fxOn, !!c.linkId, info, label].join('\n');
    if (el._key !== key) {
      el._key = key;
      el._z = 0; el._w = null;
      el.className = `clip ${c.kind}` + (c.enabled === false ? ' disabled' : '') + (off ? ' offline' : '');
      if (lb) el.style.setProperty('--clip', lb[0]); else el.style.removeProperty('--clip');
      p.fx.classList.toggle('on', fxOn); p.nm.classList.toggle('linked', !!c.linkId); p.nm.textContent = el.title = label; p.info.textContent = info;
    }
    el.classList.toggle('selected', Store.selection.has(c.id));
    this.positionClip(el, c); this.updateFades(el, c);
    if (el.parentElement !== row) row.appendChild(el);
  },
  positionClip(el, c) {
    const l = c.start * this.pps, w = Math.max(2, clipDur(c) * this.pps);
    if (el._l !== l) el.style.left = (el._l = l) + 'px';
    if (el._w !== w) { // too narrow for any content: nothing inside is laid out
      const z = w < 5 ? 2 : w < 16 ? 1 : 0; if (el._z !== z) { el._z = z; el.classList.toggle('tiny', z > 0); el.classList.toggle('dot', z > 1); }
      el.style.width = (el._w = w) + 'px';
    }
  },
  updateFades(el, c) {
    const a = c.kind === 'audio', i = (a ? c.audioFadeIn : c.fadeIn) * this.pps, o = (a ? c.audioFadeOut : c.fadeOut) * this.pps, p = el._p;
    if (el._fi !== i) p.fi.style.width = (el._fi = i) + 'px';
    if (el._fo !== o) p.fo.style.width = (el._fo = o) + 'px';
  },
  renderTrans() {
    const [a, b] = this.span(), seen = new Set();
    for (const tx of Store.project.transitions) {
      const w = transWindow(tx), row = this.row(tx.trackId); if (!w || !row || w.s > b || w.e < a) continue;
      seen.add(tx.id);
      let el = this.transEls.get(tx.id); const key = LANG + tx.type + tx.dur;
      if (!el) { el = document.createElement('div'); el.className = 'trans'; el.dataset.id = tx.id; this.transEls.set(tx.id, el); }
      if (el._key !== key) { el._key = key; el.title = transName(tx.type) + ' · ' + fmtTC(tx.dur); el.innerHTML = `<span>${transName(tx.type)}</span><i class="l"></i><i class="r"></i>`; }
      el.classList.toggle('selected', Store.selTrans === tx.id);
      el.style.left = w.s * this.pps + 'px'; el.style.width = Math.max(4, (w.e - w.s) * this.pps) + 'px';
      if (el.parentElement !== row) row.appendChild(el);
    }
    for (const [id, el] of this.transEls) if (!seen.has(id)) { el.remove(); this.transEls.delete(id); }
  },
  renderGap() {
    this.tracksEl.querySelectorAll('.gap').forEach(x => x.remove());
    const g = this.gap, row = g && this.row(g.trackId); if (!row) return;
    const el = document.createElement('div'); el.className = 'gap'; el.style.left = g.s * this.pps + 'px'; el.style.width = (g.e - g.s) * this.pps + 'px'; row.appendChild(el);
  },
  setGap(g) { this.gap = g; this.renderGap(); },
  refresh() { this.readView(); this.syncClips(); this.renderTrans(); this.queueVisuals(); }, // light update while dragging
  markSelection() {
    for (const id in this.clipEls) this.clipEls[id].classList.toggle('selected', Store.selection.has(id));
    this.tracksEl.querySelectorAll('.trans').forEach(x => x.classList.toggle('selected', x.dataset.id === Store.selTrans));
  },

  queueVisuals() { if (!this._vq) this._vq = requestAnimationFrame(() => { this._vq = null; this.drawVisuals(); }); },
  // thumbnails, waveform and rubber band for the visible part of each clip; drawn again only when something in them changed
  drawVisuals() {
    this.readView(); this.syncClips(); this.renderTrans();
    const sl = this.sl, vw = this.vw, S = App.settings, hs = {}, B = 256; // drawn in steps of B pixels
    for (const tr of Store.project.tracks) hs[tr.id] = Math.max(1, this.trackH(tr) - 5);
    for (const c of Store.project.clips) {
      const el = this.clipEls[c.id]; if (!el) continue;
      const cv = el._p.cv, x0 = c.start * this.pps, w = clipDur(c) * this.pps;
      const a = Math.max(0, Math.floor((sl - x0) / B) * B), b = Math.min(w, Math.ceil((sl + vw - x0) / B) * B);
      if (b <= a || w < 16) { if (el._vis) { el._vis = null; cv.style.display = 'none'; } continue; }
      const H = hs[c.trackId] || 45, cw = Math.ceil(b - a), off = a;
      const m = Store.getMedia(c.mediaId), mc = m && MediaLib.cache[m.id], top = H > 28 ? 15 : 0, band = this.hasBand(c, H), path = this.bandPath(c);
      const th0 = mc && mc.thumbs[0], showTh = th0 && (c.kind === 'video' || c.kind === 'image') && S.thumbs !== false && H > 28, showPk = mc && mc.peaks && c.kind === 'audio' && S.waveforms !== false;
      const key = [off, cw, H, this.pps, c.in, c.out, c.speed, c.reverse, c.muted, c.gain, band && (hasKf(c, path) ? JSON.stringify(c.kf[path]) : getProp(c, path))].join();
      const v = el._vis;
      if (v && this.zooming) { const k = this.pps / v.pps; cv.style.left = v.off * k + 'px'; cv.style.width = v.cw * k + 'px'; continue; } // stretched while zooming, drawn sharp right after
      if (v && v.key === key && cv.style.width === cw + 'px' && v.th === (showTh && mc.thumbs) && v.pk === (showPk && mc.peaks)) continue;
      el._vis = { key, pps: this.pps, off, cw, th: showTh && mc.thumbs, pk: showPk && mc.peaks };
      cv.style.cssText = `display:block;left:${off}px;width:${cw}px;height:${H}px`;
      if (cv.width !== cw) cv.width = cw; if (cv.height !== H) cv.height = H;
      const ctx = el._ctx || (el._ctx = cv.getContext('2d', { willReadFrequently: true })); // many small canvases are cheaper without the GPU
      ctx.clearRect(0, 0, cw, H);
      const at = (px) => Player.srcTime(c, c.start + px / this.pps);
      if (showTh) {
        const hh = H - top, tw = Math.max(20, Math.round(hh * th0.width / th0.height));
        for (let px = Math.floor(off / tw) * tw; px < off + cw; px += tw) { const img = c.kind === 'image' ? th0 : MediaLib.thumbAt(m, at(px + tw / 2)); if (img) ctx.drawImage(img, px - off, top, tw, hh); }
      }
      if (showPk) {
        const hh = H - top - 2, pk = mc.peaks, g = c.muted ? 0.15 : Math.pow(10, (c.gain || 0) / 20);
        ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.fillRect(0, top, cw, H); ctx.fillStyle = 'rgba(226,255,243,.85)';
        for (let x = 0; x < cw; x++) {
          const p = at(off + x), q = at(off + x + 1), i0 = Math.max(0, Math.floor(Math.min(p, q) * 100)), i1 = Math.min(pk.length - 1, Math.ceil(Math.max(p, q) * 100));
          let mx = 0; const step = Math.max(1, Math.floor((i1 - i0) / 60)); for (let i = i0; i <= i1; i += step) if (pk[i] > mx) mx = pk[i];
          const y = Math.max(1, Math.min(1, mx * g) * hh); ctx.fillRect(x, H - 1 - y, 1, y);
        }
      }
      if (band) {
        const Y = (y) => this.bandY(c, y, H);
        ctx.strokeStyle = '#ffe27a'; ctx.lineWidth = 1; ctx.beginPath();
        if (hasKf(c, path)) { for (let x = 0; x <= cw; x += 2) { const y = Y(valAt(c, path, (off + x) / this.pps)); x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } }
        else { const y = Math.round(Y(getProp(c, path))) + 0.5; ctx.moveTo(0, y); ctx.lineTo(cw, y); }
        ctx.stroke();
        for (const k of c.kf[path] || []) { const x = k.t * this.pps - off, y = Y(k.v); ctx.fillStyle = '#fff'; ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4); ctx.fillRect(-3.5, -3.5, 7, 7); ctx.restore(); }
      }
    }
  },
  bandPath: (c) => c.kind === 'audio' ? 'volume' : 'transform.opacity',
  hasBand(c, H) { return H >= 40 && c.kind !== 'adjust' && App.settings.bands !== false && (c.kind === 'audio' || H >= 60 || this.tool === 'pen'); },
  bandY(c, v, H) { return 17 + (H - 21) * (1 - (c.kind === 'audio' ? volFrac(v) : clamp(v, 0, 1))); },
  bandV(c, y, H) { const f = clamp(1 - (y - 17) / (H - 21), 0, 1); return round3(c.kind === 'audio' ? fracVol(f) : f); },
  bandHit(c, e) { // { i } on a keyframe, {} on the line, null elsewhere
    const el = this.clipEls[c.id]; if (!el) return null;
    const r = el.getBoundingClientRect(), H = el.clientHeight; if (!this.hasBand(c, H)) return null;
    const x = e.clientX - r.left, y = e.clientY - r.top, path = this.bandPath(c), k = c.kf[path] || [];
    const i = k.findIndex(q => Math.abs(q.t * this.pps - x) < 6 && Math.abs(this.bandY(c, q.v, H) - y) < 7);
    if (i >= 0) return { path, i, H, top: r.top };
    return Math.abs(this.bandY(c, valAt(c, path, x / this.pps), H) - y) < 4 ? { path, H, top: r.top } : null;
  },

  drawRuler() {
    const cv = this.ruler, ctx = cv.getContext('2d'), W = this.vw, H = RULER_H, sl = this.sl;
    if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H;
    const cs = getComputedStyle(document.documentElement), col = (n) => cs.getPropertyValue(n), fps = Store.project.settings.fps;
    ctx.fillStyle = col('--bg-2'); ctx.fillRect(0, 0, W, H);
    const steps = [...[1, 2, 5, 10].map(f => f / fps), 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 3600];
    const major = steps.find(s => s * this.pps >= 100) || 3600, n = major < 1 ? Math.max(1, Math.round(major * fps)) : major === 15 ? 3 : major === 30 || major === 120 ? 6 : 10, minor = major / n;
    ctx.strokeStyle = col('--line-2'); ctx.fillStyle = col('--fg-2'); ctx.font = '10px "Segoe UI"'; ctx.beginPath();
    for (let i = Math.floor(sl / this.pps / minor); i * minor <= (sl + W) / this.pps; i++) {
      const x = Math.round(i * minor * this.pps - sl) + 0.5, M = i % n === 0;
      ctx.moveTo(x, H - 1); ctx.lineTo(x, M ? H - 13 : H - 6);
      if (M) ctx.fillText(fmtTC(i * minor, fps), x + 4, 12);
    }
    ctx.stroke();
    const P = Store.project, R = Store.range();
    if (R.set) {
      const a = R.s * this.pps - sl, b = R.e * this.pps - sl;
      ctx.fillStyle = 'rgba(120,170,255,.28)'; ctx.fillRect(a, 16, b - a, 14);
      ctx.fillStyle = '#9cc3ff'; if (P.inPt !== null) { ctx.fillRect(a, 16, 2, 14); ctx.fillRect(a, 16, 6, 2); ctx.fillRect(a, 28, 6, 2); } if (P.outPt !== null) { ctx.fillRect(b - 2, 16, 2, 14); ctx.fillRect(b - 6, 16, 6, 2); ctx.fillRect(b - 6, 28, 6, 2); }
    }
    this.ioBand.style.display = R.set ? 'block' : 'none';
    if (R.set) Object.assign(this.ioBand.style, { left: R.s * this.pps + 'px', width: Math.max(0, R.e - R.s) * this.pps + 'px' });
  },
  renderMarkers() {
    this.markersEl.innerHTML = '';
    for (const mk of Store.project.markers) {
      const d = document.createElement('div');
      d.className = 'marker'; d.style.left = mk.t * this.pps + 'px'; if (mk.color) d.style.setProperty('--mk', mk.color);
      if (mk.dur) d.innerHTML = `<i style="width:${mk.dur * this.pps}px"></i>`;
      d.title = (mk.name ? mk.name + '\n' : '') + (mk.note ? mk.note + '\n' : '') + fmtTC(mk.t);
      d.addEventListener('mousedown', (e) => { e.stopPropagation(); if (e.button) return; Player.seek(mk.t); this.drag = { type: 'marker', id: mk.id, x: e.clientX, t: mk.t, pts: this.snapPoints(new Set(), mk) }; });
      d.addEventListener('dblclick', () => App.editMarker(mk.id));
      d.addEventListener('contextmenu', (e) => { e.preventDefault(); App.showCtx(e.clientX, e.clientY, [{ label: L('Edytuj znacznik…', 'Edit Marker…'), fn: () => App.editMarker(mk.id) }, { label: L('Usuń znacznik', 'Clear Selected Marker'), fn: () => { Store.checkpoint(L('Usuń znacznik', 'Clear marker')); Store.project.markers = Store.project.markers.filter(x => x.id !== mk.id); Store.changed(); } }]); });
      this.markersEl.appendChild(d);
    }
  },
  updatePlayhead(follow = false, page = follow) {
    const x = Player.time * this.pps;
    this.playheadEl.style.transform = `translateX(${x}px)`; // moves without a new page layout
    if (!follow) this.playheadEl.style.height = Math.max(this.tracksEl.offsetHeight + RULER_H, this.scrollEl.clientHeight) + 'px';
    if (page) { // page scroll, like Premiere's default
      const sl = this.scrollEl.scrollLeft, w = this.scrollEl.clientWidth;
      if (x > sl + w - 4) this.scrollEl.scrollLeft = x - 10; else if (x < sl) this.scrollEl.scrollLeft = Math.max(0, x - w + 40);
    }
  },

  // ---------- tracks
  setActiveTrack(id) { Store.activeTrackId = id; this.markActiveTrack(); },
  markActiveTrack() { for (const el of [...this.headersEl.children, ...this.tracksEl.children]) el.classList.toggle('active-track', !!el.dataset.id && el.dataset.id === Store.activeTrackId); },
  async trackAction(tr, act, e) {
    if (act === 'rec') return Recorder.toggle(tr);
    if (act === 'patch') { const k = tr.type === 'video' ? 'v' : 'a'; Store.patch[k] = Store.patch[k] !== false && Edit.patched(tr.type) === tr ? false : tr.id; return this.render(); }
    if (act === 'target' || act === 'sync') { // view state, not an edit
      const k = act === 'sync' ? 'sync' : 'target', v = !(act === 'sync' ? tr.sync !== false : tr.target);
      for (const x of e && e.shiftKey ? Edit.ofType(tr.type) : [tr]) x[k] = v;
      if (act === 'target' && v) Store.activeTrackId = tr.id;
      return this.render();
    }
    if (act === 'del') {
      if (tr.locked) return toast(t('msg.trackLocked'), true);
      if (Edit.ofType(tr.type).length < 2) return toast(L('Musi zostać co najmniej jedna ścieżka', 'At least one track must remain'), true);
    }
    Store.checkpoint({ hide: L('Widoczność ścieżki', 'Track output'), mute: L('Wyciszenie ścieżki', 'Mute track'), solo: 'Solo', lock: L('Blokada ścieżki', 'Lock track'), del: L('Usuń ścieżkę', 'Delete track') }[act]);
    if (act === 'hide') tr.hidden = !tr.hidden;
    else if (act === 'mute') tr.muted = !tr.muted;
    else if (act === 'solo') tr.solo = !tr.solo;
    else if (act === 'lock') { tr.locked = !tr.locked; for (const c of Store.clipsOnTrack(tr.id)) Store.selection.delete(c.id); Store.emit('selection'); }
    else if (act === 'del') { Store.project.clips = Store.project.clips.filter(c => c.trackId !== tr.id); Store.project.tracks = Store.project.tracks.filter(x => x !== tr); Edit.nameTracks(); }
    Store.changed();
  },

  // ---------- snapping
  snapPoints(ex, skipMarker) {
    const p = [0, Player.time], P = Store.project;
    for (const c of P.clips) if (!ex.has(c.id)) p.push(c.start, clipEnd(c));
    for (const mk of P.markers) if (mk !== skipMarker) p.push(mk.t);
    if (P.inPt !== null) p.push(P.inPt); if (P.outPt !== null) p.push(P.outPt);
    return p;
  },
  // shift needed to put one of the candidate times on a snap point
  snapDelta(cands, pts, off) {
    if (!this.snap || off) return null;
    let best = null; const th = 9 / this.pps;
    for (const c of cands) for (const p of pts) { const d = p - c; if (Math.abs(d) <= th && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: p }; }
    return best;
  },
  showSnap(x) { this.snapLine.style.display = x === null || x === undefined ? 'none' : 'block'; if (x !== null && x !== undefined) { this.snapLine.style.left = x * this.pps + 'px'; this.snapLine.style.height = this.tracksEl.offsetHeight + RULER_H + 'px'; } },
  showTip(e, txt) { this.tip.style.display = txt ? 'block' : 'none'; if (txt) { this.tip.textContent = txt; this.tip.style.left = Math.min(e.clientX + 14, innerWidth - 160) + 'px'; this.tip.style.top = e.clientY + 18 + 'px'; } },

  // ---------- mouse
  startScrub(e) {
    if (e.button !== 0) return;
    this.drag = { type: 'scrub', pts: this.snapPoints(new Set()).filter(x => x !== Player.time) };
    Player.pause(); Player.seek(fq(this.xToTime(e)));
  },
  razorLine(e) {
    this.tracksEl.querySelectorAll('.razor-line').forEach(x => x.remove());
    if (!e || this.tool !== 'razor') return;
    const el = e.target.closest('.clip'); if (!el || Store.isLocked(Store.getClip(el.dataset.id))) return;
    const l = document.createElement('div'); l.className = 'razor-line'; l.style.left = e.clientX - el.getBoundingClientRect().left + 'px'; el.appendChild(l);
  },
  onHover(e) {
    if (this.drag) return;
    this.razorLine(e);
    const c = this.clipOf(e); this.hover = c;
    if (window.Panels) Panels.cursorInfo(this.xToTime(e));
    const edge = c ? this.edgeOf(e, c) : null, band = c && !edge && (this.tool === 'select' || this.tool === 'pen') ? this.bandHit(c, e) : null;
    const cur = c ? Cursors.clip(e, c, edge, band) : Cursors.base(e);
    this.tracksEl.style.cursor = cur; if (c && this.clipEls[c.id]) this.clipEls[c.id].style.cursor = cur;
  },
  edgeOf(e, c) { // which edge a trimming tool grabs
    if (e.target.classList.contains('clip-handle')) return e.target.classList.contains('l') ? 'l' : 'r';
    if (!['ripple', 'roll', 'rate'].includes(this.tool)) return null;
    const x = this.xToTime(e); return x - c.start < clipEnd(c) - x ? 'l' : 'r';
  },
  snapshotClips() { return new Map(Store.project.clips.map(c => [c.id, { start: c.start, in: c.in, out: c.out, speed: c.speed, trackId: c.trackId, kf: Object.keys(c.kf).length ? clone(c.kf) : null }])); },
  restoreClips(snap) { for (const c of Store.project.clips) { const o = snap.get(c.id); if (!o) continue; c.start = o.start; c.in = o.in; c.out = o.out; c.speed = o.speed; c.trackId = o.trackId; if (o.kf) c.kf = clone(o.kf); } },

  onDown(e) {
    if (e.button !== 0) return;
    App.hideCtx();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); // otherwise Ctrl+V would go to that field
    const row = e.target.closest('.track'), t0 = this.xToTime(e);
    if (row) this.setActiveTrack(row.dataset.id);
    this.setGap(null);
    const locked = row && Store.getTrack(row.dataset.id).locked;
    if (this.tool === 'hand') { this.drag = { type: 'hand', x: e.clientX, y: e.clientY, sl: this.scrollEl.scrollLeft, st: this.scrollEl.scrollTop }; e.preventDefault(); return; }
    if (this.tool === 'zoom') return this.zoomAt(e.altKey ? 1 / 1.6 : 1.6, e.clientX);

    const tEl = e.target.closest('.trans');
    if (tEl && !locked) {
      const tx = Store.getTrans(tEl.dataset.id); Store.clearSelection(); Store.selTrans = tx.id; Store.emit('selection');
      const w = transWindow(tx); this.drag = { type: 'trans', id: tx.id, x: e.clientX, dur: tx.dur, edge: e.target.tagName === 'I' ? e.target.className : null, both: !!(w.a && w.b) && (tx.align || 'center') === 'center' };
      return;
    }
    let c = locked ? null : this.clipOf(e);
    if (this.tool === 'trackFwd' || this.tool === 'trackBack') {
      const fwd = this.tool === 'trackFwd';
      const ids = Store.project.clips.filter(x => (!e.shiftKey || (row && x.trackId === row.dataset.id)) && (fwd ? clipEnd(x) > t0 : x.start < t0)).map(x => x.id);
      Store.select(ids, false, false);
      if (!c || !Store.selection.has(c.id)) return;
    }
    if (!c) {
      const add = e.shiftKey || e.ctrlKey; if (!add) Store.clearSelection();
      if (row && !locked && !add) { // empty space between clips can be selected and deleted
        const l = Store.clipsOnTrack(row.dataset.id), nx = l.find(x => x.start > t0), pv = l.filter(x => clipEnd(x) <= t0).pop();
        if (nx) this.setGap({ trackId: row.dataset.id, s: pv ? clipEnd(pv) : 0, e: nx.start });
      }
      const r = this.contentEl.getBoundingClientRect();
      this.drag = { type: 'marquee', x0: e.clientX - r.left, y0: e.clientY - r.top, base: new Set(add ? Store.selection : []) };
      return;
    }
    if (this.tool === 'razor') {
      let at = t0; if (!e.shiftKey) { const s = this.snapDelta([t0], [Player.time]); if (s) at += s.d; }
      at = fq(at);
      Store.checkpoint(L('Żyletka', 'Razor'));
      Edit.splitAt(e.shiftKey ? Store.project.clips.filter(x => !Store.isLocked(x)) : e.altKey || !Store.linkedSel ? [c] : Store.linked(c).filter(x => !Store.isLocked(x)), at);
      return Store.changed();
    }
    const edge = this.edgeOf(e, c), band = !edge && (this.tool === 'select' || this.tool === 'pen') ? this.bandHit(c, e) : null;
    if (this.tool === 'pen' || band) {
      if (!Store.selection.has(c.id)) Store.select([c.id]);
      const path = this.bandPath(c), H = this.clipEls[c.id].clientHeight, top = this.clipEls[c.id].getBoundingClientRect().top;
      if (this.tool === 'pen' && !this.hasBand(c, H)) return;
      let i = band && band.i;
      const lt = fq(t0) - c.start;
      if ((this.tool === 'pen' || e.ctrlKey) && i === undefined) { // new keyframe
        Store.checkpoint(L('Dodaj klatkę kluczową', 'Add keyframe'));
        const k = upsertKf(c, path, lt, valAt(c, path, lt)); i = c.kf[path].indexOf(k); Store.changed();
        this.drag = { type: 'band', id: c.id, path, i, H, top, x: e.clientX, y: e.clientY, started: true };
      } else if (band) this.drag = { type: 'band', id: c.id, path, i, H, top, x: e.clientX, y: e.clientY, v0: getProp(c, path) };
      if (this.drag) this.drag.orig = clone(c.kf[path] || []);
      return;
    }
    const wasSel = Store.selection.has(c.id), add = e.shiftKey || e.ctrlKey;
    if (!edge && add) { if (!wasSel) Store.select([c.id], true, !e.altKey); }
    else if (!wasSel || (edge && this.tool !== 'select')) Store.select([c.id], false, !e.altKey);
    let type = edge ? 'trim' : 'move', mode = 'trim';
    if (edge) mode = this.tool === 'ripple' || (this.tool === 'select' && e.ctrlKey) ? 'ripple' : this.tool === 'roll' ? 'roll' : this.tool === 'rate' ? 'rate' : 'trim';
    if (this.tool === 'slip' || this.tool === 'slide') type = this.tool;
    const main = c, links = e.altKey && edge ? [c] : (Store.linkedSel ? Store.linked(c) : [c]).filter(x => !Store.isLocked(x));
    const T = (x) => edge === 'l' ? x.start : clipEnd(x);
    const group = type === 'move' ? Store.selectedClips() : edge ? links.filter(x => Math.abs(T(x) - T(main)) < 0.01) : links;
    this.drag = { type, mode, edge, id: c.id, ids: group.map(x => x.id), x: e.clientX, y: e.clientY, alt: e.altKey && type === 'move', toggle: !edge && add && wasSel, pts: this.snapPoints(new Set(type === 'move' ? group.map(x => x.id) : links.map(x => x.id))) };
    e.preventDefault();
  },

  begin(d) { // first real movement of a drag
    if (d.started) return;
    d.started = true;
    if (d.type === 'trim') Player.pause();
    Store.checkpoint({ move: L('Przesuń', 'Move'), trim: { trim: L('Przytnij', 'Trim'), ripple: 'Ripple', roll: 'Roll', rate: L('Rozciągnij prędkość', 'Rate Stretch') }[d.mode], slip: 'Slip', slide: 'Slide', band: L('Linia wartości', 'Rubber band'), trans: L('Czas przejścia', 'Transition duration'), marker: L('Przesuń znacznik', 'Move marker') }[d.type]);
    if (d.alt) { // Alt-drag leaves the original in place
      const cp = Edit.copies(d.ids.map(id => Store.getClip(id)));
      d.id = cp[d.ids.indexOf(d.id)].id; d.ids = cp.map(x => x.id);
      Store.project.clips.push(...cp); this.render(); Store.select(d.ids, false, false);
      d.pts = this.snapPoints(new Set(d.ids));
    }
    d.snap = this.snapshotClips();
  },

  onMove(e) {
    const d = this.drag; if (!d) return;
    const r = this.scrollEl.getBoundingClientRect(), dt = (e.clientX - d.x) / this.pps;
    if (['scrub', 'move', 'trim', 'marquee'].includes(d.type)) { if (e.clientX > r.right - 12) this.scrollEl.scrollLeft += 14; else if (e.clientX < r.left + 4 && e.clientX > r.left - 60) this.scrollEl.scrollLeft -= 14; }
    switch (d.type) {
      case 'hand': this.scrollEl.scrollLeft = d.sl - (e.clientX - d.x); this.scrollEl.scrollTop = d.st - (e.clientY - d.y); return;
      case 'height': { const T = Store.getTrack(d.tr.id); T.h = clamp(d.h + (e.clientY - d.y), 24, 260); this.render(); return; }
      case 'scrub': { let x = this.xToTime(e); const s = this.snapDelta([x], d.pts, e.shiftKey); this.showSnap(s && s.at); Player.seek(s ? s.at : fq(x)); return; }
      case 'marker': {
        if (!d.started && Math.abs(e.clientX - d.x) < 3) return; this.begin(d);
        let x = Math.max(0, d.t + dt); const s = this.snapDelta([x], d.pts, e.shiftKey); x = s ? s.at : fq(x);
        const mk = Store.project.markers.find(q => q.id === d.id); if (mk) mk.t = x; this.renderMarkers(); Player.seek(x); return;
      }
      case 'marquee': {
        const R = this.contentEl.getBoundingClientRect(), x = e.clientX - R.left, y = e.clientY - R.top;
        if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 4) return;
        if (!d.moved) this.setGap(null); d.moved = true;
        const l = Math.min(x, d.x0), tp = Math.min(y, d.y0), w = Math.abs(x - d.x0), h = Math.abs(y - d.y0);
        Object.assign(this.selBox.style, { display: 'block', left: l + 'px', top: tp + 'px', width: w + 'px', height: h + 'px' });
        const ids = new Set(d.base), hitT = new Set();
        for (const tr of Store.project.tracks) { const q = this.row(tr.id).getBoundingClientRect(), y0 = q.top - R.top; if (!tr.locked && y0 < tp + h && y0 + q.height > tp) hitT.add(tr.id); }
        const hit = Store.project.clips.filter(c => hitT.has(c.trackId) && c.start * this.pps < l + w && clipEnd(c) * this.pps > l);
        for (const o of Store.linkedSel && !e.altKey ? Store.linkedAll(hit) : hit) if (!Store.isLocked(o)) ids.add(o.id);
        Store.selection = ids; this.markSelection(); return;
      }
    }
    if (!d.started && Math.abs(e.clientX - d.x) < 3 && Math.abs(e.clientY - d.y) < 3) return;
    this.begin(d);
    if (d.type === 'band') {
      const c = Store.getClip(d.id), v = this.bandV(c, e.clientY - d.top, d.H);
      if (d.i !== undefined) {
        const k = clone(d.orig), q = k[d.i], lo = d.i ? k[d.i - 1].t + frameDur() : 0, hi = k[d.i + 1] ? k[d.i + 1].t - frameDur() : clipDur(c);
        q.t = r5(clamp(fq(c.start + d.orig[d.i].t + (Math.abs(e.clientX - d.x) > 3 ? dt : 0)) - c.start, lo, hi)); if (Math.abs(e.clientY - d.y) > 2) q.v = v; c.kf[d.path] = k; this.showTip(e, this.bandText(c, q.v) + ' · ' + fmtTC(c.start + q.t));
      } else if (d.orig.length) { const f = v / Math.max(0.001, kfVal(d.orig, this.xToTime(e) - c.start)); c.kf[d.path] = d.orig.map(q => ({ ...q, v: clamp(round3(q.v * f), 0, c.kind === 'audio' ? 4 : 1) })); this.showTip(e, this.bandText(c, v)); }
      else { setRaw(c, d.path, v); this.showTip(e, this.bandText(c, v)); }
      return this.live();
    }
    if (d.type === 'trans') {
      const tx = Store.getTrans(d.id); if (!tx || !d.edge) return;
      tx.dur = Math.max(frameDur(), fq(d.dur + (d.edge === 'r' ? dt : -dt) * (d.both ? 2 : 1))); this.renderTrans(); this.showTip(e, fmtTC(tx.dur)); return Player.render();
    }
    this.restoreClips(d.snap);
    const c = Store.getClip(d.id), list = d.ids.map(id => Store.getClip(id)).filter(Boolean);
    const o = d.snap.get(d.id), off = e.shiftKey;
    if (d.type === 'move') {
      const cands = [], minS = Math.min(...list.map(x => x.start));
      for (const x of list) cands.push(x.start + dt, clipEnd(x) + dt);
      const s = this.snapDelta(cands, d.pts, off);
      let delta = s ? dt + s.d : fq(o.start + dt) - o.start;
      if (minS + delta < 0) delta = -minS;
      this.showSnap(s && Math.abs(minS + dt + s.d) >= 0 ? s.at : null);
      const over = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList && x.classList.contains('track')), tgt = over && Store.getTrack(over.dataset.id), from = Store.getTrack(o.trackId);
      if (tgt && tgt.type === from.type && !tgt.locked) {
        const T = Edit.ofType(from.type), mv = list.filter(x => Store.getTrack(x.trackId).type === from.type), idx = mv.map(x => T.indexOf(Store.getTrack(x.trackId)));
        const sh = clamp(T.indexOf(tgt) - T.indexOf(from), -Math.min(...idx), T.length - 1 - Math.max(...idx));
        if (!mv.some((x, i) => T[idx[i] + sh].locked)) mv.forEach((x, i) => { x.trackId = T[idx[i] + sh].id; });
      }
      for (const x of list) x.start = r5(x.start + delta);
      d.insert = e.ctrlKey; document.body.classList.toggle('ins-cursor', e.ctrlKey);
      this.showTip(e, this.sign(delta) + (e.ctrlKey ? ' · ' + L('wstaw', 'insert') : ''));
    } else if (d.type === 'slip') {
      const v = list.filter(x => !isStill(x)); if (!v.length) return;
      let mv = fq(-dt); for (const x of v) { const m = mediaRoom(x); mv = clamp(mv, -m.l, m.r); }
      for (const x of v) { const q = mv * x.speed * (x.reverse ? -1 : 1); x.in = r5(x.in + q); x.out = r5(x.out + q); }
      this.showTip(e, this.sign(-mv));
    } else if (d.type === 'slide') {
      const s = this.snapDelta([c.start + dt, clipEnd(c) + dt], d.pts, off); let mv = s ? dt + s.d : fq(dt);
      const nb = list.map(x => ({ x, ...neighbours(x) })).map(q => ({ ...q, prev: q.prev && Math.abs(clipEnd(q.prev) - q.x.start) < 0.01 ? q.prev : null, next: q.next && Math.abs(q.next.start - clipEnd(q.x)) < 0.01 ? q.next : null, lp: q.prev ? clipEnd(q.prev) : 0, ln: q.next ? q.next.start : Infinity }));
      const f = frameDur();
      for (const q of nb) { mv = Math.max(mv, q.prev ? -(clipDur(q.prev) - f) : q.lp - q.x.start); mv = Math.min(mv, q.prev ? mediaRoom(q.prev).r : Infinity, q.next ? clipDur(q.next) - f : q.ln - clipEnd(q.x)); if (q.next) mv = Math.max(mv, -mediaRoom(q.next).l); }
      for (const q of nb) { if (q.prev) trimClipEnd(q.prev, clipEnd(q.prev) + mv); if (q.next) trimClipStart(q.next, q.next.start + mv); q.x.start = r5(q.x.start + mv); }
      this.showSnap(s && s.at); this.showTip(e, this.sign(mv));
    } else { this.doTrim(d, e, c, list, dt, off); this.peekEdge(d, c, list); }
    this.live();
  },
  // the preview follows the edge being trimmed: the first or the last frame that stays
  peekEdge(d, c, list) {
    const v = c.kind === 'video' ? c : list.find(x => x.kind === 'video') || c;
    Player.peek = { id: v.id, t: d.edge === 'l' ? v.start : Math.max(v.start, clipEnd(v) - frameDur()), solo: v.kind === 'video' };
  },
  doTrim(d, e, c, list, dt, off) {
    const L0 = d.edge === 'l', at0 = L0 ? c.start : clipEnd(c), f = frameDur(), s = this.snapDelta([at0 + dt], d.pts, off);
    let mv = (s ? s.at : fq(at0 + dt)) - at0;
    this.showSnap(s && s.at);
    const lim = (lo, hi) => { mv = clamp(mv, lo, Math.max(lo, hi)); };
    if (d.mode === 'roll') {
      const pairs = list.map(x => { const n = neighbours(x); return L0 ? [n.prev, x] : [x, n.next]; }).filter(([a, b]) => a && b && Math.abs(clipEnd(a) - b.start) < 0.01);
      if (!pairs.length) return this.showTip(e, L('Brak sąsiedniego klipu', 'No adjacent clip'));
      for (const [a, b] of pairs) lim(Math.max(-(clipDur(a) - f), -mediaRoom(b).l), Math.min(mediaRoom(a).r, clipDur(b) - f));
      for (const [a, b] of pairs) { trimClipEnd(a, clipEnd(a) + mv); trimClipStart(b, b.start + mv); }
    } else if (d.mode === 'rate') {
      const v = list.filter(x => !isStill(x)); if (!v.length) { d.mode = 'trim'; return this.doTrim(d, e, c, list, dt, off); }
      for (const x of v) { const n = neighbours(x); lim(L0 ? (n.prev ? clipEnd(n.prev) : 0) - x.start : -(clipDur(x) - f), L0 ? clipDur(x) - f : (n.next ? n.next.start : Infinity) - clipEnd(x)); }
      for (const x of v) { const end = clipEnd(x), old = x.speed, nd = clipDur(x) + (L0 ? -mv : mv); x.speed = clamp(Math.round((x.out - x.in) / nd * 1e6) / 1e6, 0.05, 16); scaleKf(x, old / x.speed); if (L0) x.start = r5(end - clipDur(x)); }
      return this.showTip(e, Math.round(c.speed * 10000) / 100 + '%');
    } else {
      const rip = d.mode === 'ripple';
      for (const x of list) {
        const n = neighbours(x), rm = mediaRoom(x);
        if (L0) lim(Math.max(-rm.l, rip ? -Infinity : (n.prev ? clipEnd(n.prev) : 0) - x.start), clipDur(x) - f);
        else lim(-(clipDur(x) - f), Math.min(rm.r, rip || !n.next ? Infinity : n.next.start - clipEnd(x)));
      }
      const end = clipEnd(c), ids = new Set(list.map(x => x.id)), st = c.start;
      for (const x of list) { if (L0) { trimClipStart(x, x.start + mv); if (rip) x.start = r5(x.start - mv); } else trimClipEnd(x, clipEnd(x) + mv); }
      if (rip) this.shiftAfter(end, L0 ? -mv : mv, new Set(list.map(x => x.trackId)), ids, st);
    }
    this.showTip(e, this.sign(mv));
  },
  shiftAfter(from, d, force, skip) { for (const tr of Edit.rippleTracks(force)) for (const x of Store.project.clips) if (x.trackId === tr.id && !skip.has(x.id) && x.start >= from - EPS) x.start = r5(Math.max(0, x.start + d)); },
  sign(v) { return (v < -1e-6 ? '-' : '+') + fmtTC(Math.abs(v)); },
  bandText(c, v) { return c.kind === 'audio' ? (v <= 0.001 ? '-∞ dB' : (20 * Math.log10(v)).toFixed(1) + ' dB') : Math.round(v * 100) + '%'; },
  live() { this.refresh(); if (!Player.playing) Player.sync(false); Player.render(); App.updateTime(); },

  onUp(e) {
    const d = this.drag; if (!d) return;
    this.drag = null; Player.peek = null; this.showSnap(null); this.showTip(e, null); document.body.classList.remove('ins-cursor');
    if (d.type === 'marquee') { this.selBox.style.display = 'none'; if (d.moved) Store.emit('selection'); return; }
    if (d.type === 'scrub') return Player.sync(false); // now prepare the neighbouring clips
    if (d.type === 'hand') return;
    if (d.type === 'height') return Store.setDirty(true);
    if (!d.started) { if (d.toggle) Store.select([d.id], true); return; }
    if (d.type === 'marker') Store.project.markers.sort((a, b) => a.t - b.t);
    if (d.type === 'move') {
      const list = d.ids.map(id => Store.getClip(id));
      if (d.insert) { const s = Math.min(...list.map(x => x.start)), end = Math.max(...list.map(clipEnd)); Edit.openGap(s, end - s, new Set(list.map(x => x.trackId)), new Set(d.ids)); }
      Edit.overlaps(list);
    } else if (d.type === 'trim') Edit.overlaps(d.ids.map(id => Store.getClip(id)).filter(Boolean)); // a blocked ripple on another track must not leave clips overlapping
    Store.changed(); Store.emit('selection');
  },

  // ---------- drag and drop from the Project, Source and Effects panels and from Explorer
  bindDrop() {
    const el = this.scrollEl, clear = () => { this.ghost.style.display = 'none'; this.showSnap(null); el.querySelectorAll('.drop-target,.drop-fx').forEach(x => x.classList.remove('drop-target', 'drop-fx')); };
    el.addEventListener('dragover', (e) => {
      e.preventDefault(); clear();
      const it = Panels.dragItem, tr = e.target.closest('.track'), ce = e.target.closest('.clip');
      if (it && (it.fx || it.trans || it.preset)) { if (ce) ce.classList.add('drop-fx'); return; }
      if (tr) tr.classList.add('drop-target');
      const m = it && it.media, dur = m ? (it.out ?? (SYNTH[m.type] || m.type === 'image' ? App.settings.defaultImageDur : m.duration)) - (it.in ?? 0) : App.settings.defaultImageDur;
      this.drop = this.dropTime(e, dur);
      if (tr) { this.ghost.style.display = 'block'; Object.assign(this.ghost.style, { left: this.drop * this.pps + 'px', width: Math.max(3, dur * this.pps) + 'px', top: tr.offsetTop + this.tracksEl.offsetTop + 'px', height: tr.offsetHeight + 'px' }); this.ghost.textContent = e.ctrlKey ? '⇥ ' + L('Wstaw', 'Insert') : L('Nadpisz', 'Overwrite'); }
    });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) clear(); });
    el.addEventListener('drop', async (e) => {
      e.preventDefault(); e.stopPropagation(); clear();
      const it = Panels.dragItem; Panels.dragItem = null;
      const row = e.target.closest('.track'), tr = row ? Store.getTrack(row.dataset.id) : null, c = this.clipOf(e), x = this.xToTime(e);
      if (tr && tr.locked) return toast(t('msg.trackLocked'), true);
      if (it && (it.fx || it.preset)) { if (!c) return toast(L('Upuść efekt na klipie', 'Drop the effect on a clip')); return App.addEffect(it.fx, it.preset, Store.selection.has(c.id) ? Store.selectedClips() : [c]); }
      if (it && it.trans) {
        if (!c) return toast(L('Upuść przejście na krawędzi klipu', 'Drop the transition on a clip edge'));
        const q = Edit.cutAt(c, x - c.start < clipEnd(c) - x ? 'l' : 'r');
        Store.checkpoint(transName(it.trans)); const tx = Edit.addTransition(it.trans, q.a, q.b);
        if (!tx) { Store.history.pop(); return toast(L('To przejście nie pasuje do tej ścieżki', 'This transition does not fit this track'), true); }
        Store.changed(); Store.clearSelection(); Store.selTrans = tx.id; return Store.emit('selection');
      }
      if (it && it.text) return App.addText(it.text, fq(x), tr ? tr.id : null);
      if (it && it.seq) return toast(L('Zagnieżdżanie sekwencji nie jest jeszcze obsługiwane', 'Nested sequences are not supported yet'), true);
      let list = it && it.media ? [it.media] : [], time = this.drop ?? fq(x);
      if (!it && e.dataTransfer.files.length) list = await MediaLib.importFiles([...e.dataTransfer.files].map(f => window.api.pathForFile(f)).filter(Boolean));
      for (const m of list) { const cl = App.addToTimeline(m, { time, track: tr, insert: e.ctrlKey, in: it?.in, out: it?.out, only: it?.only }); if (cl.length) time = clipEnd(cl[0]); }
    });
  },
  dropTime(e, dur) { const x = this.xToTime(e), s = this.snapDelta([x, x + dur], this.snapPoints(new Set()), e.shiftKey); this.showSnap(s && s.at); return Math.max(0, s ? x + s.d : fq(x)); },

  onContext(e) {
    e.preventDefault();
    const row = e.target.closest('.track'), tEl = e.target.closest('.trans');
    if (row) this.setActiveTrack(row.dataset.id);
    if (row && Store.getTrack(row.dataset.id).locked) return toast(t('msg.trackLocked'), true);
    if (tEl) { Store.clearSelection(); Store.selTrans = tEl.dataset.id; Store.emit('selection'); return App.showCtx(e.clientX, e.clientY, [{ label: L('Ustaw czas przejścia…', 'Set Transition Duration…'), fn: () => App.showPanel('controls') }, ...Menus.ctx(['delete'])]); }
    const c = this.clipOf(e);
    if (c) {
      if (!Store.selection.has(c.id)) Store.select([c.id]);
      const vid = c.kind === 'video';
      App.showCtx(e.clientX, e.clientY, [...Menus.ctx(['cut', 'copy', 'paste', 'pasteAttr', 'removeAttr', 'delete', 'ripple', '-', 'enable', 'link', 'group', 'ungroup', '-', 'speed', ...(c.kind === 'audio' ? ['gain'] : []), ...(vid ? ['freeze', 'freezeInsert'] : []), ...(vid || c.kind === 'image' ? ['fitFrame', 'fillFrame'] : []), '-', 'defVideo', 'defAudio', '-', 'rename']), { label: L('Etykieta', 'Label'), sub: App.labelMenu() }, ...Menus.ctx(['reveal'])]);
    } else {
      this.onDown({ ...{ button: 0, target: e.target, clientX: e.clientX, clientY: e.clientY }, preventDefault() {} }); this.drag = null;
      App.showCtx(e.clientX, e.clientY, Menus.ctx([...(this.gap ? ['delete', '-'] : []), 'paste', 'pasteInsert', '-', 'addVideoTrack', 'addAudioTrack', 'zoomFit']));
    }
  }
};

// voice-over: microphone -> clip on the chosen audio track at the playhead
const Recorder = {
  trackId: null, rec: null,
  async toggle(tr) {
    if (this.rec) return this.rec.stop();
    if (tr.locked) return toast(t('msg.trackLocked'), true);
    let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false } }); } catch { return toast(L('Brak dostępu do mikrofonu', 'No access to the microphone'), true); }
    const data = [], start = fq(Player.time), rec = this.rec = new MediaRecorder(st, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 });
    this.trackId = tr.id;
    rec.ondataavailable = (e) => data.push(e.data);
    rec.onstop = async () => {
      this.rec = null; this.trackId = null; st.getTracks().forEach(x => x.stop()); Player.pause();
      const url = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob(data)); });
      const raw = await window.api.dataPath('voice', 'webm'), wav = raw.replace(/webm$/, 'wav');
      await window.api.writeDataUrl(raw, url);
      const res = await window.api.runFfmpeg({ id: uid('job'), args: ['-i', raw, wav], duration: 1 }); // recorded webm has no duration, WAV does
      const [m] = await MediaLib.importFiles([res.ok ? wav : raw]);
      if (m && Store.getTrack(tr.id)) App.addToTimeline(m, { time: start, track: Store.getTrack(tr.id) });
      Timeline.render();
    };
    rec.start(); Timeline.render(); toast(L('Nagrywanie… kliknij mikrofon, aby zakończyć', 'Recording… click the microphone to stop'));
    if (Store.duration() > start) Player.play();
  }
};

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
