// Timeline UI and editing operations
const TRACK_H = { video: 66, audio: 52 };
const RULER_H = 28;

// ---------- editing helpers (pure-ish)
function trimClipStart(c, newStart) {
  const d = (newStart - c.start) * c.speed;
  if (c.kind === 'image' || c.kind === 'text') { c.out = round3(c.out - d); c.start = round3(newStart); return; }
  if (c.reverse) c.out = round3(c.out - d); else c.in = round3(c.in + d);
  c.start = round3(newStart);
}
function trimClipEnd(c, newEnd) {
  const d = (clipEnd(c) - newEnd) * c.speed;
  if (c.reverse && c.kind !== 'image' && c.kind !== 'text') c.in = round3(c.in + d); else c.out = round3(c.out - d);
}
function splitClip(c, t) {
  if (t <= c.start + 0.02 || t >= clipEnd(c) - 0.02) return null;
  const right = JSON.parse(JSON.stringify(c));
  right.id = uid('c');
  trimClipEnd(c, t);
  trimClipStart(right, t);
  right.fadeIn = 0; right.audioFadeIn = 0;
  c.fadeOut = 0; c.audioFadeOut = 0;
  Store.project.clips.push(right);
  return right;
}
// overwrite semantics: moved clips cut whatever is under them on the same track
function resolveOverlaps(moved) {
  const movedIds = new Set(moved.map(c => c.id));
  for (const m of moved) {
    const ms = m.start, me = clipEnd(m);
    for (const o of [...Store.project.clips]) {
      if (movedIds.has(o.id) || o.trackId !== m.trackId) continue;
      const os = o.start, oe = clipEnd(o);
      if (oe <= ms + 0.001 || os >= me - 0.001) continue;
      if (os >= ms - 0.001 && oe <= me + 0.001) { Store.project.clips = Store.project.clips.filter(x => x !== o); Store.selection.delete(o.id); }
      else if (os < ms && oe > me) { const r = splitClip(o, me); trimClipEnd(o, ms); if (r) r.fadeIn = 0; }
      else if (os < ms) trimClipEnd(o, ms);
      else trimClipStart(o, me);
    }
  }
}
function minStartFor(c) {
  if (c.kind === 'image' || c.kind === 'text') return 0;
  const m = Store.getMedia(c.mediaId);
  const room = c.reverse ? (m.duration - c.out) : c.in;
  return Math.max(0, c.start - room / c.speed);
}
function maxEndFor(c) {
  if (c.kind === 'image' || c.kind === 'text') return Infinity;
  const m = Store.getMedia(c.mediaId);
  const room = c.reverse ? c.in : (m.duration - c.out);
  return clipEnd(c) + room / c.speed;
}

