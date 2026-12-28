// Project state, sequences, undo history and clip helpers
const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const r5 = (v) => Math.round(v * 1e5) / 1e5;
const clone = (o) => JSON.parse(JSON.stringify(o));
const EPS = 0.002;

function fmtTime(t, fps = 30, short = false) {
  t = Math.max(0, t || 0);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const cs = Math.floor((t % 1) * 100);
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  if (short) return (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}
// HH:MM:SS:FF timecode, non-drop
function fmtTC(t, fps) {
  fps = fps || Store.project.settings.fps;
  const base = Math.round(fps);
  let f = Math.round(Math.max(0, t || 0) * fps);
  const ff = f % base; f = Math.floor(f / base);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(f / 3600))}:${pad(Math.floor(f / 60) % 60)}:${pad(f % 60)}:${pad(ff)}`;
}
// accepts 00:00:05:12, 5:12, "512" (= 5 s 12 f), +10 / -10 (relative frames)
function parseTC(s, fps, cur = 0) {
  s = String(s).trim();
  const base = Math.round(fps);
  const rel = /^[+-]/.exec(s);
  if (rel) { const n = parseInt(s, 10); return isNaN(n) ? null : Math.max(0, cur + n / fps); }
  let parts = s.split(/[:;.]/);
  if (parts.length === 1) { if (!/^\d+$/.test(s)) return null; const p = s.padStart(8, '0'); parts = [p.slice(0, -6), p.slice(-6, -4), p.slice(-4, -2), p.slice(-2)]; }
  if (parts.some(x => !/^\d*$/.test(x))) return null;
  while (parts.length < 4) parts.unshift('0');
  const [h, m, sec, f] = parts.map(x => parseInt(x || '0', 10));
  return (((h * 60 + m) * 60 + sec) * base + f) / fps;
}
const fq = (t) => { const f = Store.project.settings.fps; return r5(Math.round(t * f) / f); }; // snap to a whole frame
const frameDur = () => 1 / Store.project.settings.fps;

const DEFAULT_TRANSFORM = () => ({ scale: 1, x: 0, y: 0, rotation: 0, opacity: 1, flipH: false, flipV: false });
const DEFAULT_TEXT = () => ({ content: t('text.default'), font: 'Segoe UI', size: 90, color: '#ffffff', bg: '#000000', bgOn: false, bgOpacity: 0.6, outline: 0, outlineColor: '#000000', bold: true, italic: false, shadow: true, align: 'center' });
const DEFAULT_SHAPE = () => ({ type: 'rect', w: 600, h: 300, fill: '#3b82f6', fillOn: true, stroke: '#ffffff', strokeW: 0, radius: 0 });

const newTrack = (type, name = '') => ({ id: uid('t'), type, name, muted: false, hidden: false, locked: false, solo: false, target: false, sync: true, volume: 1, pan: 0 });
const SEQ_KEYS = ['settings', 'tracks', 'clips', 'markers', 'transitions', 'inPt', 'outPt'];
function newSequence(settings) {
  const tracks = [...['V2', 'V1'].map(n => newTrack('video', n)), ...['A1', 'A2'].map(n => newTrack('audio', n))];
  for (const x of tracks) x.target = x.name === 'V1' || x.name === 'A1';
  return { settings: Object.assign({ width: 1920, height: 1080, fps: 30, bg: '#000000' }, settings), tracks, clips: [], markers: [], transitions: [], inPt: null, outPt: null };
}
// The open sequence lives directly on the project object; the others are parked in seqs[].data
function newProject() {
  const id = uid('s');
  return { version: 2, media: [], bins: [], master: 1, seqs: [{ id, name: L('Sekwencja 01', 'Sequence 01'), data: null }], seqId: id, ...newSequence() };
}

function makeClip(kind, trackId, start, media, extra = {}) {
  const still = App.settings.defaultImageDur || 5;
  const dur = media && media.type !== 'image' ? media.duration : still;
  return Object.assign({
    id: uid('c'), kind, trackId, mediaId: media ? media.id : null,
    start: r5(start), in: 0, out: r5(dur), speed: 1, reverse: false, preservePitch: true,
    enabled: true, volume: 1, gain: 0, pan: 0, muted: false, audioFadeIn: 0, audioFadeOut: 0,
    audioDetached: false, fadeIn: 0, fadeOut: 0, linkId: null, label: null, blend: 'normal',
    effects: [], kf: {}, transform: DEFAULT_TRANSFORM(),
    text: kind === 'text' ? DEFAULT_TEXT() : null, shape: kind === 'shape' ? DEFAULT_SHAPE() : null,
    name: media ? media.name : kind === 'shape' ? L('Kształt', 'Shape') : kind === 'adjust' ? L('Warstwa dopasowania', 'Adjustment Layer') : t('panel.text')
  }, extra);
}

const clipDur = (c) => (c.out - c.in) / c.speed;
const clipEnd = (c) => c.start + clipDur(c);
const isStill = (c) => c.kind !== 'video' && c.kind !== 'audio';   // no source footage to run out of
const isGraphic = (c) => c.kind === 'text' || c.kind === 'shape';

// ---------------------------------------------------------------- properties and keyframes
// paths: "volume", "transform.x", "text.size", "fx:<effectId>:<param>"
function getProp(c, path) {
  if (path.startsWith('fx:')) { const [, id, k] = path.split(':'); const e = c.effects.find(x => x.id === id); return e ? e.p[k] : undefined; }
  return path.split('.').reduce((o, p) => (o === null || o === undefined ? undefined : o[p]), c);
}
function setRaw(c, path, v) {
  if (path.startsWith('fx:')) { const [, id, k] = path.split(':'); const e = c.effects.find(x => x.id === id); if (e) e.p[k] = v; return; }
  const parts = path.split('.'); let o = c;
  for (let i = 0; i < parts.length - 1; i++) { o = o[parts[i]]; if (!o) return; }
  o[parts[parts.length - 1]] = v;
}
function kfVal(k, t) {
  if (t <= k[0].t) return k[0].v;
  const n = k.length - 1;
  if (t >= k[n].t) return k[n].v;
  let i = 0; while (k[i + 1].t <= t) i++;
  const a = k[i], b = k[i + 1];
  if (a.e === 'hold') return a.v;
  let p = (t - a.t) / (b.t - a.t);
  if (a.e === 'ease') p = p * p * (3 - 2 * p);
  return a.v + (b.v - a.v) * p;
}
const hasKf = (c, path) => !!(c.kf && c.kf[path] && c.kf[path].length);
// value of a property at a time measured from the clip start
const valAt = (c, path, lt) => hasKf(c, path) ? kfVal(c.kf[path], lt) : getProp(c, path);
function upsertKf(c, path, lt, v, e) {
  const k = c.kf[path] || (c.kf[path] = []);
  const ex = k.find(x => Math.abs(x.t - lt) < frameDur() / 2);
  if (ex) { ex.v = v; if (e) ex.e = e; return ex; }
  const prev = [...k].reverse().find(x => x.t < lt);
  const nk = { t: r5(lt), v, e: e || (prev ? prev.e : 'lin') };
  k.push(nk); k.sort((a, b) => a.t - b.t);
  return nk;
}
// set a value: an animated property gets a keyframe at the playhead
function setProp(c, path, v) {
  if (hasKf(c, path)) upsertKf(c, path, clamp(Player.time - c.start, 0, clipDur(c)), v);
  else setRaw(c, path, v);
}
function shiftKf(c, d) { for (const p in c.kf) for (const k of c.kf[p]) k.t = r5(k.t + d); }
function scaleKf(c, f) { for (const p in c.kf) for (const k of c.kf[p]) k.t = r5(k.t * f); }

// ---------------------------------------------------------------- transitions
// { id, trackId, type, dur, align: center|start|end, a: outgoing clip id or null, b: incoming clip id or null }
function transWindow(tx) {
  const a = tx.a && Store.getClip(tx.a), b = tx.b && Store.getClip(tx.b);
  if (a && b) {
    const T = b.start, al = tx.align || 'center';
    if (al === 'start') return { s: T, e: T + tx.dur, a, b };
    if (al === 'end') return { s: T - tx.dur, e: T, a, b };
    return { s: T - tx.dur / 2, e: T + tx.dur / 2, a, b };
  }
  if (b) return { s: b.start, e: b.start + tx.dur, a: null, b };
  if (a) return { s: clipEnd(a) - tx.dur, e: clipEnd(a), a, b: null };
  return null;
}
// how far each clip is needed before its start / after its end
function extMap() {
  const m = {};
  for (const tx of Store.project.transitions) {
    const w = transWindow(tx); if (!w) continue;
    if (w.a) (m[w.a.id] = m[w.a.id] || { l: 0, r: 0 }).r = Math.max(0, w.e - clipEnd(w.a));
    if (w.b) (m[w.b.id] = m[w.b.id] || { l: 0, r: 0 }).l = Math.max(0, w.b.start - w.s);
  }
  return m;
}
function cleanTransitions(P) {
  if (!P.transitions.length) return;
  const seen = new Set();
  P.transitions = P.transitions.filter(tx => {
    let a = tx.a && Store.getClip(tx.a), b = tx.b && Store.getClip(tx.b);
    if (a && b && (a.trackId !== b.trackId || Math.abs(clipEnd(a) - b.start) > 0.01)) a = null;
    tx.a = a ? a.id : null; tx.b = b ? b.id : null;
    if (!a && !b) return false;
    tx.trackId = (b || a).trackId;
    const room = Math.min(a ? clipDur(a) : Infinity, b ? clipDur(b) : Infinity);
    tx.dur = r5(Math.max(frameDur(), Math.min(tx.dur, a && b && (tx.align || 'center') === 'center' ? room : room / 2)));
    const ka = a && 'e' + a.id, kb = b && 's' + b.id;
    if ((ka && seen.has(ka)) || (kb && seen.has(kb))) return false;
    if (ka) seen.add(ka); if (kb) seen.add(kb);
    return true;
  });
}

// ---------------------------------------------------------------- store
const Store = {
  project: null,
  filePath: null,
  dirty: false,
  selection: new Set(),
  selTrans: null,       // selected transition id
  linkedSel: true,      // Linked Selection button
  history: [],
  future: [],
  nextLabel: null,      // name of the next history step
  listeners: {},
  clipboard: null,
  activeTrackId: null,  // track last clicked on the timeline: paste target
  patch: { v: null, a: null }, // source patching: where Insert/Overwrite puts video and audio

  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
  emit(ev, data) { (this.listeners[ev] || []).forEach(f => f(data)); },

  // A snapshot is a list of texts: every clip, media item and parked sequence separately. An unchanged item reuses the text
  // of the previous snapshot, so 150 undo steps of a long project take little memory.
  snapshot() {
    const { clips, media, seqs } = this.project, rest = { ...this.project, clips: 0, media: 0, seqs: 0 }, old = this._texts || new Map(), now = this._texts = new Map();
    const pack = (list) => list.map(x => { const s = JSON.stringify(x), o = old.get(x.id), v = o === s ? o : s; now.set(x.id, v); return v; });
    return { rest: JSON.stringify(rest), clips: pack(clips), media: pack(media), seqs: pack(seqs) };
  },
  unpack(s) { const l = (a) => JSON.parse('[' + a.join() + ']'); return { ...JSON.parse(s.rest), clips: l(s.clips), media: l(s.media), seqs: l(s.seqs) }; },
  // call BEFORE mutating
  checkpoint(label) {
    this.history.push({ s: this.snapshot(), label: label || this.nextLabel || L('Edycja', 'Edit') });
    if (this.history.length > 150) this.history.shift();
    this.future = [];
    this.setDirty(true);
    this.emit('history');
  },
  restore(snap) {
    const s = this.unpack(snap);
    // keep media objects: runtime caches and proxies belong to them
    s.media = s.media.map(sm => this.project.media.find(m => m.id === sm.id) || sm);
    const seqChanged = s.seqId !== this.project.seqId;
    this.project = s;
    for (const id of [...this.selection]) if (!this.getClip(id) || this.isLocked(this.getClip(id))) this.selection.delete(id);
    this.selTrans = null;
    if (seqChanged) this.activeTrackId = null;
    this.emit('change', { full: true, media: true, seq: true });
    this.emit('selection');
    this.emit('history');
  },
  undo() { const h = this.history.pop(); if (!h) return; this.future.push({ s: this.snapshot(), label: h.label }); this.restore(h.s); this.setDirty(true); },
  redo() { const h = this.future.pop(); if (!h) return; this.history.push({ s: this.snapshot(), label: h.label }); this.restore(h.s); this.setDirty(true); },

  setDirty(v) { this.dirty = v; this.emit('dirty'); },
  changed(opts = {}) { cleanTransitions(this.project); this.emit('change', opts); },

  // index id -> position; every hit is checked against the list, so code may change the list freely
  getClip(id) {
    const l = this.project.clips, ix = this._ix || (this._ix = new Map());
    let c = l[ix.get(id)]; if (c && c.id === id) return c;
    const i = l.findIndex(x => x.id === id); if (i < 0) return undefined;
    ix.clear(); l.forEach((x, j) => ix.set(x.id, j));
    return l[i];
  },
  getTrack(id) { return this.project.tracks.find(t => t.id === id); },
  getMedia(id) { return this.project.media.find(m => m.id === id); },
  getTrans(id) { return this.project.transitions.find(x => x.id === id); },
  isLocked(c) { const tr = this.getTrack(c.trackId); return !!(tr && tr.locked); },
  linked(c) {
    const all = this.project.clips, out = new Set([c]);
    if (c.groupId) for (const o of all) if (o.groupId === c.groupId) out.add(o);
    for (const x of [...out]) if (x.linkId) for (const o of all) if (o.linkId === x.linkId) out.add(o);
    return [...out];
  },
  linkedAll(list) { // the same for many clips at once
    const out = new Set(list), G = new Set(), K = new Set();
    for (const c of list) if (c.groupId) G.add(c.groupId);
    if (G.size) for (const o of this.project.clips) if (G.has(o.groupId)) out.add(o);
    for (const c of out) if (c.linkId) K.add(c.linkId);
    if (K.size) for (const o of this.project.clips) if (K.has(o.linkId)) out.add(o);
    return [...out];
  },
  // clips on locked tracks can never be selected, so no command can edit them
  selectedClips() { return [...this.selection].map(id => this.getClip(id)).filter(c => c && !this.isLocked(c)); },
  select(ids, additive = false, links = true) {
    if (!additive) this.selection.clear();
    this.selTrans = null;
    const all = new Set();
    const list = ids.map(id => this.getClip(id)).filter(Boolean);
    for (const o of links && this.linkedSel ? this.linkedAll(list) : list) if (!this.isLocked(o)) all.add(o.id);
    const off = additive && ids.length === 1 && this.selection.has(ids[0]);
    for (const id of all) off ? this.selection.delete(id) : this.selection.add(id);
    this.emit('selection');
  },
  clearSelection() { if (this.selection.size || this.selTrans) { this.selection.clear(); this.selTrans = null; this.emit('selection'); } },

  duration() { let d = 0; for (const c of this.project.clips) d = Math.max(d, clipEnd(c)); return d; },
  clipsOnTrack(trackId) { return this.project.clips.filter(c => c.trackId === trackId).sort((a, b) => a.start - b.start); },
  anySolo() { return this.project.tracks.some(x => x.type === 'audio' && x.solo); },
  audible(tr) { return !!tr && !tr.muted && (tr.type !== 'audio' || !this.anySolo() || tr.solo); },
  range() { const P = this.project; return { s: P.inPt ?? 0, e: P.outPt ?? this.duration(), set: P.inPt !== null || P.outPt !== null }; },

  // ---------- sequences
  seqName() { const s = this.project.seqs.find(x => x.id === this.project.seqId); return s ? s.name : ''; },
  switchSeq(id) {
    const P = this.project;
    const cur = P.seqs.find(s => s.id === P.seqId), nx = P.seqs.find(s => s.id === id);
    if (!nx || nx === cur) return;
    cur.data = {}; for (const k of SEQ_KEYS) cur.data[k] = P[k];
    Object.assign(P, nx.data); nx.data = null; P.seqId = id;
    this.selection.clear(); this.selTrans = null; this.activeTrackId = null; this.patch = { v: null, a: null };
    this.emit('change', { full: true, seq: true, media: true });
    this.emit('selection');
  },
  // is the media used by any sequence?
  mediaUsed(id) { return this.project.clips.some(c => c.mediaId === id) || this.project.seqs.some(s => s.data && s.data.clips.some(c => c.mediaId === id)); },

  load(project, filePath) {
    this.project = project;
    this.filePath = filePath || null;
    this.history = []; this.future = [];
    this.selection.clear(); this.selTrans = null;
    this.activeTrackId = null; this.patch = { v: null, a: null };
    this.setDirty(false);
    this.emit('change', { full: true, loaded: true, media: true, seq: true });
    this.emit('selection');
    this.emit('history');
  }
};

// ---------------------------------------------------------------- loading older files
function normalizeSeq(d, media) {
  const base = newSequence();
  const s = { ...base, ...d, settings: Object.assign(base.settings, d.settings) };
  s.tracks = d.tracks && d.tracks.length ? d.tracks.map(x => Object.assign(newTrack(x.type), x)) : base.tracks;
  if (!s.tracks.some(x => x.target)) { const v = s.tracks.filter(x => x.type === 'video').pop(), a = s.tracks.find(x => x.type === 'audio'); if (v) v.target = true; if (a) a.target = true; }
  s.transitions = d.transitions || []; s.markers = d.markers || [];
  s.clips = (d.clips || []).map(c => {
    const n = Object.assign(makeClip(c.kind, c.trackId, c.start, null), c, { transform: Object.assign(DEFAULT_TRANSFORM(), c.transform) });
    n.effects = c.effects || []; n.kf = c.kf || {};
    for (const e of n.effects) if (!EFFECTS[e.type] && e.p && e.p.curves) e.type = 'grade'; // the color corrector had another name up to 2.4.1
    if (c.fx) { n.effects = legacyFx(c.fx); delete n.fx; }          // 1.x stored one fixed set of effects
    if (c.bass) n.effects.push(makeEffect('bass', { g: c.bass }));
    if (c.treble) n.effects.push(makeEffect('treble', { g: c.treble }));
    delete n.bass; delete n.treble;
    return n;
  });
  // 1.x kept the sound inside the video clip; now it is a linked clip on an audio track
  for (const c of [...s.clips]) {
    const m = c.kind === 'video' && !c.audioDetached && media.find(x => x.id === c.mediaId);
    if (!m) continue;
    c.audioDetached = true;
    if (!m.hasAudio) continue;
    const vt = s.tracks.find(x => x.id === c.trackId);
    let tr = s.tracks.find(x => x.type === 'audio' && !s.clips.some(o => o.trackId === x.id && o.start < clipEnd(c) - EPS && clipEnd(o) > c.start + EPS));
    if (!tr) { tr = newTrack('audio', 'A' + (s.tracks.filter(x => x.type === 'audio').length + 1)); s.tracks.push(tr); }
    const a = clone(c);
    Object.assign(a, { id: uid('c'), kind: 'audio', trackId: tr.id, transform: DEFAULT_TRANSFORM(), fadeIn: 0, fadeOut: 0, effects: a.effects.filter(e => EFFECTS[e.type].audio), muted: a.muted || !!(vt && vt.muted) });
    c.effects = c.effects.filter(e => !EFFECTS[e.type].audio);
    c.linkId = a.linkId = uid('l');
    s.clips.push(a);
  }
  return s;
}
function normalizeProject(j) {
  const P = newProject();
  P.media = (j.media || []); P.bins = j.bins || []; P.master = j.master ?? 1;
  const top = {}; for (const k of SEQ_KEYS) if (j[k] !== undefined) top[k] = j[k];
  Object.assign(P, normalizeSeq(top, P.media));
  if (j.seqs && j.seqs.length) { P.seqs = j.seqs.map(s => ({ ...s, data: s.data ? normalizeSeq(s.data, P.media) : null })); P.seqId = j.seqId; }
  return P;
}
