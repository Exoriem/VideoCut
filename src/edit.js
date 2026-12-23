// Editing operations: everything here works on Store.project and is independent of the interface
function trimClipStart(c, ns) {
  const dt = ns - c.start, d = dt * c.speed;
  if (isStill(c) || c.reverse) c.out = r5(c.out - d); else c.in = r5(c.in + d);
  c.start = r5(ns);
  shiftKf(c, -dt);
}
function trimClipEnd(c, ne) {
  const d = (clipEnd(c) - ne) * c.speed;
  if (c.reverse && !isStill(c)) c.in = r5(c.in + d); else c.out = r5(c.out - d);
}
const mediaRoom = (c) => { // spare footage before / after the clip in timeline seconds
  if (isStill(c)) return { l: Infinity, r: Infinity };
  const m = Store.getMedia(c.mediaId), a = c.in / c.speed, b = ((m ? m.duration : c.out) - c.out) / c.speed;
  return c.reverse ? { l: Math.max(0, b), r: Math.max(0, a) } : { l: Math.max(0, a), r: Math.max(0, b) };
};
const minStartFor = (c) => Math.max(0, c.start - mediaRoom(c).l);
const maxEndFor = (c) => clipEnd(c) + mediaRoom(c).r;
const neighbours = (c, skip = new Set()) => {
  let prev = null, next = null;
  for (const o of Store.project.clips) {
    if (o === c || o.trackId !== c.trackId || skip.has(o.id)) continue;
    if (clipEnd(o) <= c.start + EPS && (!prev || o.start > prev.start)) prev = o;
    if (o.start >= clipEnd(c) - EPS && (!next || o.start < next.start)) next = o;
  }
  return { prev, next };
};