const Timeline = {
  pps: 60,
  tool: 'select',
  snap: true,
  scrollEl: null, contentEl: null, tracksEl: null, headersEl: null, ruler: null,
  drag: null,
  clipEls: {},

  init() {
    this.scrollEl = document.getElementById('tlScroll');
    this.contentEl = document.getElementById('tlContent');
    this.tracksEl = document.getElementById('tracks');
    this.headersEl = document.getElementById('trackHeaders');
    this.ruler = document.getElementById('ruler');
    this.playheadEl = document.getElementById('playhead');
    this.snapLine = document.getElementById('snapLine');
    this.markersEl = document.getElementById('markers');
    this.selBox = document.getElementById('selBox');

    this.scrollEl.addEventListener('scroll', () => {
      this.headersEl.style.transform = `translateY(${-this.scrollEl.scrollTop}px)`;
      this.drawRuler();
      this.queueVisuals();
    });
    this.scrollEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        const rect = this.scrollEl.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const tAt = (mx + this.scrollEl.scrollLeft) / this.pps;
        this.setZoom(this.pps * (e.deltaY < 0 ? 1.18 : 1 / 1.18));
        this.scrollEl.scrollLeft = tAt * this.pps - mx;
      } else if (!e.shiftKey && Math.abs(e.deltaX) < 1 && this.contentEl.scrollHeight <= this.scrollEl.clientHeight + 2) {
        e.preventDefault();
        this.scrollEl.scrollLeft += e.deltaY;
      }
    }, { passive: false });
    new ResizeObserver(() => { this.updateWidth(); this.drawRuler(); this.queueVisuals(); }).observe(this.scrollEl);

    this.ruler.addEventListener('mousedown', (e) => this.startScrub(e));
    document.querySelector('.ph-head').addEventListener('mousedown', (e) => { e.stopPropagation(); this.startScrub(e); });
    this.tracksEl.addEventListener('mousedown', (e) => this.onTracksDown(e));
    this.tracksEl.addEventListener('dblclick', (e) => {
      const ce = e.target.closest('.clip');
      if (ce) { Store.select([ce.dataset.id]); Player.seek(this.xToTime(e)); }
    });
    this.tracksEl.addEventListener('contextmenu', (e) => this.onContext(e));
    this.tracksEl.addEventListener('mousemove', (e) => this.onRazorHover(e));
    this.tracksEl.addEventListener('mouseleave', () => this.removeRazorLine());
    window.addEventListener('mousemove', (e) => this.onMove(e));
    window.addEventListener('mouseup', (e) => this.onUp(e));

    // media drag & drop
    this.tracksEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      const tr = e.target.closest('.track');
      this.tracksEl.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target'));
      if (tr) tr.classList.add('drop-target');
    });
    this.tracksEl.addEventListener('dragleave', (e) => { if (!this.tracksEl.contains(e.relatedTarget)) this.tracksEl.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target')); });
    this.tracksEl.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.tracksEl.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target'));
      const tr = e.target.closest('.track');
      const time = Math.max(0, this.xToTime(e));
      const mid = e.dataTransfer.getData('text/vc-media');
      const textPreset = e.dataTransfer.getData('text/vc-text');
      if (tr && Store.getTrack(tr.dataset.id).locked) return toast(t('msg.trackLocked'), true);
      if (textPreset) { App.addText(textPreset, time, tr ? tr.dataset.id : null); return; }
      let medias = [];
      if (mid) medias = [Store.getMedia(mid)];
      else if (e.dataTransfer.files.length) {
        const paths = [...e.dataTransfer.files].map(f => window.api.pathForFile(f)).filter(Boolean);
        medias = await MediaLib.importFiles(paths);
      }
      let tcur = time;
      for (const m of medias) { if (!m) continue; const c = this.addMediaClip(m, tcur, tr ? tr.dataset.id : null); if (c) tcur = clipEnd(c); }
    });

    this.setZoom(60);
  },

  // ---------- coordinates
  xToTime(e) {
    const rect = this.scrollEl.getBoundingClientRect();
    return (e.clientX - rect.left + this.scrollEl.scrollLeft) / this.pps;
  },
  setZoom(pps) {
    this.pps = clamp(pps, 2, 600);
    const s = document.getElementById('zoomSlider');
    s.value = (Math.log(this.pps / 2) / Math.log(300)) * 100;
    App.updateRange(s);
    this.render();
  },
  zoomFromSlider(v) { this.setZoom(2 * Math.pow(300, v / 100)); },
  zoomFit() {
    const d = Store.duration() || 30;
    this.setZoom((this.scrollEl.clientWidth - 40) / d);
    this.scrollEl.scrollLeft = 0;
  },

  updateWidth() {
    const d = Store.duration();
    const w = Math.max(this.scrollEl.clientWidth, (d + Math.max(30, d * 0.3)) * this.pps);
    this.contentEl.style.width = w + 'px';
    this.ruler.width = this.scrollEl.clientWidth;
    this.ruler.style.width = this.scrollEl.clientWidth + 'px';
    this.ruler.style.left = '0px';
    this.ruler.style.position = 'sticky';
  },

  // ---------- rendering
  render() {
    const P = Store.project;
    this.updateWidth();
    // headers
    this.headersEl.innerHTML = '';
    this.tracksEl.innerHTML = '';
    this.clipEls = {};
    let prevType = null;
    for (const tr of P.tracks) {
      if (prevType === 'video' && tr.type === 'audio') {
        const d1 = document.createElement('div'); d1.className = 'track-divider'; this.headersEl.appendChild(d1);
        const d2 = document.createElement('div'); d2.className = 'track-divider'; this.tracksEl.appendChild(d2);
      }
      prevType = tr.type;
      const h = TRACK_H[tr.type];
      const head = document.createElement('div');
      head.className = 'track-head';
      head.dataset.id = tr.id;
      head.addEventListener('mousedown', (e) => { if (!e.target.closest('.th-btn')) this.setActiveTrack(tr.id); });
      head.style.height = h + 'px';
      const color = tr.type === 'video' ? 'var(--video-clip)' : 'var(--audio-clip)';
      const canDelete = P.tracks.filter(x => x.type === tr.type).length > 1;
      head.innerHTML = `<div class="tname"><span class="tbar" style="background:${color}"></span>${icon(tr.type === 'video' ? 'video' : 'music')}<span>${tr.name}</span></div>
        ${tr.type === 'video' ? `<button class="th-btn ${tr.hidden ? 'on' : ''}" data-act="hide" title="${t('tl.hide')}">${icon(tr.hidden ? 'eyeOff' : 'eye')}</button>` : ''}
        <button class="th-btn ${tr.muted ? 'on' : ''}" data-act="mute" title="${t('tl.mute')}">${icon(tr.muted ? 'mute' : 'volume')}</button>
        <button class="th-btn ${tr.locked ? 'on-acc' : ''}" data-act="lock" title="${t('tl.lock')}">${icon(tr.locked ? 'lock' : 'unlock')}</button>
        ${canDelete ? `<button class="th-btn" data-act="del" title="${t('tl.deleteTrack')}">${icon('x')}</button>` : ''}`;
      head.querySelectorAll('.th-btn').forEach(b => b.addEventListener('click', () => this.trackAction(tr, b.dataset.act)));
      this.headersEl.appendChild(head);

      const row = document.createElement('div');
      row.className = 'track' + (tr.hidden ? ' hidden-track' : '') + (tr.muted ? ' muted-track' : '') + (tr.locked ? ' locked-track' : '');
      row.style.height = h + 'px';
      row.dataset.id = tr.id;
      row.dataset.type = tr.type;
      this.tracksEl.appendChild(row);
    }
    for (const c of P.clips) this.renderClip(c);
    if (!P.clips.length) {
      const e = document.createElement('div'); e.className = 'tl-empty'; e.textContent = t('tl.empty');
      const firstV = this.tracksEl.querySelector('.track[data-type="video"]:last-of-type') || this.tracksEl.querySelector('.track');
      const v1 = [...this.tracksEl.querySelectorAll('.track[data-type="video"]')].pop();
      (v1 || firstV)?.appendChild(e);
    }
    this.tracksEl.classList.toggle('razor-mode', this.tool === 'razor');
    this.markActiveTrack();
    this.renderMarkers();
    this.drawRuler();
    this.updatePlayhead();
    this.queueVisuals();
  },

  renderClip(c) {
    const row = this.tracksEl.querySelector(`.track[data-id="${c.trackId}"]`);
    if (!row) return;
    const el = document.createElement('div');
    el.className = `clip ${c.kind}` + (Store.selection.has(c.id) ? ' selected' : '');
    el.dataset.id = c.id;
    this.positionClip(el, c);
    const m = Store.getMedia(c.mediaId);
    const badges = [];
    if (c.speed !== 1) badges.push(`<span class="clip-badge">${round3(c.speed)}x</span>`);
    if (c.reverse) badges.push(`<span class="clip-badge">⟲</span>`);
    if (c.muted || (c.kind === 'video' && c.audioDetached)) badges.push(`<span class="clip-badge">🔇</span>`);
    const ic = { video: 'video', audio: 'music', image: 'image', text: 'text' }[c.kind];
    const label = c.kind === 'text' ? (c.text.content || '').split('\n')[0] : c.name;
    el.innerHTML = `<canvas class="clip-wave"></canvas><div class="clip-label">${icon(ic)}<span>${escapeHtml(label)}</span>${badges.join('')}</div>
      <div class="clip-fade in"></div><div class="clip-fade out"></div>
      <div class="clip-handle l"></div><div class="clip-handle r"></div>`;
    this.updateFades(el, c);
    row.appendChild(el);
    this.clipEls[c.id] = el;
  },
  positionClip(el, c) {
    el.style.left = (c.start * this.pps) + 'px';
    el.style.width = Math.max(2, clipDur(c) * this.pps) + 'px';
  },
  updateFades(el, c) {
    const fi = el.querySelector('.clip-fade.in'), fo = el.querySelector('.clip-fade.out');
    const fin = c.kind === 'audio' ? c.audioFadeIn : c.fadeIn, fout = c.kind === 'audio' ? c.audioFadeOut : c.fadeOut;
    fi.style.width = (fin * this.pps) + 'px';
    fo.style.width = (fout * this.pps) + 'px';
  },

  queueVisuals() {
    if (this._vq) return;
    this._vq = requestAnimationFrame(() => { this._vq = null; this.drawVisuals(); });
  },
  // draw thumbnails + waveforms only for the visible part of each clip
  drawVisuals() {
    const sl = this.scrollEl.scrollLeft, vw = this.scrollEl.clientWidth;
    for (const c of Store.project.clips) {
      const el = this.clipEls[c.id];
      if (!el) continue;
      const cv = el.querySelector('canvas.clip-wave');
      const x0 = c.start * this.pps, w = clipDur(c) * this.pps;
      const vis0 = Math.max(x0, sl - 50), vis1 = Math.min(x0 + w, sl + vw + 50);
      if (vis1 <= vis0) { cv.style.display = 'none'; continue; }
      cv.style.display = 'block';
      const H = el.clientHeight || 50;
      const cw = Math.ceil(vis1 - vis0);
      cv.style.left = (vis0 - x0) + 'px';
      cv.style.width = cw + 'px';
      cv.style.height = H + 'px';
      cv.style.top = '0';
      cv.width = cw; cv.height = H;
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cw, H);
      const m = Store.getMedia(c.mediaId);
      if (c.kind === 'text') continue;
      if (!m) continue;
      const mc = MediaLib.cache[m.id];
      if (!mc) continue;
      const tAtX = (px) => { // px relative to clip start (in pixels)
        const lt = px / this.pps;
        return Player.srcTime(c, c.start + lt);
      };
      // thumbnails
      if ((c.kind === 'video' || c.kind === 'image') && mc.thumbs.length && App.settings.thumbs !== false) {
        const th = mc.thumbs[0];
        const tw = Math.max(20, Math.round(H * th.width / th.height));
        const startPx = vis0 - x0;
        const first = Math.floor(startPx / tw) * tw;
        ctx.globalAlpha = 0.6;
        for (let px = first; px < startPx + cw; px += tw) {
          const img = c.kind === 'image' ? th : MediaLib.thumbAt(m, tAtX(px + tw / 2));
          if (img) ctx.drawImage(img, px - startPx, 0, tw, H);
        }
        ctx.globalAlpha = 1;
      }
      // waveform
      const showWave = mc.peaks && (c.kind === 'audio' || (c.kind === 'video' && m.hasAudio && !c.audioDetached));
      if (showWave) {
        const wh = c.kind === 'audio' ? H - 16 : H * 0.36;
        const base = H - 2;
        const startPx = vis0 - x0;
        ctx.fillStyle = c.kind === 'audio' ? 'rgba(210,255,235,.75)' : 'rgba(170,255,215,.7)';
        if (c.kind === 'video') { ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, H - wh - 2, cw, wh + 2); ctx.fillStyle = 'rgba(140,255,200,.85)'; }
        const pk = mc.peaks;
        const vol = c.muted ? 0.15 : Math.min(2, c.volume);
        for (let x = 0; x < cw; x++) {
          const ta = tAtX(startPx + x), tb = tAtX(startPx + x + 1);
          let i0 = Math.floor(Math.min(ta, tb) * 100), i1 = Math.ceil(Math.max(ta, tb) * 100);
          let mx = 0;
          for (let i = Math.max(0, i0); i <= Math.min(pk.length - 1, i1); i++) if (pk[i] > mx) mx = pk[i];
          const hh = Math.min(wh, Math.max(1, mx * vol * wh));
          if (c.kind === 'audio') ctx.fillRect(x, 14 + (wh - hh) / 2, 1, hh);
          else ctx.fillRect(x, base - hh, 1, hh);
        }
      }
    }
  },

  drawRuler() {
    const cv = this.ruler, ctx = cv.getContext('2d');
    const W = cv.width = this.scrollEl.clientWidth, H = cv.height = RULER_H;
    const sl = this.scrollEl.scrollLeft;
    const cs = getComputedStyle(document.documentElement);
    ctx.fillStyle = cs.getPropertyValue('--bg-2'); ctx.fillRect(0, 0, W, H);
    const steps = [0.04, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200];
    let major = steps.find(s => s * this.pps >= 80) || 1200;
    const minor = major / (major >= 1 && [1, 10, 60, 600].includes(major) ? 10 : 5);
    ctx.strokeStyle = cs.getPropertyValue('--line-2'); ctx.fillStyle = cs.getPropertyValue('--fg-3');
    ctx.font = '10px Segoe UI'; ctx.lineWidth = 1;
    const t0 = sl / this.pps, t1 = (sl + W) / this.pps;
    ctx.beginPath();
    const ratio = Math.round(major / minor);
    for (let i = Math.floor(t0 / minor); i * minor <= t1; i++) {
      const tt = Math.round(i * minor * 1000) / 1000;
      const x = Math.round(tt * this.pps - sl) + 0.5;
      const isMajor = i % ratio === 0;
      ctx.moveTo(x, H); ctx.lineTo(x, isMajor ? 10 : H - 6);
      if (isMajor) {
        let label;
        if (major < 1) { label = fmtTime(tt, 30, true) + '.' + String(Math.round((tt % 1) * 100)).padStart(2, '0'); }
        else label = fmtTime(tt, 30, true);
        ctx.fillText(label, x + 4, 11);
      }
    }
    ctx.stroke();
    ctx.strokeStyle = cs.getPropertyValue('--line'); ctx.beginPath(); ctx.moveTo(0, H - 0.5); ctx.lineTo(W, H - 0.5); ctx.stroke();
  },

  renderMarkers() {
    this.markersEl.innerHTML = '';
    this.contentEl.querySelectorAll('.marker-line').forEach(x => x.remove());
    const h = this.tracksEl.scrollHeight;
    Store.project.markers.forEach((mk, i) => {
      const d = document.createElement('div');
      d.className = 'marker';
      d.style.left = (mk.t * this.pps) + 'px';
      d.title = fmtTime(mk.t) + ' — ' + t('ctx.markerHint');
      d.addEventListener('mousedown', (e) => e.stopPropagation());
      d.addEventListener('click', () => Player.seek(mk.t));
      d.addEventListener('contextmenu', (e) => { e.preventDefault(); Store.checkpoint(); Store.project.markers.splice(i, 1); Store.changed(); });
      this.markersEl.appendChild(d);
      const l = document.createElement('div');
      l.className = 'marker-line';
      l.style.left = (mk.t * this.pps) + 'px';
      l.style.height = h + 'px';
      this.contentEl.appendChild(l);
    });
  },

  updatePlayhead(follow = false) {
    const x = Player.time * this.pps;
    this.playheadEl.style.left = x + 'px';
    this.playheadEl.style.height = Math.max(this.contentEl.scrollHeight, this.scrollEl.clientHeight) + 'px';
    if (follow) {
      const sl = this.scrollEl.scrollLeft, w = this.scrollEl.clientWidth;
      if (x > sl + w - 40) this.scrollEl.scrollLeft = x - 60;
      else if (x < sl) this.scrollEl.scrollLeft = Math.max(0, x - 60);
    }
  },

  // ---------- tracks
  setActiveTrack(id) { Store.activeTrackId = id; this.markActiveTrack(); },
  markActiveTrack() {
    for (const el of [...this.headersEl.children, ...this.tracksEl.children]) el.classList.toggle('active-track', !!el.dataset.id && el.dataset.id === Store.activeTrackId);
  },
  trackAction(tr, act) {
    if (act === 'del' && tr.locked) return toast(t('msg.trackLocked'), true);
    Store.checkpoint();
    if (act === 'hide') tr.hidden = !tr.hidden;
    else if (act === 'mute') tr.muted = !tr.muted;
    else if (act === 'lock') {
      tr.locked = !tr.locked;
      for (const c of Store.clipsOnTrack(tr.id)) Store.selection.delete(c.id);
      Store.emit('selection');
    }
    else if (act === 'del') {
      Store.project.clips = Store.project.clips.filter(c => c.trackId !== tr.id);
      Store.project.tracks = Store.project.tracks.filter(x => x !== tr);
      this.renameTracks();
    }
    Store.changed();
  },
  addTrack(type) {
    Store.checkpoint();
    const tr = { id: uid('t'), type, name: '', muted: false, hidden: false, locked: false };
    if (type === 'video') Store.project.tracks.unshift(tr);
    else Store.project.tracks.push(tr);
    this.renameTracks();
    Store.changed();
  },
  renameTracks() {
    const v = Store.project.tracks.filter(t => t.type === 'video');
    v.forEach((tr, i) => tr.name = 'V' + (v.length - i));
    Store.project.tracks.filter(t => t.type === 'audio').forEach((tr, i) => tr.name = 'A' + (i + 1));
  },
  defaultTrack(type) {
    const list = Store.project.tracks.filter(t => t.type === type && !t.locked);
    if (type === 'video') return list[list.length - 1]; // V1
    return list[0];
  },

  addMediaClip(m, time, trackId) {
    let tr = trackId ? Store.getTrack(trackId) : null;
    if (tr && tr.locked) { toast(t('msg.trackLocked'), true); return null; }
    let kind = m.type === 'audio' ? 'audio' : m.type === 'image' ? 'image' : 'video';
    if (tr && tr.type === 'audio' && kind !== 'audio') { if (kind === 'video' && m.hasAudio) kind = 'audio'; else tr = null; }
    if (tr && tr.type === 'video' && kind === 'audio') tr = null;
    if (!tr) tr = this.defaultTrack(kind === 'audio' ? 'audio' : 'video');
    if (!tr) { toast(t('msg.trackLocked'), true); return null; }
    if (time === undefined || time === null) {
      time = this.trackEnd(tr.id);
    }
    // auto-match project to first video
    if (!Store.project.clips.length && m.type === 'video' && m.width && m.height) App.matchProjectTo(m);
    Store.checkpoint();
    const c = makeClip(kind, tr.id, time, m);
    if (kind === 'audio' && m.type === 'video') c.name = m.name;
    Store.project.clips.push(c);
    resolveOverlaps([c]);
    Store.select([c.id]);
    Store.changed();
    return c;
  },
  trackEnd(trackId) { return Store.clipsOnTrack(trackId).reduce((a, c) => Math.max(a, clipEnd(c)), 0); },

  // ---------- snapping
  snapPoints(excludeIds) {
    const pts = [0, Player.time];
    for (const c of Store.project.clips) { if (excludeIds.has(c.id)) continue; pts.push(c.start, clipEnd(c)); }
    for (const mk of Store.project.markers) pts.push(mk.t);
    return pts;
  },
  snapTime(t, pts) {
    if (!this.snap || this.noSnap) return { t, snapped: false };
    const th = 8 / this.pps;
    let best = null, bd = th;
    for (const p of pts) { const d = Math.abs(p - t); if (d < bd) { bd = d; best = p; } }
    return best !== null ? { t: best, snapped: true } : { t, snapped: false };
  },
  showSnap(t) { if (t === null) { this.snapLine.style.display = 'none'; return; } this.snapLine.style.display = 'block'; this.snapLine.style.left = (t * this.pps) + 'px'; this.snapLine.style.height = this.contentEl.scrollHeight + 'px'; },

  // ---------- mouse interaction
  startScrub(e) {
    if (e.button !== 0) return;
    const pts = this.snapPoints(new Set()).slice(2).concat([0]);
    this.drag = { type: 'scrub', pts };
    Player.seek(this.xToTime(e));
  },
  onRazorHover(e) {
    if (this.tool !== 'razor') return;
    const ce = e.target.closest('.clip');
    this.removeRazorLine();
    if (!ce || Store.isLocked(Store.getClip(ce.dataset.id))) return;
    const line = document.createElement('div');
    line.className = 'razor-line';
    const rect = ce.getBoundingClientRect();
    line.style.left = (e.clientX - rect.left) + 'px';
    ce.appendChild(line);
  },
  removeRazorLine() { this.tracksEl.querySelectorAll('.razor-line').forEach(x => x.remove()); },

  onTracksDown(e) {
    if (e.button !== 0) return;
    App.hideCtx();
    // leave any focused inspector field, otherwise Ctrl+V would go there
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const row = e.target.closest('.track');
    if (row) this.setActiveTrack(row.dataset.id);
    let ce = e.target.closest('.clip');
    if (ce && Store.isLocked(Store.getClip(ce.dataset.id))) ce = null; // locked: behaves like empty area
    const t0 = this.xToTime(e);
    if (!ce) {
      // empty area: seek + start marquee
      if (!e.ctrlKey) Store.clearSelection();
      Player.seek(t0);
      const rect = this.contentEl.getBoundingClientRect();
      this.drag = { type: 'marquee', x0: e.clientX - rect.left, y0: e.clientY - rect.top, moved: false, additive: e.ctrlKey, base: new Set(Store.selection) };
      return;
    }
    const clip = Store.getClip(ce.dataset.id);
    if (this.tool === 'razor') {
      let tt = t0;
      this.noSnap = e.shiftKey; tt = this.snapTime(t0, [Player.time]).t;
      Store.checkpoint();
      splitClip(clip, tt);
      Store.changed();
      return;
    }
    const additive = e.ctrlKey;
    if (additive) { Store.select([clip.id], true); }
    else if (!Store.selection.has(clip.id)) Store.select([clip.id]);
    const handle = e.target.classList.contains('clip-handle') ? (e.target.classList.contains('l') ? 'l' : 'r') : null;
    const sel = Store.selectedClips();
    this.drag = {
      type: handle ? 'trim-' + handle : 'move',
      clip, startX: e.clientX, startY: e.clientY, t0,
      orig: sel.map(c => ({ c, start: c.start, in: c.in, out: c.out, trackId: c.trackId })),
      origClip: { start: clip.start, in: clip.in, out: clip.out },
      checkpointed: false, moved: false,
      pts: this.snapPoints(new Set(sel.map(c => c.id)))
    };
    e.preventDefault();
  },

  onMove(e) {
    const d = this.drag;
    if (!d) return;
    if (d.type === 'scrub') { this.noSnap = e.shiftKey; const s = this.snapTime(this.xToTime(e), d.pts); this.showSnap(s.snapped ? s.t : null); Player.seek(s.t); return; }
    if (d.type === 'marquee') {
      const rect = this.contentEl.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      if (!d.moved && Math.hypot(x - d.x0, y - d.y0) < 4) return;
      d.moved = true;
      const l = Math.min(x, d.x0), tp = Math.min(y, d.y0), w = Math.abs(x - d.x0), h = Math.abs(y - d.y0);
      Object.assign(this.selBox.style, { display: 'block', left: l + 'px', top: tp + 'px', width: w + 'px', height: h + 'px' });
      const ids = [...d.base];
      for (const c of Store.project.clips) {
        const el = this.clipEls[c.id]; if (!el || Store.isLocked(c)) continue;
        const r = el.getBoundingClientRect();
        const cl = r.left - rect.left, ct = r.top - rect.top;
        if (cl < l + w && cl + r.width > l && ct < tp + h && ct + r.height > tp) ids.push(c.id);
      }
      Store.selection = new Set(ids);
      for (const id in this.clipEls) this.clipEls[id].classList.toggle('selected', Store.selection.has(id));
      return;
    }
    this.noSnap = e.shiftKey;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < 3 && Math.abs(e.clientY - d.startY) < 3) return;
    if (!d.checkpointed) { Store.checkpoint(); d.checkpointed = true; }
    d.moved = true;
    const dt = dx / this.pps;
    const c = d.clip;
    if (d.type === 'move') {
      // primary snapping
      let ns = d.origClip.start + dt;
      const dur = clipDur(c);
      const s1 = this.snapTime(ns, d.pts), s2 = this.snapTime(ns + dur, d.pts);
      let snapAt = null;
      if (s1.snapped && (!s2.snapped || Math.abs(s1.t - ns) <= Math.abs(s2.t - ns - dur))) { ns = s1.t; snapAt = s1.t; }
      else if (s2.snapped) { ns = s2.t - dur; snapAt = s2.t; }
      let delta = ns - d.origClip.start;
      const minStart = Math.min(...d.orig.map(o => o.start));
      if (minStart + delta < 0) delta = -minStart;
      this.showSnap(snapAt);
      // vertical: track under cursor
      const rowEl = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.classList && x.classList.contains('track'));
      let trackShift = 0;
      if (rowEl) {
        const origTrack = Store.getTrack(d.orig.find(o => o.c === c).trackId);
        const target = Store.getTrack(rowEl.dataset.id);
        if (target && target.type === origTrack.type && !target.locked) {
          const same = Store.project.tracks.filter(x => x.type === origTrack.type);
          trackShift = same.indexOf(target) - same.indexOf(origTrack);
        }
      }
      for (const o of d.orig) {
        o.c.start = round3(o.start + delta);
        const tr = Store.getTrack(o.trackId);
        const same = Store.project.tracks.filter(x => x.type === tr.type);
        const ni = same.indexOf(tr) + trackShift;
        const nt = same[clamp(ni, 0, same.length - 1)];
        if (nt && !nt.locked && nt.id !== o.c.trackId) {
          o.c.trackId = nt.id;
          const row = this.tracksEl.querySelector(`.track[data-id="${nt.id}"]`);
          if (row && this.clipEls[o.c.id]) row.appendChild(this.clipEls[o.c.id]);
        }
        const el = this.clipEls[o.c.id];
        if (el) { this.positionClip(el, o.c); el.classList.add('dragging'); }
      }
    } else if (d.type === 'trim-l') {
      Object.assign(c, d.origClip);
      const end = clipEnd(c);
      let ns = this.snapTime(d.origClip.start + dt, d.pts);
      this.showSnap(ns.snapped ? ns.t : null);
      let v = clamp(ns.t, minStartFor(c), end - 0.05);
      trimClipStart(c, v);
      this.positionClip(this.clipEls[c.id], c);
      this.updateFades(this.clipEls[c.id], c);
    } else if (d.type === 'trim-r') {
      Object.assign(c, d.origClip);
      let ne = this.snapTime(clipEnd(c) + dt, d.pts);
      this.showSnap(ne.snapped ? ne.t : null);
      let v = clamp(ne.t, c.start + 0.05, maxEndFor(c));
      trimClipEnd(c, v);
      this.positionClip(this.clipEls[c.id], c);
      this.updateFades(this.clipEls[c.id], c);
    }
    this.queueVisuals();
    Player.render();
    if (!Player.playing) Player.sync(false);
  },

  onUp(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.showSnap(null);
    if (d.type === 'marquee') {
      this.selBox.style.display = 'none';
      Store.emit('selection');
      return;
    }
    if (d.type === 'scrub') return;
    if (d.moved) {
      if (d.type === 'move') resolveOverlaps(d.orig.map(o => o.c));
      Store.changed();
      Store.emit('selection');
    }
  },

  onContext(e) {
    e.preventDefault();
    const ce = e.target.closest('.clip');
    const tt = this.xToTime(e);
    const row = e.target.closest('.track');
    if (row) this.setActiveTrack(row.dataset.id);
    if (row && Store.getTrack(row.dataset.id).locked) return toast(t('msg.trackLocked'), true);
    if (ce) {
      if (!Store.selection.has(ce.dataset.id)) Store.select([ce.dataset.id]);
      const c = Store.getClip(ce.dataset.id);
      const m = Store.getMedia(c.mediaId);
      const items = [
        { label: t('tl.split'), k: 'S', fn: () => { Player.seek(tt); App.cmd('split'); } },
        { label: t('tl.duplicate'), k: 'Ctrl+D', fn: () => App.cmd('duplicate') },
        { label: t('ctx.copy'), k: 'Ctrl+C', fn: () => App.cmd('copy') },
        '-',
        { label: t('ins.reverse'), fn: () => App.updateClips(cl => { if (cl.kind === 'video' || cl.kind === 'audio') cl.reverse = !cl.reverse; }) },
        { label: '2x ' + t('ins.speed'), fn: () => App.setSpeed(2) },
        { label: '0.5x ' + t('ins.speed'), fn: () => App.setSpeed(0.5) },
        { label: t('ins.mute'), fn: () => App.updateClips(cl => { cl.muted = !cl.muted; }) },
      ];
      if (c.kind === 'video' && m && m.hasAudio && !c.audioDetached) items.push({ label: t('tl.detach'), fn: () => App.cmd('detach') });
      if (c.kind === 'video') items.push({ label: t('tl.freeze'), fn: () => { Player.seek(clamp(tt, c.start, clipEnd(c) - 0.01)); App.cmd('freeze'); } });
      items.push('-', { label: t('tl.delete'), k: 'Del', fn: () => App.cmd('delete') }, { label: t('tl.ripple'), k: 'Shift+Del', fn: () => App.cmd('ripple') });
      App.showCtx(e.clientX, e.clientY, items);
    } else if (Store.clipboard) {
      App.showCtx(e.clientX, e.clientY, [{ label: t('ctx.paste'), k: 'Ctrl+V', fn: () => { Player.seek(tt); App.cmd('paste'); } }]);
    }
  }
};

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
