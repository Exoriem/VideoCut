// Project state, undo history and helpers
const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

function fmtTime(t, fps = 30, short = false) {
  t = Math.max(0, t || 0);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const cs = Math.floor((t % 1) * 100);
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  if (short) return (h ? h + ':' + pad(m) : m) + ':' + pad(s);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

const DEFAULT_FX = () => ({ brightness: 0, contrast: 1, saturation: 1, hue: 0, blur: 0, grayscale: 0, sepia: 0, invert: false, vignette: 0, pixelate: 0 });
const DEFAULT_TRANSFORM = () => ({ scale: 1, x: 0, y: 0, rotation: 0, opacity: 1, flipH: false, flipV: false });
const DEFAULT_TEXT = () => ({ content: t('text.default'), font: 'Segoe UI', size: 90, color: '#ffffff', bg: '#000000', bgOn: false, bgOpacity: 0.6, outline: 0, outlineColor: '#000000', bold: true, italic: false, shadow: true, align: 'center' });

function newProject() {
  return {
    version: 1,
    settings: { width: 1920, height: 1080, fps: 30, bg: '#000000' },
    media: [],
    tracks: [
      { id: uid('t'), type: 'video', name: 'V2', muted: false, hidden: false, locked: false },
      { id: uid('t'), type: 'video', name: 'V1', muted: false, hidden: false, locked: false },
      { id: uid('t'), type: 'audio', name: 'A1', muted: false, hidden: false, locked: false },
      { id: uid('t'), type: 'audio', name: 'A2', muted: false, hidden: false, locked: false }
    ],
    clips: [],
    markers: []
  };
}

function makeClip(kind, trackId, start, media, extra = {}) {
  const dur = media ? (media.type === 'image' ? (App.settings.defaultImageDur || 5) : media.duration) : (App.settings.defaultImageDur || 5);
  return Object.assign({
    id: uid('c'), kind, trackId, mediaId: media ? media.id : null,
    start: round3(start), in: 0, out: round3(dur), speed: 1, reverse: false, preservePitch: true,
    volume: 1, muted: false, audioFadeIn: 0, audioFadeOut: 0, bass: 0, treble: 0,
    audioDetached: false, fadeIn: 0, fadeOut: 0,
    fx: DEFAULT_FX(), transform: DEFAULT_TRANSFORM(),
    text: kind === 'text' ? DEFAULT_TEXT() : null,
    name: media ? media.name : t('panel.text')
  }, extra);
}

const clipDur = (c) => (c.out - c.in) / c.speed;
const clipEnd = (c) => c.start + clipDur(c);

// ---------------------------------------------------------------- store
const Store = {
  project: newProject(),
  filePath: null,
  dirty: false,
  selection: new Set(),
  history: [],
  future: [],
  listeners: {},
  clipboard: null,
  activeTrackId: null, // track last clicked on the timeline: paste target

  on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
  emit(ev, data) { (this.listeners[ev] || []).forEach(f => f(data)); },

  snapshot() { return JSON.stringify({ settings: this.project.settings, tracks: this.project.tracks, clips: this.project.clips, markers: this.project.markers, media: this.project.media.map(m => ({ ...m })) }); },

  // call BEFORE mutating
  checkpoint() {
    this.history.push(this.snapshot());
    if (this.history.length > 150) this.history.shift();
    this.future = [];
    this.setDirty(true);
  },
  restore(snap) {
    const s = JSON.parse(snap);
    this.project.settings = s.settings; this.project.tracks = s.tracks; this.project.clips = s.clips; this.project.markers = s.markers;
    // keep media objects (runtime caches live in MediaLib) but sync list
    const ids = new Set(s.media.map(m => m.id));
    this.project.media = s.media.map(sm => this.project.media.find(m => m.id === sm.id) || sm);
    this.project.media = this.project.media.filter(m => ids.has(m.id));
    for (const id of [...this.selection]) if (!this.getClip(id) || this.isLocked(this.getClip(id))) this.selection.delete(id);
    this.emit('change', { full: true });
    this.emit('selection');
  },
  undo() { if (!this.history.length) return; this.future.push(this.snapshot()); this.restore(this.history.pop()); this.setDirty(true); },
  redo() { if (!this.future.length) return; this.history.push(this.snapshot()); this.restore(this.future.pop()); this.setDirty(true); },

  setDirty(v) { this.dirty = v; this.emit('dirty'); },
  changed(opts = {}) { this.emit('change', opts); },

  getClip(id) { return this.project.clips.find(c => c.id === id); },
  getTrack(id) { return this.project.tracks.find(t => t.id === id); },
  getMedia(id) { return this.project.media.find(m => m.id === id); },
  isLocked(c) { const tr = this.getTrack(c.trackId); return !!(tr && tr.locked); },
  // clips on locked tracks can never be selected, so no command can edit them
  selectedClips() { return [...this.selection].map(id => this.getClip(id)).filter(c => c && !this.isLocked(c)); },
  select(ids, additive = false) {
    if (!additive) this.selection.clear();
    ids = ids.filter(id => { const c = this.getClip(id); return c && !this.isLocked(c); });
    for (const id of ids) {
      if (additive && this.selection.has(id) && ids.length === 1) this.selection.delete(id);
      else this.selection.add(id);
    }
    this.emit('selection');
  },
  clearSelection() { if (this.selection.size) { this.selection.clear(); this.emit('selection'); } },

  duration() {
    let d = 0;
    for (const c of this.project.clips) d = Math.max(d, clipEnd(c));
    return d;
  },
  clipsOnTrack(trackId) { return this.project.clips.filter(c => c.trackId === trackId).sort((a, b) => a.start - b.start); },

  load(project, filePath) {
    this.project = project;
    this.filePath = filePath || null;
    this.history = []; this.future = [];
    this.selection.clear();
    this.activeTrackId = null;
    this.setDirty(false);
    this.emit('change', { full: true, loaded: true });
    this.emit('selection');
  }
};