const Edit = {
  // links: Map old link id -> new one, shared by all clips cut together so the right halves stay linked
  split(c, t, links = new Map()) {
    const min = frameDur() / 2;
    if (t <= c.start + min || t >= clipEnd(c) - min) return null;
    const right = clone(c);
    right.id = uid('c');
    for (const k of ['linkId', 'groupId']) if (right[k]) { if (!links.has(right[k])) links.set(right[k], uid('l')); right[k] = links.get(right[k]); }
    trimClipEnd(c, t); trimClipStart(right, t);
    right.fadeIn = right.audioFadeIn = 0; c.fadeOut = c.audioFadeOut = 0;
    for (const tx of Store.project.transitions) if (tx.a === c.id) tx.a = right.id;
    Store.project.clips.push(right);
    return right;
  },
  splitAt(clips, t) { const links = new Map(), out = []; for (const c of clips) { const r = this.split(c, t, links); if (r) out.push(r); } return out; },
  copies(list) {
    const map = new Map(), re = (v) => { if (!v) return v; if (!map.has(v)) map.set(v, uid('l')); return map.get(v); };
    return list.map(c => { const d = clone(c); d.id = uid('c'); d.linkId = re(d.linkId); d.groupId = re(d.groupId); return d; });
  },
  // overwrite: moved clips cut whatever is under them on the same track
  overlaps(moved) {
    const ids = new Set(moved.map(c => c.id)), links = new Map();
    for (const m of moved) {
      const ms = m.start, me = clipEnd(m);
      for (const o of [...Store.project.clips]) {
        if (ids.has(o.id) || o.trackId !== m.trackId) continue;
        const os = o.start, oe = clipEnd(o);
        if (oe <= ms + EPS || os >= me - EPS) continue;
        if (os >= ms - EPS && oe <= me + EPS) this.drop([o]);
        else if (os < ms - EPS && oe > me + EPS) { this.split(o, me, links); trimClipEnd(o, ms); }
        else if (os < ms) trimClipEnd(o, ms);
        else trimClipStart(o, me);
      }
    }
  },
  drop(list) { const s = new Set(list); Store.project.clips = Store.project.clips.filter(x => !s.has(x)); for (const c of list) Store.selection.delete(c.id); },
  rippleTracks(force = new Set()) { return Store.project.tracks.filter(tr => !tr.locked && (tr.sync !== false || force.has(tr.id))); },
  // insert: push everything from t to the right on all sync-locked tracks
  openGap(t, d, force, skip = new Set()) {
    const links = new Map();
    for (const tr of this.rippleTracks(force)) {
      for (const c of Store.clipsOnTrack(tr.id)) if (!skip.has(c.id)) this.split(c, t, links);
      for (const c of Store.clipsOnTrack(tr.id)) if (!skip.has(c.id) && c.start >= t - EPS) c.start = r5(c.start + d);
    }
  },
  closeGap(s, e, force) {
    for (const tr of this.rippleTracks(force)) {
      const list = Store.clipsOnTrack(tr.id), after = list.filter(c => c.start >= e - EPS);
      if (!after.length) continue;
      const prev = list.filter(c => c.start < e - EPS).reduce((a, c) => Math.max(a, clipEnd(c)), 0);
      const d = Math.min(e - s, after[0].start - prev);
      if (d > 0) for (const c of after) c.start = r5(c.start - d);
    }
  },
  remove(list, ripple) {
    const spans = [];
    for (const c of [...list].sort((a, b) => a.start - b.start)) {
      const last = spans[spans.length - 1];
      if (last && c.start < last.e - EPS) { last.e = Math.max(last.e, clipEnd(c)); last.tr.add(c.trackId); } else spans.push({ s: c.start, e: clipEnd(c), tr: new Set([c.trackId]) });
    }
    this.drop(list);
    if (ripple) for (const sp of spans.reverse()) this.closeGap(sp.s, sp.e, sp.tr);
  },

  // ---------- tracks
  ofType(type) { const l = Store.project.tracks.filter(x => x.type === type); return type === 'video' ? l.reverse() : l; }, // index 0 = V1 / A1
  typeOf: (c) => c.kind === 'audio' ? 'audio' : 'video',
  trackAt(type, i) { let l = this.ofType(type); while (l.length <= i) { this.addTrack(type); l = this.ofType(type); } return l[i]; },
  addTrack(type) {
    const tr = newTrack(type), T = Store.project.tracks;
    if (type === 'video') T.unshift(tr); else T.push(tr);
    this.nameTracks();
    return tr;
  },
  nameTracks() { for (const type of ['video', 'audio']) this.ofType(type).forEach((tr, i) => { if (!tr.name || /^[VA]\d+$/.test(tr.name)) tr.name = (type === 'video' ? 'V' : 'A') + (i + 1); }); },
  patched(type) { // track receiving Insert / Overwrite from the source monitor; null = switched off
    const p = Store.patch[type === 'video' ? 'v' : 'a'];
    if (p === false) return null;
    const l = this.ofType(type);
    return Store.getTrack(p) || l.find(x => x.target && !x.locked) || l.find(x => !x.locked) || null;
  },

  // put a project item on the timeline. o: { time, v, a (tracks), insert, in, out, only }
  place(m, o) {
    const kinds = SYNTH[m.type] ? [SYNTH[m.type]] : m.type === 'video' ? ['video', ...(m.hasAudio ? ['audio'] : [])] : [m.type];
    const use = kinds.filter(k => (k === 'audio' ? o.a && o.only !== 'v' : o.v && o.only !== 'a'));
    if (!use.length) return [];
    if (use.some(k => (k === 'audio' ? o.a : o.v).locked)) { toast(t('msg.trackLocked'), true); return []; }
    const still = SYNTH[m.type] || m.type === 'image';
    const i = still ? 0 : o.in ?? 0, fps = Store.project.settings.fps;
    let len = still ? (o.out && o.in !== undefined ? o.out - o.in : App.settings.defaultImageDur || 5) : (o.out ?? m.duration) - i;
    if (o.max) len = Math.min(len, o.max);
    len = Math.max(1, Math.floor(len * fps + 0.01)) / fps;
    const time = fq(o.time), link = use.length > 1 ? uid('l') : null;
    const clips = use.map(k => {
      const c = makeClip(k, (k === 'audio' ? o.a : o.v).id, time, SYNTH[m.type] ? null : m, { in: r5(i), out: r5(i + len), linkId: link, name: m.name });
      if (k === 'video') c.audioDetached = true;
      if (k === 'shape') { const S = Store.project.settings; Object.assign(c.shape, { w: S.width, h: S.height, fill: m.color, strokeW: 0 }); }
      if (m.label) c.label = m.label;
      return c;
    });
    if (o.insert) this.openGap(time, len, new Set(clips.map(c => c.trackId)));
    Store.project.clips.push(...clips);
    if (!o.insert) this.overlaps(clips);
    return clips;
  },
  // default destination of a project item dropped on track tr (null = first free)
  dest(m, tr) {
    const audioOnly = m.type === 'audio', V = this.ofType('video'), A = this.ofType('audio');
    if (tr && tr.type === 'audio') { const i = A.indexOf(tr); return audioOnly || m.type !== 'video' ? { a: audioOnly ? tr : null, v: audioOnly ? null : this.patched('video') || V[0] } : { a: tr, v: this.trackAt('video', i) }; }
    if (tr) { const i = V.indexOf(tr); return audioOnly ? { a: this.trackAt('audio', i) } : { v: tr, a: m.hasAudio ? this.trackAt('audio', i) : null }; }
    return { v: V.find(x => !x.locked), a: A.find(x => !x.locked) };
  },

  // ---------- transitions
  addTransition(type, a, b, dur, align = 'center') {
    const P = Store.project;
    const c = b || a; if (!c || Store.isLocked(c)) return null;
    if (!!TRANS[type].audio !== (c.kind === 'audio')) return null;
    P.transitions = P.transitions.filter(x => !((a && x.a === a.id) || (b && x.b === b.id)));
    const tx = { id: uid('x'), trackId: c.trackId, type, dur: dur || App.settings.transDur || 1, align, a: a ? a.id : null, b: b ? b.id : null };
    P.transitions.push(tx);
    return tx;
  },
  // clips meeting at one edge of clip c
  cutAt(c, edge) {
    const { prev, next } = neighbours(c);
    if (edge === 'l') return { a: prev && Math.abs(clipEnd(prev) - c.start) < 0.01 ? prev : null, b: c };
    return { a: c, b: next && Math.abs(next.start - clipEnd(c)) < 0.01 ? next : null };
  },
  // default transition: on every edge of the selected clips, otherwise at the cut nearest to the playhead
  applyDefault(kind) {
    const aud = kind === 'audio', type = aud ? App.settings.defAudioTrans || 'constPower' : App.settings.defVideoTrans || 'dissolve';
    const ok = (c) => (c.kind === 'audio') === aud && !Store.isLocked(c), done = [];
    const sel = Store.selectedClips().filter(ok);
    if (sel.length) { for (const c of sel) for (const e of ['l', 'r']) { const x = this.cutAt(c, e); done.push(this.addTransition(type, x.a, x.b)); } return done.length; }
    let best = null;
    const list = Store.project.clips.filter(ok), tgt = list.filter(c => Store.getTrack(c.trackId).target);
    for (const c of tgt.length ? tgt : list) for (const e of ['l', 'r']) { const d = Math.abs((e === 'l' ? c.start : clipEnd(c)) - Player.time); if (!best || d < best.d) best = { d, c, e }; }
    if (!best) return 0;
    const x = this.cutAt(best.c, best.e);
    return this.addTransition(type, x.a, x.b) ? 1 : 0;
  },

  // ---------- speed
  setSpeed(clips, speed, ripple) {
    speed = clamp(speed, 0.05, 16);
    for (const c of clips) {
      if (isStill(c)) continue;
      const oldEnd = clipEnd(c), f = c.speed / speed, { next } = neighbours(c);
      c.speed = Math.round(speed * 1e6) / 1e6; scaleKf(c, f);
      const d = clipEnd(c) - oldEnd;
      if (ripple) { for (const o of Store.project.clips) if (o !== c && o.trackId === c.trackId && o.start >= oldEnd - EPS) o.start = r5(Math.max(0, o.start + d)); }
      else if (next && clipEnd(c) > next.start) trimClipEnd(c, next.start); // like Premiere: a slowed clip never covers the next one
    }
  },
  peakOf(c) { // loudest sample of the used part of the clip
    const pk = MediaLib.cache[c.mediaId]?.peaks; if (!pk) return 0;
    let m = 0; for (let i = Math.floor(c.in * 100); i < Math.min(pk.length, c.out * 100); i++) if (pk[i] > m) m = pk[i];
    return m;
  }
};
