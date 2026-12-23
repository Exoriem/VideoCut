// App glue: commands, modals, settings, shortcuts
const FX_PRESETS = {
  none: {},
  bw: { grayscale: 1, contrast: 1.1 },
  sepia: { sepia: 0.85, contrast: 1.05 },
  vintage: { sepia: 0.35, contrast: 0.9, saturation: 0.75, brightness: 0.04, vignette: 0.45 },
  cold: { hue: -12, saturation: 0.85, brightness: 0.02, contrast: 1.05 },
  warm: { hue: 10, saturation: 1.25, sepia: 0.15 },
  vivid: { saturation: 1.7, contrast: 1.15 },
  dramatic: { contrast: 1.5, saturation: 0.8, brightness: -0.06, vignette: 0.55 },
  fade: { contrast: 0.75, saturation: 0.65, brightness: 0.08 },
  negative: { invert: true },
  blur: { blur: 8 },
  pixel: { pixelate: 24 },
  vignette: { vignette: 0.7 },
  noir: { grayscale: 1, contrast: 1.6, brightness: -0.08, vignette: 0.6 },
  dream: { blur: 2, brightness: 0.1, saturation: 1.3, contrast: 0.9, hue: -8 }
};
const FX_CSS = (p) => { const f = Object.assign(DEFAULT_FX(), p); return Player.cssFilter(f, 0.25); };
const TEXT_PRESETS = {
  title: { size: 130, bold: true, shadow: true },
  subtitle: { size: 54, bold: true, bgOn: true, bg: '#7c5cff', bgOpacity: 0.9, shadow: false, _y: 0.33, _x: -0.22, align: 'left' },
  caption: { size: 46, bold: false, bgOn: true, bg: '#000000', bgOpacity: 0.65, shadow: false, _y: 0.4 },
  big: { size: 220, bold: true, font: 'Impact', outline: 6, color: '#ffd34d', shadow: true }
};
const ACCENTS = ['#7c5cff', '#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];
const DEFAULT_SETTINGS = { lang: 'pl', theme: 'dark', accent: '#7c5cff', previewQuality: 'half', thumbs: true, waveforms: true, autosave: true, ffmpegDir: '', exportDir: '', defaultImageDur: 5, leftW: 300, rightW: 320, tlH: 340, export: {} };

const App = {
  info: null,
  settings: { ...DEFAULT_SETTINGS },

  async init() {
    this.info = await window.api.info();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await window.api.loadSettings());
    LANG = this.settings.lang;
    this.applyTheme();
    this.applyLayout();
    hydrateIcons();
    applyI18n();

    Player.init();
    Timeline.init();
    Inspector.init();

    Store.on('change', (o) => {
      if (o && o.live) return;
      Timeline.render();
      Player.gc();
      if (!Player.playing) { Player.sync(false); Player.render(); }
      this.updateTime();
      if (o && (o.full || o.media)) this.renderMedia();
    });
    Store.on('selection', () => { Overlay.draw(); for (const id in Timeline.clipEls) Timeline.clipEls[id].classList.toggle('selected', Store.selection.has(id)); });
    Store.on('dirty', () => this.updateTitle());
    Store.on('media-status', () => this.renderMedia());
    Store.on('media-thumbs', (id) => { this.renderMedia(); Timeline.queueVisuals(); });

    this.bindUI();
    this.renderMedia();
    this.renderTextPresets();
    this.renderFx();
    this.updateTitle();
    this.updateRes();
    this.updateTime();
    Timeline.render();

    window.api.onProgress(d => this.onProgress && this.onProgress(d));
    window.api.onRequestClose(() => this.requestClose());
    window.api.onOpenFile(f => this.openProject(f));

    if (!this.info.ffmpeg) toast(t('set.ffmpegMissing'), true);
    // autosave recovery
    this.autosavePath = this.info.tempDir + '\\autosave.vcut';
    if (this.info.argvFile) this.openProject(this.info.argvFile);
    else if (await window.api.exists(this.autosavePath)) {
      const txt = await window.api.readText(this.autosavePath);
      if (txt && txt.length > 10) {
        const r = await window.api.confirm({ message: t('msg.recover'), buttons: [t('msg.recoverYes'), t('msg.recoverNo')] });
        if (r === 0) { try { const j = JSON.parse(txt); this.loadProjectData(j.project, j.filePath); Store.setDirty(true); } catch {} }
        else window.api.writeText(this.autosavePath, '');
      }
    }
    setInterval(() => this.autosave(), 120000);
  },

  // ---------------------------------------------------------------- UI binding
  bindUI() {
    document.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('click', () => this.cmd(b.dataset.cmd)));
    document.querySelectorAll('#leftPanel .tab').forEach(tb => tb.addEventListener('click', () => {
      document.querySelectorAll('#leftPanel .tab').forEach(x => x.classList.toggle('active', x === tb));
      document.querySelectorAll('#leftPanel .tab-body').forEach(x => x.classList.toggle('active', x.id === 'tab-' + tb.dataset.tab));
    }));
    const vol = document.getElementById('previewVolume');
    this.updateRange(vol);
    vol.addEventListener('input', () => { this.updateRange(vol); if (Player.master) Player.master.gain.value = parseFloat(vol.value); });
    const zs = document.getElementById('zoomSlider');
    zs.addEventListener('input', () => { Timeline.zoomFromSlider(parseFloat(zs.value)); });

    // file drop anywhere
    window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) document.getElementById('leftPanel').classList.add('drop-over'); });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.getElementById('leftPanel').classList.remove('drop-over'); });
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      document.getElementById('leftPanel').classList.remove('drop-over');
      if (!e.dataTransfer.files.length) return;
      const paths = [...e.dataTransfer.files].map(f => window.api.pathForFile(f)).filter(Boolean);
      const proj = paths.find(p => p.toLowerCase().endsWith('.vcut'));
      if (proj) return this.openProject(proj);
      const added = await MediaLib.importFiles(paths);
      if (!Store.project.clips.length) for (const m of added) Timeline.addMediaClip(m, null);
    });

    // keyboard
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctxMenu')) this.hideCtx(); });

    // resizers
    document.querySelectorAll('.resizer').forEach(r => r.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const kind = r.dataset.resize;
      r.classList.add('active');
      const sx = e.clientX, sy = e.clientY;
      const s0 = { l: this.settings.leftW, r: this.settings.rightW, t: this.settings.tlH };
      const mv = (ev) => {
        if (kind === 'left') this.settings.leftW = clamp(s0.l + ev.clientX - sx, 200, 600);
        if (kind === 'right') this.settings.rightW = clamp(s0.r - (ev.clientX - sx), 240, 600);
        if (kind === 'timeline') this.settings.tlH = clamp(s0.t - (ev.clientY - sy), 160, window.innerHeight - 300);
        this.applyLayout();
      };
      const up = () => { r.classList.remove('active'); window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); this.saveSettings(); Timeline.render(); };
      window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
    }));

    Overlay.init();
    document.addEventListener('fullscreenchange', () => { Player.fitCanvas(); Overlay.draw(); });
  },

  activeSelectedVisual() {
    const t0 = Player.time;
    return Store.selectedClips().find(c => c.kind !== 'audio' && t0 >= c.start && t0 < clipEnd(c));
  },

  onKey(e) {
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (!document.getElementById('modalLayer').classList.contains('hidden')) { if (e.key === 'Escape') this.closeModal(); return; }
    const k = e.key.toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const map = () => {
      if (ctrl && k === 'z' && !e.shiftKey) return 'undo';
      if ((ctrl && k === 'y') || (ctrl && e.shiftKey && k === 'z')) return 'redo';
      if (ctrl && k === 's') return e.shiftKey ? 'saveAs' : 'save';
      if (ctrl && k === 'o') return 'open';
      if (ctrl && k === 'n') return 'new';
      if (ctrl && k === 'i') return 'import';
      if (ctrl && k === 'e') return 'export';
      if (ctrl && k === 'c') return 'copy';
      if (ctrl && k === 'v') return 'paste';
      if (ctrl && k === 'd') return 'duplicate';
      if (ctrl && k === 'a') return 'selectAll';
      if (ctrl) return null;
      if (k === ' ') return 'play';
      if (k === 'arrowleft') return e.shiftKey ? 'back1s' : 'prevFrame';
      if (k === 'arrowright') return e.shiftKey ? 'fwd1s' : 'nextFrame';
      if (k === 'home') return 'goStart';
      if (k === 'end') return 'goEnd';
      if (k === 'delete' || k === 'backspace') return e.shiftKey ? 'ripple' : 'delete';
      if (k === 's') return 'split';
      if (k === 'c') return 'toolRazor';
      if (k === 'v') return 'toolSelect';
      if (k === 'm') return 'marker';
      if (k === 'f') return 'fullscreen';
      if (k === 'j') return 'shuttleBack';
      if (k === 'k') return 'pause';
      if (k === 'l') return 'shuttleFwd';
      if (k === '+' || k === '=') return 'zoomIn';
      if (k === '-') return 'zoomOut';
      if (k === 'escape') return 'deselect';
      return null;
    };
    const c = map();
    if (c) { e.preventDefault(); this.cmd(c); }
  },

  // ---------------------------------------------------------------- commands
  async cmd(c) {
    const sel = Store.selectedClips();
    switch (c) {
      case 'new': if (await this.confirmDiscard()) { this.loadProjectData(newProject(), null); } break;
      case 'open': { if (!(await this.confirmDiscard())) break; const p = await window.api.openProjectDialog(); if (p) this.openProject(p, true); break; }
      case 'save': await this.saveProject(false); break;
      case 'saveAs': await this.saveProject(true); break;
      case 'import': { const ps = await window.api.importDialog(); if (ps.length) { const added = await MediaLib.importFiles(ps); if (!Store.project.clips.length) for (const m of added) Timeline.addMediaClip(m, null); } break; }
      case 'undo': Store.undo(); break;
      case 'redo': Store.redo(); break;
      case 'export': this.showExport(); break;
      case 'settings': this.showSettings(); break;
      case 'project': this.showProject(); break;
      case 'help': this.showHelp(); break;
      case 'play': Player.shuttle = 1; Player.toggle(); break;
      case 'pause': Player.pause(); break;
      case 'shuttleFwd': if (Player.playing && Player.shuttle > 0) Player.shuttle = Math.min(8, Player.shuttle * 2); else { Player.shuttle = 1; Player.play(); } break;
      case 'shuttleBack': if (Player.playing && Player.shuttle < 0) Player.shuttle = Math.max(-8, Player.shuttle * 2); else { Player.play(); Player.shuttle = -1; } break;
      case 'goStart': Player.seek(0); Timeline.scrollEl.scrollLeft = 0; break;
      case 'goEnd': Player.seek(Store.duration()); Timeline.updatePlayhead(true); break;
      case 'prevFrame': Player.step(-1); break;
      case 'nextFrame': Player.step(1); break;
      case 'back1s': Player.pause(); Player.seek(Player.time - 1); break;
      case 'fwd1s': Player.pause(); Player.seek(Player.time + 1); break;
      case 'loop': Player.loop = !Player.loop; document.getElementById('loopBtn').classList.toggle('active', Player.loop); break;
      case 'snapshot': this.snapshot(); break;
      case 'fullscreen': { const w = document.getElementById('previewWrap'); if (document.fullscreenElement) document.exitFullscreen(); else w.requestFullscreen(); break; }
      case 'toolSelect': case 'toolRazor':
        Timeline.tool = c === 'toolRazor' ? 'razor' : 'select';
        document.getElementById('toolSelect').classList.toggle('active', Timeline.tool === 'select');
        document.getElementById('toolRazor').classList.toggle('active', Timeline.tool === 'razor');
        Timeline.tracksEl.classList.toggle('razor-mode', Timeline.tool === 'razor');
        Timeline.removeRazorLine();
        break;
      case 'snap': Timeline.snap = !Timeline.snap; document.getElementById('snapBtn').classList.toggle('active', Timeline.snap); break;
      case 'split': this.split(); break;
      case 'delete': if (sel.length) { Store.checkpoint(); const ids = new Set(sel.map(x => x.id)); Store.project.clips = Store.project.clips.filter(x => !ids.has(x.id)); Store.selection.clear(); Store.changed(); Store.emit('selection'); } break;
      case 'ripple': this.rippleDelete(); break;
      case 'duplicate': this.duplicate(); break;
      case 'copy': if (sel.length) { const min = Math.min(...sel.map(x => x.start)); Store.clipboard = sel.map(x => ({ ...JSON.parse(JSON.stringify(x)), _off: x.start - min })); } break;
      case 'paste': this.paste(); break;
      case 'selectAll': Store.select(Store.project.clips.map(x => x.id)); break;
      case 'deselect': Store.clearSelection(); break;
      case 'detach': this.detachAudio(); break;
      case 'freeze': this.freezeFrame(); break;
      case 'marker': {
        Store.checkpoint();
        const i = Store.project.markers.findIndex(mk => Math.abs(mk.t - Player.time) < 0.05);
        if (i >= 0) Store.project.markers.splice(i, 1); else Store.project.markers.push({ t: round3(Player.time) });
        Store.project.markers.sort((a, b) => a.t - b.t);
        Store.changed();
        break;
      }
      case 'addVideoTrack': Timeline.addTrack('video'); break;
      case 'addAudioTrack': Timeline.addTrack('audio'); break;
      case 'zoomIn': Timeline.setZoom(Timeline.pps * 1.4); break;
      case 'zoomOut': Timeline.setZoom(Timeline.pps / 1.4); break;
      case 'zoomFit': Timeline.zoomFit(); break;
    }
  },

  updateClips(fn) {
    const sel = Store.selectedClips();
    if (!sel.length) return toast(t('msg.selectClip'));
    Store.checkpoint();
    sel.forEach(fn);
    Store.changed();
  },
  setSpeed(s) {
    const sel = Store.selectedClips().filter(c => c.kind === 'video' || c.kind === 'audio');
    if (!sel.length) return;
    Store.checkpoint();
    for (const c of sel) {
      const oldEnd = clipEnd(c);
      c.speed = s;
      const delta = clipEnd(c) - oldEnd;
      for (const o of Store.project.clips) if (o !== c && o.trackId === c.trackId && o.start >= oldEnd - 0.001) o.start = round3(Math.max(0, o.start + delta));
    }
    Store.changed();
  },

  split() {
    const tt = Player.time;
    let targets = Store.selectedClips().filter(c => tt > c.start && tt < clipEnd(c));
    if (!targets.length) targets = Store.project.clips.filter(c => tt > c.start && tt < clipEnd(c) && !Store.getTrack(c.trackId).locked);
    if (!targets.length) return;
    Store.checkpoint();
    const newIds = [];
    for (const c of targets) { const r = splitClip(c, tt); if (r) newIds.push(r.id); }
    Store.changed();
    if (newIds.length) Store.select(newIds);
  },
  rippleDelete() {
    const sel = Store.selectedClips().sort((a, b) => b.start - a.start);
    if (!sel.length) return;
    Store.checkpoint();
    for (const c of sel) {
      const end = clipEnd(c), dur = clipDur(c);
      Store.project.clips = Store.project.clips.filter(x => x !== c);
      for (const o of Store.project.clips) if (o.trackId === c.trackId && o.start >= end - 0.001) o.start = round3(o.start - dur);
    }
    Store.selection.clear();
    Store.changed();
    Store.emit('selection');
  },
  duplicate() {
    const sel = Store.selectedClips();
    if (!sel.length) return;
    Store.checkpoint();
    const ids = [];
    for (const c of sel.sort((a, b) => b.start - a.start)) {
      const end = clipEnd(c), dur = clipDur(c);
      for (const o of Store.project.clips) if (o.trackId === c.trackId && o.start >= end - 0.001) o.start = round3(o.start + dur);
      const d = JSON.parse(JSON.stringify(c));
      d.id = uid('c'); d.start = round3(end);
      Store.project.clips.push(d);
      ids.push(d.id);
    }
    Store.changed();
    Store.select(ids);
  },
  // paste at the playhead, onto the track last clicked on the timeline
  paste() {
    if (!Store.clipboard) return;
    const tracks = Store.project.tracks;
    const active = Store.getTrack(Store.activeTrackId);
    const typeOf = (c) => c.kind === 'audio' ? 'audio' : 'video';
    // several copied tracks keep their relative layout; the group is anchored at its V1/A1 side
    let same = [], shift = 0;
    if (active) {
      same = tracks.filter(x => x.type === active.type);
      const idx = Store.clipboard.filter(c => typeOf(c) === active.type).map(c => same.findIndex(x => x.id === c.trackId)).filter(k => k >= 0);
      if (idx.length) {
        const lo = Math.min(...idx), hi = Math.max(...idx);
        shift = clamp(same.indexOf(active) - (active.type === 'video' ? hi : lo), -lo, same.length - 1 - hi);
      }
    }
    const added = [];
    for (const src of Store.clipboard) {
      const d = JSON.parse(JSON.stringify(src));
      delete d._off;
      d.id = uid('c');
      d.start = round3(Player.time + src._off);
      let tr = Store.getTrack(d.trackId);
      if (active && active.type === typeOf(d)) tr = tr ? same[same.indexOf(tr) + shift] : active;
      if (!tr) tr = Timeline.defaultTrack(typeOf(d));
      if (!tr || tr.locked) return toast(t('msg.trackLocked'), true);
      d.trackId = tr.id;
      added.push(d);
    }
    Store.checkpoint();
    Store.project.clips.push(...added);
    resolveOverlaps(added);
    Store.changed();
    Store.select(added.map(d => d.id));
  },
  detachAudio() {
    const sel = Store.selectedClips().filter(c => c.kind === 'video');
    if (!sel.length) return toast(t('msg.selectClip'));
    const withAudio = sel.filter(c => { const m = Store.getMedia(c.mediaId); return m && m.hasAudio && !c.audioDetached; });
    if (!withAudio.length) return toast(t('msg.noAudio'));
    Store.checkpoint();
    const ids = [];
    for (const c of withAudio) {
      c.audioDetached = true;
      const a = JSON.parse(JSON.stringify(c));
      a.id = uid('c'); a.kind = 'audio'; a.audioDetached = false; a.fadeIn = 0; a.fadeOut = 0;
      a.fx = DEFAULT_FX(); a.transform = DEFAULT_TRANSFORM();
      // find a free audio track
      const s = c.start, e = clipEnd(c);
      let tr = Store.project.tracks.filter(x => x.type === 'audio' && !x.locked).find(x => !Store.clipsOnTrack(x.id).some(o => o.start < e - 0.001 && clipEnd(o) > s + 0.001));
      if (!tr) { tr = { id: uid('t'), type: 'audio', name: '', muted: false, hidden: false, locked: false }; Store.project.tracks.push(tr); Timeline.renameTracks(); }
      a.trackId = tr.id;
      Store.project.clips.push(a);
      ids.push(a.id);
    }
    Store.changed();
    Store.select(ids);
    toast(t('msg.detached'));
  },
  async freezeFrame() {
    const tt = Player.time;
    const c = Store.selectedClips().find(x => x.kind === 'video' && tt >= x.start && tt < clipEnd(x))
      || Store.project.clips.filter(x => x.kind === 'video' && !Store.isLocked(x) && tt >= x.start && tt < clipEnd(x)).sort((a, b) => Store.project.tracks.findIndex(q => q.id === a.trackId) - Store.project.tracks.findIndex(q => q.id === b.trackId))[0];
    if (!c) return toast(t('msg.selectClip'));
    const rec = Player.elFor(c);
    if (!rec || rec.el.readyState < 2) return;
    Player.pause();
    Player.seek(tt);
    await new Promise(r => setTimeout(r, 250));
    const v = rec.el;
    const cv = document.createElement('canvas');
    cv.width = v.videoWidth; cv.height = v.videoHeight;
    cv.getContext('2d').drawImage(v, 0, 0);
    const p = await window.api.tempPath('freeze', 'png');
    await window.api.writeDataUrl(p, cv.toDataURL('image/png'));
    const m = { id: uid('m'), path: p, name: 'Freeze ' + fmtTime(tt, 30, true) + '.png', type: 'image', duration: 5, width: v.videoWidth, height: v.videoHeight, hasAudio: false, hasVideo: true, fps: 30 };
    Store.checkpoint();
    Store.project.media.push(m);
    const right = splitClip(c, tt);
    const fd = 2;
    for (const o of Store.project.clips) if (o.trackId === c.trackId && o.start >= tt - 0.001 && o !== c) o.start = round3(o.start + fd);
    // also shift detached audio etc. on other tracks? keep others intact
    const img = makeClip('image', c.trackId, tt, m, { out: fd, fx: JSON.parse(JSON.stringify(c.fx)), transform: JSON.parse(JSON.stringify(c.transform)) });
    Store.project.clips.push(img);
    Store.changed({ media: true });
    MediaLib.prepare(m);
    Store.select([img.id]);
    toast(t('msg.freeze'));
  },
  async snapshot() {
    const url = Player.snapshotDataUrl();
    const def = (this.settings.exportDir || this.info.videosDir) + '\\frame_' + fmtTime(Player.time).replace(/[:.]/g, '-') + '.png';
    const p = await window.api.saveDialog({ defaultPath: def, filters: [{ name: 'PNG', extensions: ['png'] }] });
    if (!p) return;
    await window.api.writeDataUrl(p, url);
    toast(t('msg.frameSaved'));
  },

  addText(presetKey, time, trackId) {
    const pr = TEXT_PRESETS[presetKey] || TEXT_PRESETS.title;
    let tr = trackId ? Store.getTrack(trackId) : null;
    if (!tr || tr.type !== 'video' || tr.locked) tr = Store.project.tracks.find(x => x.type === 'video' && !x.locked);
    if (!tr) return toast(t('msg.trackLocked'), true);
    Store.checkpoint();
    const c = makeClip('text', tr.id, time ?? Player.time, null);
    const { _x, _y, ...txt } = pr;
    Object.assign(c.text, txt);
    c.transform.x = _x || 0; c.transform.y = _y || 0;
    c.name = t('text.' + presetKey);
    Store.project.clips.push(c);
    resolveOverlaps([c]);
    Store.changed();
    Store.select([c.id]);
  },
  applyFx(key) {
    const sel = Store.selectedClips().filter(c => c.kind === 'video' || c.kind === 'image');
    if (!sel.length) return toast(t('msg.selectClip'));
    Store.checkpoint();
    for (const c of sel) c.fx = Object.assign(DEFAULT_FX(), FX_PRESETS[key]);
    Store.changed();
  },

  matchProjectTo(m) {
    const s = Store.project.settings;
    s.width = Math.max(2, Math.round(m.width / 2) * 2);
    s.height = Math.max(2, Math.round(m.height / 2) * 2);
    s.fps = clamp(Math.round((m.fps || 30) * 1000) / 1000, 1, 120);
    Player.resize();
    this.updateRes();
  },

  // ---------------------------------------------------------------- media panel
  renderMedia() {
    const list = document.getElementById('mediaList');
    const media = Store.project.media;
    document.getElementById('mediaEmpty').classList.toggle('hidden', media.length > 0);
    list.innerHTML = '';
    for (const m of media) {
      const c = MediaLib.cache[m.id] || {};
      const it = document.createElement('div');
      it.className = 'media-item';
      it.draggable = true;
      const thumbCls = m.type === 'audio' ? 'media-thumb audio' : 'media-thumb';
      const bg = c.poster ? `style="background-image:url(${c.poster})"` : '';
      const status = { loading: t('media.loading'), proxy: t('media.proxy'), missing: t('media.missing'), error: '⚠' }[c.status];
      it.innerHTML = `<div class="${thumbCls}" ${bg}>${c.poster ? '' : icon(m.type === 'audio' ? 'music' : m.type === 'image' ? 'image' : 'video')}
        <span class="media-badge">${icon(m.type === 'audio' ? 'music' : m.type === 'image' ? 'image' : 'video')}</span>
        ${m.type !== 'image' ? `<span class="media-dur">${fmtTime(m.duration, 30, true)}</span>` : ''}
        ${status && c.status !== 'ready' ? `<div class="media-status">${status}</div>` : ''}</div>
        <div class="media-name" title="${escapeHtml(m.path)}">${escapeHtml(m.name)}</div>
        <button class="media-add" title="${t('media.addToTimeline')}">${icon('plus')}</button>`;
      it.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/vc-media', m.id); e.dataTransfer.effectAllowed = 'copy'; });
      it.addEventListener('dblclick', () => Timeline.addMediaClip(m, null));
      it.querySelector('.media-add').addEventListener('click', (e) => { e.stopPropagation(); Timeline.addMediaClip(m, null); });
      it.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.showCtx(e.clientX, e.clientY, [
          { label: t('media.addToTimeline'), fn: () => Timeline.addMediaClip(m, null) },
          { label: t('ctx.reveal'), fn: () => window.api.showItem(m.path) },
          '-',
          { label: t('media.remove'), fn: () => { if (Store.project.clips.some(x => x.mediaId === m.id && Store.isLocked(x))) return toast(t('msg.trackLocked'), true); Store.checkpoint(); Store.project.clips = Store.project.clips.filter(x => x.mediaId !== m.id); Store.project.media = Store.project.media.filter(x => x !== m); Store.changed({ media: true }); } }
        ]);
      });
      list.appendChild(it);
    }
  },
  renderTextPresets() {
    const el = document.getElementById('textPresets');
    el.innerHTML = '';
    for (const key of Object.keys(TEXT_PRESETS)) {
      const p = TEXT_PRESETS[key];
      const d = document.createElement('div');
      d.className = 'text-preset';
      d.draggable = true;
      const style = `font-family:'${p.font || 'Segoe UI'}';font-weight:${p.bold ? 700 : 400};font-size:${Math.max(11, Math.min(26, p.size / 7))}px;color:${p.color || '#fff'};${p.bgOn ? `background:${p.bg};padding:3px 8px;border-radius:4px;` : ''}${p.outline ? '-webkit-text-stroke:1px #000;' : ''}`;
      d.innerHTML = `<span style="${style}">${t('text.' + key)}</span>`;
      d.title = t('text.add');
      d.addEventListener('click', () => this.addText(key));
      d.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/vc-text', key));
      el.appendChild(d);
    }
  },
  renderFx() {
    const el = document.getElementById('fxGrid');
    el.innerHTML = '';
    for (const key of Object.keys(FX_PRESETS)) {
      const d = document.createElement('div');
      d.className = 'fx-item';
      const p = FX_PRESETS[key];
      d.innerHTML = `<div class="fx-prev" style="filter:${FX_CSS(p)}${p.pixelate ? ';image-rendering:pixelated' : ''}"></div><div class="fx-name">${t('fx.' + key)}</div>`;
      d.addEventListener('click', () => this.applyFx(key));
      el.appendChild(d);
    }
  },

  // ---------------------------------------------------------------- status updates
  updateTime() {
    const fps = Store.project.settings.fps;
    document.getElementById('timeCur').textContent = fmtTime(Player.time, fps);
    document.getElementById('timeDur').textContent = fmtTime(Store.duration(), fps);
  },
  updatePlayBtn() {
    document.getElementById('playBtn').innerHTML = icon(Player.playing ? 'pause' : 'play');
  },
  updateTitle() {
    const name = Store.filePath ? Store.filePath.split(/[\\/]/).pop().replace(/\.vcut$/i, '') : t('app.untitled');
    document.getElementById('projectTitle').innerHTML = escapeHtml(name) + (Store.dirty ? ' <span class="dirty">●</span>' : '');
    document.title = (Store.dirty ? '• ' : '') + name + ' — VideoCut';
  },
  updateRes() {
    const s = Store.project.settings;
    document.getElementById('projectRes').textContent = `${s.width}×${s.height} · ${Math.round(s.fps * 100) / 100}fps`;
  },
  updateRange(r) {
    const min = parseFloat(r.min || 0), max = parseFloat(r.max || 100), v = parseFloat(r.value);
    r.style.setProperty('--pct', ((v - min) / (max - min) * 100) + '%');
  },

  // ---------------------------------------------------------------- project files
  serialize() {
    const p = Store.project;
    return JSON.stringify({ app: 'VideoCut', ...p }, null, 1);
  },
  async saveProject(as) {
    let p = Store.filePath;
    if (!p || as) {
      p = await window.api.saveDialog({ defaultPath: (this.settings.exportDir || this.info.videosDir) + '\\' + (Store.filePath ? Store.filePath.split(/[\\/]/).pop() : 'projekt.vcut'), filters: [{ name: 'VideoCut', extensions: ['vcut'] }] });
      if (!p) return false;
    }
    await window.api.writeText(p, this.serialize());
    Store.filePath = p;
    Store.setDirty(false);
    window.api.writeText(this.autosavePath, '');
    toast(t('msg.saved'));
    return true;
  },
  async openProject(p, skipConfirm) {
    if (!skipConfirm && Store.dirty && !(await this.confirmDiscard())) return;
    try {
      const j = JSON.parse(await window.api.readText(p));
      this.loadProjectData(j, p);
      toast(t('msg.opened'));
    } catch (e) { toast('Error: ' + e.message, true); }
  },
  loadProjectData(j, filePath) {
    const proj = newProject();
    proj.settings = Object.assign(proj.settings, j.settings || {});
    proj.media = j.media || [];
    proj.tracks = j.tracks && j.tracks.length ? j.tracks : proj.tracks;
    proj.clips = (j.clips || []).map(c => Object.assign(makeClip(c.kind, c.trackId, c.start, null), c, { fx: Object.assign(DEFAULT_FX(), c.fx), transform: Object.assign(DEFAULT_TRANSFORM(), c.transform) }));
    proj.markers = j.markers || [];
    for (const id in Player.els) Player.dropEl(id);
    MediaLib.cache = {};
    Player.time = 0;
    Store.load(proj, filePath);
    Player.resize();
    this.updateRes();
    this.updateTitle();
    let missing = 0;
    for (const m of proj.media) MediaLib.prepare(m).then(() => { if (MediaLib.cache[m.id].status === 'missing') { missing++; toast(t('msg.missingMedia', { n: missing }), true); } });
    setTimeout(() => Timeline.zoomFit(), 50);
  },
  async confirmDiscard() {
    if (!Store.dirty) return true;
    const r = await window.api.confirm({ message: t('msg.unsaved'), buttons: [t('msg.save'), t('msg.dontSave'), t('msg.cancel')] });
    if (r === 0) return await this.saveProject(false);
    return r === 1;
  },
  async requestClose() {
    if (await this.confirmDiscard()) {
      await window.api.writeText(this.autosavePath, '');
      window.api.closeConfirmed();
    }
  },
  autosave() {
    if (!this.settings.autosave || !Store.dirty || !Store.project.clips.length) return;
    window.api.writeText(this.autosavePath, JSON.stringify({ filePath: Store.filePath, project: JSON.parse(this.serialize()) }));
  },

  // ---------------------------------------------------------------- settings / theme
  applyTheme() {
    document.documentElement.dataset.theme = this.settings.theme;
    document.documentElement.style.setProperty('--accent', this.settings.accent);
    document.documentElement.lang = this.settings.lang;
  },
  applyLayout() {
    const r = document.documentElement.style;
    r.setProperty('--left-w', this.settings.leftW + 'px');
    r.setProperty('--right-w', this.settings.rightW + 'px');
    r.setProperty('--tl-h', this.settings.tlH + 'px');
  },
  async saveSettings() {
    const res = await window.api.saveSettings(this.settings);
    if (res) { this.info.ffmpeg = res.ffmpeg; this.info.ffprobe = res.ffprobe; }
  },
  relabel() {
    LANG = this.settings.lang;
    applyI18n();
    this.renderMedia(); this.renderTextPresets(); this.renderFx();
    Timeline.render(); Inspector.render(); this.updateTitle();
  },

  // ---------------------------------------------------------------- modals
  openModal(html, onBind) {
    const layer = document.getElementById('modalLayer');
    const m = document.getElementById('modal');
    m.innerHTML = html;
    layer.classList.remove('hidden');
    m.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => this.closeModal()));
    m.querySelectorAll('input[type=range]').forEach(r => this.updateRange(r));
    layer.onmousedown = (e) => { if (e.target === layer && !this.modalLocked) this.closeModal(); };
    if (onBind) onBind(m);
  },
  closeModal() { if (this.modalLocked) return; document.getElementById('modalLayer').classList.add('hidden'); document.getElementById('modal').innerHTML = ''; },
  head(title) { return `<div class="modal-head">${title}<button class="tl-btn x" data-close>${icon('x')}</button></div>`; },

  showSettings() {
    const s = this.settings;
    const seg = (key, opts) => `<div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${s[key] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    this.openModal(`${this.head(t('set.title'))}
      <div class="modal-body">
        <div class="field"><label>${t('set.language')}</label>${seg('lang', [['pl', 'Polski'], ['en', 'English']])}</div>
        <div class="field"><label>${t('set.theme')}</label>${seg('theme', [['dark', t('set.dark')], ['midnight', t('set.midnight')], ['light', t('set.light')]])}</div>
        <div class="field"><label>${t('set.accent')}</label><div class="accent-swatches">${ACCENTS.map(a => `<div class="swatch ${s.accent === a ? 'on' : ''}" data-acc="${a}" style="background:${a}"></div>`).join('')}</div></div>
        <div class="field"><label>${t('set.previewQuality')}</label>${seg('previewQuality', [['full', t('set.full')], ['half', t('set.half')], ['quarter', t('set.quarter')]])}</div>
        <div class="field">
          <label class="chk"><input type="checkbox" data-chk="thumbs" ${s.thumbs ? 'checked' : ''}>${t('set.thumbs')}</label>
          <label class="chk"><input type="checkbox" data-chk="waveforms" ${s.waveforms ? 'checked' : ''}>${t('set.waveforms')}</label>
          <label class="chk"><input type="checkbox" data-chk="autosave" ${s.autosave ? 'checked' : ''}>${t('set.autosave')}</label>
        </div>
        <div class="field"><label>${t('set.defaultImageDur')}</label><input class="inp" type="number" min="0.5" max="120" step="0.5" id="setImgDur" value="${s.defaultImageDur}" style="width:120px"></div>
        <div class="field"><label>${t('set.exportDir')}</label><div class="field-row"><input class="inp" id="setExportDir" value="${escapeHtml(s.exportDir || this.info.videosDir)}"><button class="btn" id="setBrowseExp">${t('set.browse')}</button></div></div>
        <div class="field"><label>${t('set.ffmpeg')}</label><div class="field-row"><input class="inp" id="setFfmpeg" value="${escapeHtml(s.ffmpegDir || '')}"><button class="btn" id="setBrowseFf">${t('set.browse')}</button></div>
          <div id="ffStatus">${this.info.ffmpeg ? `<span class="ok-text">${t('set.ffmpegFound')} ${escapeHtml(this.info.ffmpeg)}</span>` : `<span class="err-text">${t('set.ffmpegMissing')}</span>`}</div></div>
        <div class="field about"><label>${t('set.about')}</label>
          <div class="field-row"><span>VideoCut ${this.info.version}</span><span class="about-by">${t('set.author')}: Exoriem</span></div>
          <a href="#" id="setAuthor" class="about-link">${icon('github')}<span>github.com/Exoriem</span></a></div>
      </div>
      <div class="modal-foot"><button class="btn primary" data-close>${t('set.close')}</button></div>`, (m) => {
      m.querySelectorAll('[data-seg]').forEach(sg => sg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        sg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        const key = sg.dataset.seg;
        s[key] = b.dataset.v;
        if (key === 'lang') { this.relabel(); this.showSettings(); }
        if (key === 'theme') { this.applyTheme(); Timeline.drawRuler(); }
        if (key === 'previewQuality') Player.resize();
        this.saveSettings();
      })));
      m.querySelectorAll('[data-acc]').forEach(sw => sw.addEventListener('click', () => {
        s.accent = sw.dataset.acc; this.applyTheme();
        m.querySelectorAll('[data-acc]').forEach(x => x.classList.toggle('on', x === sw));
        this.saveSettings();
      }));
      m.querySelectorAll('[data-chk]').forEach(ch => ch.addEventListener('change', () => { s[ch.dataset.chk] = ch.checked; this.saveSettings(); Timeline.queueVisuals(); }));
      m.querySelector('#setImgDur').addEventListener('change', (e) => { s.defaultImageDur = clamp(parseFloat(e.target.value) || 5, 0.5, 120); this.saveSettings(); });
      m.querySelector('#setExportDir').addEventListener('change', (e) => { s.exportDir = e.target.value; this.saveSettings(); });
      m.querySelector('#setBrowseExp').addEventListener('click', async () => { const d = await window.api.folderDialog(); if (d) { s.exportDir = d; m.querySelector('#setExportDir').value = d; this.saveSettings(); } });
      m.querySelector('#setAuthor').addEventListener('click', (e) => { e.preventDefault(); window.api.openAuthor(); });
      const ffUpdate = async () => {
        await this.saveSettings();
        m.querySelector('#ffStatus').innerHTML = this.info.ffmpeg ? `<span class="ok-text">${t('set.ffmpegFound')} ${escapeHtml(this.info.ffmpeg)}</span>` : `<span class="err-text">${t('set.ffmpegMissing')}</span>`;
      };
      m.querySelector('#setFfmpeg').addEventListener('change', (e) => { s.ffmpegDir = e.target.value; ffUpdate(); });
      m.querySelector('#setBrowseFf').addEventListener('click', async () => { const d = await window.api.folderDialog(); if (d) { s.ffmpegDir = d; m.querySelector('#setFfmpeg').value = d; ffUpdate(); } });
      m.querySelectorAll('input.inp').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
    });
  },

  showProject() {
    const s = Store.project.settings;
    const presets = [
      ['1920x1080', '16:9 Full HD'], ['1280x720', '16:9 HD'], ['3840x2160', '16:9 4K'],
      ['1080x1920', '9:16 TikTok/Reels'], ['1080x1080', '1:1 Instagram'], ['1080x1350', '4:5 Instagram'],
      ['1440x1080', '4:3'], ['2560x1080', '21:9'], ['custom', t('proj.custom')]
    ];
    const cur = `${s.width}x${s.height}`;
    const isPreset = presets.some(p => p[0] === cur);
    let selRes = isPreset ? cur : 'custom';
    const card = ([v, l]) => {
      let shape = '';
      if (v !== 'custom') { const [w, h] = v.split('x').map(Number); const k = 28 / Math.max(w, h); shape = `<div class="shape" style="width:${w * k}px;height:${h * k}px"></div>`; }
      else shape = `<div class="shape" style="width:24px;height:18px;border-style:dashed"></div>`;
      return `<div class="res-card ${selRes === v ? 'on' : ''}" data-res="${v}">${shape}<b>${v === 'custom' ? l : v.replace('x', '×')}</b><span>${v === 'custom' ? '' : l}</span></div>`;
    };
    this.openModal(`${this.head(t('proj.title'))}
      <div class="modal-body">
        <div class="field"><label>${t('proj.resolution')}</label><div class="res-grid">${presets.map(card).join('')}</div></div>
        <div class="field-row" id="customRes" style="${selRes === 'custom' ? '' : 'display:none'}">
          <div class="field"><label>${t('proj.width')}</label><input class="inp" type="number" id="pw" value="${s.width}" step="2"></div>
          <div class="field"><label>${t('proj.height')}</label><input class="inp" type="number" id="ph" value="${s.height}" step="2"></div>
        </div>
        <div class="field-row">
          <div class="field" style="flex:1"><label>${t('proj.fps')}</label><select id="pfps">${[23.976, 24, 25, 29.97, 30, 50, 59.94, 60].map(f => `<option ${Math.abs(f - s.fps) < 0.01 ? 'selected' : ''}>${f}</option>`).join('')}${[23.976, 24, 25, 29.97, 30, 50, 59.94, 60].some(f => Math.abs(f - s.fps) < 0.01) ? '' : `<option selected>${s.fps}</option>`}</select></div>
          <div class="field"><label>${t('proj.bg')}</label><input type="color" id="pbg" value="${s.bg}"></div>
        </div>
      </div>
      <div class="modal-foot"><button class="btn" data-close>${t('proj.cancel')}</button><button class="btn primary" id="pApply">${t('proj.apply')}</button></div>`, (m) => {
      m.querySelectorAll('[data-res]').forEach(c => c.addEventListener('click', () => {
        selRes = c.dataset.res;
        m.querySelectorAll('[data-res]').forEach(x => x.classList.toggle('on', x === c));
        m.querySelector('#customRes').style.display = selRes === 'custom' ? '' : 'none';
      }));
      m.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => e.stopPropagation()));
      m.querySelector('#pApply').addEventListener('click', () => {
        let w, h;
        if (selRes === 'custom') { w = parseInt(m.querySelector('#pw').value, 10); h = parseInt(m.querySelector('#ph').value, 10); }
        else [w, h] = selRes.split('x').map(Number);
        Store.checkpoint();
        s.width = clamp(Math.round((w || 1920) / 2) * 2, 16, 7680);
        s.height = clamp(Math.round((h || 1080) / 2) * 2, 16, 7680);
        s.fps = parseFloat(m.querySelector('#pfps').value) || 30;
        s.bg = m.querySelector('#pbg').value;
        Player.resize();
        this.updateRes();
        Store.changed();
        this.closeModal();
      });
    });
  },

  showHelp() {
    const rows = t('help.list').split(';').map(r => r.split('|')).map(([k, d]) => `<kbd>${k}</kbd><span>${d}</span>`).join('');
    this.openModal(`${this.head(t('help.title'))}<div class="modal-body"><div class="keys">${rows}</div></div>`);
  },

  showExport() {
    if (!Store.project.clips.length) return toast(t('exp.empty'), true);
    if (!this.info.ffmpeg) return toast(t('exp.noFfmpeg'), true);
    const P = Store.project.settings;
    const e = Object.assign({ format: 'mp4', height: 0, fps: 0, quality: 'high', speed: 'balanced', range: 'all' }, this.settings.export);
    const hasRange = Store.project.markers.length >= 2;
    if (!hasRange) e.range = 'all';
    const seg = (key, opts) => `<div class="seg" data-eseg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(e[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    this.openModal(`${this.head(icon('export') + ' ' + t('exp.title'))}
      <div class="modal-body" id="expForm">
        <div class="field"><label>${t('exp.format')}</label><select id="eFormat">${Object.entries(FORMATS).map(([k, f]) => `<option value="${k}" ${e.format === k ? 'selected' : ''}>${f.label}${f.video ? '' : ' (' + t('exp.audioOnly') + ')'}</option>`).join('')}</select></div>
        <div class="field-row" id="eVideoOpts">
          <div class="field" style="flex:1"><label>${t('exp.resolution')}</label><select id="eRes">
            <option value="0">${t('exp.project')} (${P.width}×${P.height})</option>
            ${[2160, 1440, 1080, 720, 480, 360].map(h => `<option value="${h}" ${e.height === h ? 'selected' : ''}>${Math.round(P.width * h / P.height / 2) * 2}×${h}</option>`).join('')}
          </select></div>
          <div class="field" style="flex:1"><label>${t('exp.fps')}</label><select id="eFps"><option value="0">${t('exp.project')} (${P.fps})</option>${[24, 25, 30, 50, 60].map(f => `<option value="${f}" ${e.fps === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>${t('exp.quality')}</label>${seg('quality', [['high', t('exp.high')], ['medium', t('exp.medium')], ['low', t('exp.low')]])}</div>
        <div class="field" id="eSpeedF"><label>${t('exp.speed')}</label>${seg('speed', [['fast', t('exp.fast')], ['balanced', t('exp.balanced')], ['best', t('exp.best')]])}</div>
        ${hasRange ? `<div class="field"><label>${t('exp.range')}</label>${seg('range', [['all', t('exp.all')], ['markers', t('exp.markers')]])}</div>` : ''}
      </div>
      <div class="modal-body hidden" id="expProgress">
        <div id="expStatus">${t('exp.rendering')}</div>
        <div class="progress"><div id="expBar"></div></div>
        <div class="ins-info" id="expPct">0%</div>
      </div>
      <div class="modal-foot" id="expFoot"><button class="btn" data-close>${t('exp.cancel')}</button><button class="btn primary" id="eGo">${icon('export')} ${t('exp.start')}</button></div>`, (m) => {
      const updVis = () => { const f = FORMATS[m.querySelector('#eFormat').value]; m.querySelector('#eVideoOpts').style.display = f.video ? '' : 'none'; m.querySelector('#eSpeedF').style.display = f.video && m.querySelector('#eFormat').value !== 'gif' ? '' : 'none'; };
      m.querySelector('#eFormat').addEventListener('change', updVis); updVis();
      m.querySelectorAll('[data-eseg]').forEach(sg => sg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        sg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); e[sg.dataset.eseg] = b.dataset.v;
      })));
      m.querySelector('#eGo').addEventListener('click', async () => {
        e.format = m.querySelector('#eFormat').value;
        e.height = parseInt(m.querySelector('#eRes').value, 10);
        e.fps = parseFloat(m.querySelector('#eFps').value);
        this.settings.export = { ...e }; this.saveSettings();
        const fmt = FORMATS[e.format];
        const baseName = Store.filePath ? Store.filePath.split(/[\\/]/).pop().replace(/\.vcut$/i, '') : 'VideoCut_' + new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
        const out = await window.api.saveDialog({ defaultPath: (this.settings.exportDir || this.info.videosDir) + '\\' + baseName + '.' + fmt.ext, filters: [{ name: fmt.label, extensions: [fmt.ext] }] });
        if (!out) return;
        this.runExport(m, { ...e, output: out, rangeStart: e.range === 'markers' ? Store.project.markers[0].t : 0, rangeEnd: e.range === 'markers' ? Store.project.markers[Store.project.markers.length - 1].t : 0 });
      });
    });
  },

  async runExport(m, opts) {
    Player.pause();
    m.querySelector('#expForm').classList.add('hidden');
    m.querySelector('#expProgress').classList.remove('hidden');
    const foot = m.querySelector('#expFoot');
    const jobId = uid('exp');
    foot.innerHTML = `<button class="btn danger" id="eCancel">${t('exp.cancel')}</button>`;
    foot.querySelector('#eCancel').addEventListener('click', () => window.api.cancelFfmpeg(jobId));
    this.modalLocked = true;
    const bar = m.querySelector('#expBar'), pct = m.querySelector('#expPct');
    const t0 = Date.now();
    this.onProgress = (d) => {
      if (d.id !== jobId) return;
      bar.style.width = (d.progress * 100).toFixed(1) + '%';
      const el = (Date.now() - t0) / 1000;
      const eta = d.progress > 0.02 ? el / d.progress - el : 0;
      pct.textContent = `${(d.progress * 100).toFixed(1)}%` + (eta ? ` · ~${fmtTime(eta, 30, true)}` : '');
    };
    let res;
    try {
      const job = await Exporter.build(opts);
      console.log('ffmpeg', job.args);
      res = await window.api.runFfmpeg({ id: jobId, args: job.args, duration: job.duration });
    } catch (err) { res = { ok: false, error: String(err && err.stack || err) }; }
    this.onProgress = null;
    this.modalLocked = false;
    const st = m.querySelector('#expStatus');
    if (res.ok) {
      bar.style.width = '100%'; pct.textContent = fmtTime((Date.now() - t0) / 1000, 30, true);
      st.innerHTML = `<span class="ok-text">${icon('check')} ${t('exp.done')}</span><div class="ins-info">${escapeHtml(opts.output)}</div>`;
      foot.innerHTML = `<button class="btn" id="eShow">${icon('folder')} ${t('exp.open')}</button><button class="btn" id="ePlay">${icon('play')} ${t('exp.play')}</button><button class="btn primary" data-close>${t('set.close')}</button>`;
      foot.querySelector('#eShow').addEventListener('click', () => window.api.showItem(opts.output));
      foot.querySelector('#ePlay').addEventListener('click', () => window.api.openPath(opts.output));
    } else {
      st.innerHTML = res.cancelled ? `<span>${t('exp.cancelled')}</span>` : `<span class="err-text">${t('exp.failed')}</span><details><summary class="ins-info">${t('exp.details')}</summary><pre class="log">${escapeHtml(res.error || '')}</pre></details>`;
      foot.innerHTML = `<button class="btn primary" data-close>${t('set.close')}</button>`;
    }
    foot.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => this.closeModal()));
  },

  // ---------------------------------------------------------------- context menu
  showCtx(x, y, items) {
    const el = document.getElementById('ctxMenu');
    el.innerHTML = '';
    for (const it of items) {
      if (it === '-') { el.appendChild(document.createElement('hr')); continue; }
      const b = document.createElement('button');
      b.innerHTML = `<span>${escapeHtml(it.label)}</span>${it.k ? `<span class="k">${it.k}</span>` : ''}`;
      b.addEventListener('click', () => { this.hideCtx(); it.fn(); });
      el.appendChild(b);
    }
    el.classList.remove('hidden');
    const r = el.getBoundingClientRect();
    el.style.left = Math.min(x, window.innerWidth - r.width - 6) + 'px';
    el.style.top = Math.min(y, window.innerHeight - r.height - 6) + 'px';
  },
  hideCtx() { document.getElementById('ctxMenu').classList.add('hidden'); }
};

function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.innerHTML = (err ? icon('warning') : '') + `<span>${escapeHtml(msg)}</span>`;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, err ? 4500 : 2200);
}

window.addEventListener('DOMContentLoaded', () => App.init().catch(e => { console.error(e); setTimeout(() => alert('Init error: ' + e.message), 300); }).finally(() => window.api.ready()));
