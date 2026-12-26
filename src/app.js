// App glue: interface, commands' implementation, dialogs, project files
const TEXT_PRESETS = {
  title: { size: 130, bold: true, shadow: true },
  subtitle: { size: 54, bold: true, bgOn: true, bg: '#2d7ff0', bgOpacity: 0.9, shadow: false, _y: 0.33, _x: -0.22, align: 'left' },
  caption: { size: 46, bold: false, bgOn: true, bg: '#000000', bgOpacity: 0.65, shadow: false, _y: 0.4 },
  big: { size: 220, bold: true, font: 'Impact', outline: 6, color: '#ffd34d', shadow: true }
};
const ACCENTS = ['#4096f3', '#7c5cff', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#ec4899'];
const LAYOUT = { srcW: 0.46, sideW: 330, prjW: 400, botH: 0.45 };
const DEFAULT_SETTINGS = { v: 2, lang: 'pl', theme: 'dark', accent: '#4096f3', previewQuality: 'half', thumbs: true, waveforms: true, bands: true, autosave: true, ffmpegDir: '', projectDir: '', exportDir: '', defaultImageDur: 5, transDur: 1, defVideoTrans: 'dissolve', defAudioTrans: 'constPower', monitorVol: 1, iconSize: 110, prjView: 'icon', workspace: 'editing', keys: {}, layout: { ...LAYOUT }, export: {} };
const WS_DEF = { editing: { source: 'source', project: 'project', side: null }, color: { source: 'scopes', project: 'project', side: 'lumetri' }, effects: { source: 'controls', project: 'effects', side: 'lumetri' }, audio: { source: 'mixer', project: 'project', side: 'sound' }, graphics: { source: 'controls', project: 'project', side: 'graphics' } };
const PANEL_FRAME = { source: 'frSource', controls: 'frSource', mixer: 'frSource', scopes: 'frSource', program: 'frProgram', lumetri: 'frSide', graphics: 'frSide', sound: 'frSide', project: 'frProject', effects: 'frProject', markers: 'frProject', history: 'frProject', info: 'frProject', timeline: 'frTimeline' };
const byId = (id) => document.getElementById(id);

const App = {
  info: null, settings: { ...DEFAULT_SETTINGS }, focus: 'timeline', picker: null,

  async init() {
    this.info = await window.api.info();
    const saved = await window.api.loadSettings();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved);
    if ((saved.v || 1) < 2) { // settings of the 1.x interface
      if (saved.accent === '#7c5cff') this.settings.accent = DEFAULT_SETTINGS.accent;
      for (const k of ['leftW', 'rightW', 'tlH']) delete this.settings[k];
      this.settings.v = 2;
    }
    this.settings.layout = { ...LAYOUT, ...this.settings.layout };
    LANG = this.settings.lang;
    this.applyTheme();
    hydrateIcons();
    Store.project = newProject(); // everything below may read the project

    Player.init(); this.buildTools(); Timeline.init(); Panels.init(); Monitor.init(); Overlay.init(); Cursors.init();
    Store.on('change', (o) => {
      Timeline.render(); Player.gc();
      if (o.seq) { Player.resize(); this.updateRes(); this.renderSeqTabs(); }
      if (!Player.playing) { Player.sync(false); Player.render(); }
      this.updateTime(); Panels.renderMarkers(); Panels.renderMixer(); this.drawPrgMarks();
      if (o.full || o.media || o.seq) Panels.renderProject();
    });
    Store.on('selection', () => { Overlay.draw(); Timeline.markSelection(); Panels.renderInfo(); this.updateStatus(); });
    Store.on('history', () => Panels.renderHistory());
    Store.on('dirty', () => this.updateTitle());
    const later = () => { clearTimeout(this._mt); this._mt = setTimeout(() => Panels.renderProject(), 60); Timeline.queueVisuals(); }; // many files report at once
    Store.on('media-status', later);
    Store.on('media-thumbs', later);
    Inspector.init();
    this.bindUI(); this.setWorkspace(this.settings.workspace, true); this.relabel(); this.applyLayout();
    Store.emit('change', { full: true, seq: true }); this.updateTitle();

    window.api.onProgress(d => this.onProgress && this.onProgress(d));
    window.api.onRequestClose(() => this.requestClose());
    window.api.onOpenFile(f => ExportView.busy ? ExportView.note(L('Projekt otworzysz po zakończeniu eksportu.', 'You can open a project after the export ends.')) : this.openProject(f));
    if (!this.info.ffmpeg) toast(t('set.ffmpegMissing'), true);
    this.autosavePath = this.info.tempDir + '\\autosave.vcut';
    if (this.info.argvFile) this.openProject(this.info.argvFile).then(() => { if (!Store.filePath) Start.show(); });
    else Start.show();
    if (!this.info.argvFile && await window.api.exists(this.autosavePath)) {
      const txt = await window.api.readText(this.autosavePath);
      if (txt && txt.length > 10) {
        const r = await window.api.confirm({ message: t('msg.recover'), buttons: [t('msg.recoverYes'), t('msg.recoverNo')] });
        if (r === 0) { try { const j = JSON.parse(txt); this.loadProjectData(j.project, j.filePath); Store.setDirty(true); } catch {} } else window.api.writeText(this.autosavePath, '');
      }
    }
    setInterval(() => this.autosave(), 120000);
  },

  // ---------------------------------------------------------------- interface
  bindUI() {
    document.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('click', () => { const f = b.closest('[data-focus]'); if (f) this.setFocus(f.dataset.focus); this.cmd(b.dataset.cmd); }));
    document.querySelectorAll('.tab[data-panel]').forEach(b => b.addEventListener('mousedown', () => this.showPanel(b.dataset.panel)));
    document.querySelectorAll('.tab[data-panel]').forEach(b => b.addEventListener('dblclick', () => this.maximizePanel()));
    document.querySelectorAll('[data-frame]').forEach(f => f.addEventListener('mousedown', () => { const p = f.querySelector('.pane.active'); this.setFocus(p ? p.dataset.pane === 'controls' ? 'controls' : p.dataset.pane : 'timeline', f); }, true));
    byId('sideClose').addEventListener('click', () => { this.side = null; this.applyPanels(); });
    document.querySelector('[data-mode=edit]').addEventListener('click', () => ExportView.close());
    const vol = byId('previewVolume'); vol.value = this.settings.monitorVol; this.updateRange(vol);
    vol.addEventListener('input', () => { this.updateRange(vol); this.settings.monitorVol = +vol.value; if (Player.monitor) Player.monitor.gain.value = +vol.value; if (Monitor.el && Monitor.el.pause) Monitor.el.volume = +vol.value; });
    vol.addEventListener('change', () => this.saveSettings());
    byId('zoomSlider').addEventListener('input', (e) => Timeline.zoomFromSlider(+e.target.value));
    byId('ddZoom').addEventListener('click', (e) => this.menuAt(e, this.zoomMenu())); byId('ddQual').addEventListener('click', (e) => this.menuAt(e, this.qualityMenu()));
    const tog = (k, pl, en) => ({ label: L(pl, en), chk: this.settings[k] !== false, fn: () => { this.settings[k] = this.settings[k] === false; this.saveSettings(); Timeline.queueVisuals(); } });
    byId('tlWrench').addEventListener('click', (e) => this.menuAt(e, [tog('thumbs', 'Pokaż miniatury wideo', 'Show Video Thumbnails'), tog('waveforms', 'Pokaż przebiegi dźwięku', 'Show Audio Waveform'), tog('bands', 'Pokaż linie głośności i krycia', 'Show Keyframe Bands'), '-', 'expandTracks', 'minTracks', '-', 'addVideoTrack', 'addAudioTrack']));
    const go = (x) => { Player.pause(); Player.seek(x); Timeline.updatePlayhead(true); };
    for (const id of ['timeCur', 'tlTC']) this.tcField(byId(id), () => Player.time, go, () => Store.project.settings.fps);
    const bar = byId('prgBar'); bar.addEventListener('mousedown', (e) => { const mv = (q) => { const r = bar.getBoundingClientRect(); go(fq(clamp((q.clientX - r.left) / r.width, 0, 1) * Store.duration())); }, up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; mv(e); addEventListener('mousemove', mv); addEventListener('mouseup', up); });

    const drop = byId('frProject');
    window.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer.types.includes('Files')) (Start.visible ? Start.el : drop).classList.add('drop-over'); });
    window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) { drop.classList.remove('drop-over'); Start.el.classList.remove('drop-over'); } });
    window.addEventListener('drop', async (e) => {
      e.preventDefault(); drop.classList.remove('drop-over'); Start.el.classList.remove('drop-over'); if (!e.dataTransfer.files.length) return;
      const paths = [...e.dataTransfer.files].map(f => window.api.pathForFile(f)).filter(Boolean), proj = paths.find(p => /\.vcut$/i.test(p)); if (proj) return this.openProject(proj);
      const srt = paths.filter(p => /\.srt$/i.test(p)); for (const p of srt) await this.importSrt(p);
      const rest = paths.filter(p => !/\.srt$/i.test(p)); if (rest.length) Start.visible ? Start.importFiles(rest) : MediaLib.importFiles(rest); else if (srt.length) Start.hide();
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('mousedown', (e) => { if (!e.target.closest('.ctx')) this.hideCtx(); });
    window.addEventListener('blur', () => this.hideCtx());
    document.querySelectorAll('.resizer').forEach(r => r.addEventListener('mousedown', (e) => {
      e.preventDefault(); r.classList.add('active'); const k = r.dataset.resize, l = this.settings.layout, l0 = { ...l }, W = byId('rowTop').clientWidth - (this.side ? l.sideW : 0), H = byId('work').clientHeight;
      const mv = (q) => { const dx = q.clientX - e.clientX, dy = q.clientY - e.clientY; if (k === 'srcW') l.srcW = clamp(l0.srcW + dx / W, 0.2, 0.75); if (k === 'sideW') l.sideW = clamp(l0.sideW - dx, 260, 620); if (k === 'prjW') l.prjW = clamp(l0.prjW + dx, 220, 900); if (k === 'botH') l.botH = clamp(l0.botH - dy / H, 0.2, 0.78); this.applyLayout(); };
      const up = () => { r.classList.remove('active'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); this.saveSettings(); Timeline.render(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up);
    }));
    document.addEventListener('fullscreenchange', () => { Player.fitCanvas(); Overlay.draw(); });
  },
  tcField(el, get, set, fps) { // blue timecode: click to type, drag to scrub
    el.addEventListener('mousedown', (e) => {
      if (e.button || el.querySelector('input')) return; e.preventDefault(); const t0 = get(); let moved = false;
      const mv = (q) => { const dx = q.clientX - e.clientX; if (!moved && Math.abs(dx) < 3) return; moved = true; set(Math.max(0, Math.round(t0 * fps() + dx / 2) / fps())); };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (moved) return; const i = document.createElement('input'); i.value = fmtTC(get(), fps()); el.textContent = ''; el.appendChild(i); i.select(); let done = false; const ok = (s) => { if (done) return; done = true; const v = s ? parseTC(i.value, fps(), get()) : null; i.remove(); set(v === null ? get() : v); }; i.addEventListener('keydown', (q) => { q.stopPropagation(); if (q.key === 'Enter') ok(true); if (q.key === 'Escape') ok(false); }); i.addEventListener('blur', () => ok(true)); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
  },
  buildTools() { const el = byId('tools'); el.innerHTML = ''; for (const [k, v] of Object.entries(TOOLS)) { const b = document.createElement('button'); b.className = 'tool'; b.dataset.tool = k; b.innerHTML = icon(v[3]); b.addEventListener('click', () => this.setTool(k)); el.appendChild(b); } },
  setTool(k) { Timeline.tool = k; const at = Cursors.last; Timeline.razorLine(null); document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === k)); if (Timeline.tracksEl) { Timeline.tracksEl.dataset.tool = k; Timeline.tracksEl.style.cursor = Cursors.base(); for (const id in Timeline.clipEls) Timeline.clipEls[id].style.cursor = ''; if (at && at.target.isConnected) (at.target.closest('#tracks') ? Timeline : Overlay).onHover(at); Timeline.queueVisuals(); } },
  setFocus(name, frame) { this.focus = name; const f = frame || byId(PANEL_FRAME[name]); document.querySelectorAll('[data-frame]').forEach(x => x.classList.toggle('focused', x === f)); },
  setMode(m) { document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === m)); byId('wsTabs').classList.toggle('hidden', m === 'export'); }, // workspaces rearrange the editing page only

  // ---------- panels and workspaces
  panels: { frSource: 'source', frProject: 'project' }, side: null,
  panelVisible(k) { const f = PANEL_FRAME[k]; return f === 'frSide' ? this.side === k : f === 'frProgram' || f === 'frTimeline' || this.panels[f] === k; },
  showPanel(k) { const f = PANEL_FRAME[k]; if (f === 'frSide') this.side = k; else if (this.panels[f]) this.panels[f] = k; this.applyPanels(); this.setFocus(k); },
  applyPanels() {
    const on = { ...this.panels, frSide: this.side, frProgram: 'program', frTimeline: 'timeline' };
    for (const f in on) byId(f).querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.dataset.pane === on[f]));
    for (const b of document.querySelectorAll('.tab[data-panel]')) b.classList.toggle('active', on[PANEL_FRAME[b.dataset.panel]] === b.dataset.panel);
    byId('frSide').classList.toggle('hidden', !this.side); byId('sideRes').classList.toggle('hidden', !this.side);
    this.applyLayout(); Inspector.render(); Panels.renderMixer(); Panels.renderHistory(); Panels.renderInfo();
  },
  setWorkspace(k, init) { const w = WS_DEF[k] || WS_DEF.editing; this.settings.workspace = WS_DEF[k] ? k : 'editing'; this.panels = { frSource: w.source, frProject: w.project }; this.side = w.side; this.applyPanels(); this.renderWs(); if (!init) this.saveSettings(); },
  resetLayout() { this.settings.layout = { ...LAYOUT }; document.body.classList.remove('maxed'); this.setWorkspace(this.settings.workspace); },
  renderWs() { const el = byId('wsTabs'); el.innerHTML = ''; for (const [k, v] of Object.entries(WORKSPACES)) { const b = document.createElement('button'); b.textContent = L(v[0], v[1]); b.className = this.settings.workspace === k ? 'active' : ''; b.onclick = () => this.setWorkspace(k); el.appendChild(b); } },
  maximizePanel() { const f = document.querySelector('.frame.focused') || byId('frTimeline'), on = !document.body.classList.contains('maxed'); document.querySelectorAll('.frame.max').forEach(x => x.classList.remove('max')); document.body.classList.toggle('maxed', on); if (on) f.classList.add('max'); byId('rowTop').classList.toggle('off', on && !byId('rowTop').contains(f)); byId('rowBot').classList.toggle('off', on && !byId('rowBot').contains(f)); Player.fitCanvas(); Timeline.render(); },
  renderSeqTabs() { const el = byId('seqTabs'), P = Store.project; el.innerHTML = ''; for (const s of P.seqs) { const b = document.createElement('button'); b.className = 'tab' + (s.id === P.seqId ? ' active' : ''); b.textContent = s.name; b.onmousedown = () => Store.switchSeq(s.id); b.ondblclick = () => Panels.rename(s); el.appendChild(b); } document.querySelector('.tab[data-panel=program]').textContent = L('Program: ', 'Program: ') + Store.seqName(); },
  zoomMenu() { return [[L('Dopasuj', 'Fit'), 'fit'], ...[10, 25, 50, 75, 100, 150, 200, 400].map(v => [v + '%', v / 100])].map(([label, v]) => ({ label, chk: Player.zoom === v, fn: () => { Player.zoom = v; Player.panX = Player.panY = 0; Player.fitCanvas(); this.updateToggles(); } })); },
  qualityMenu() { return [['full', L('Pełna', 'Full')], ['half', '1/2'], ['quarter', '1/4']].map(([k, label]) => ({ label, chk: this.settings.previewQuality === k, fn: () => { this.settings.previewQuality = k; Player.resize(); this.updateToggles(); this.saveSettings(); } })); },
  labelMenu() { return Object.entries(LABELS).map(([k, v]) => ({ label: L(v[1], v[2]), color: v[0], fn: () => this.edit(L('Etykieta', 'Label'), c => { c.label = k; }) })); },
  updateToggles() {
    document.querySelectorAll('[data-cmd]').forEach(b => { const o = CMDS[b.dataset.cmd][4]; if (o && o.chk) b.classList.toggle('active', !!o.chk()); });
    byId('ddZoom').textContent = (Player.zoom === 'fit' ? L('Dopasuj', 'Fit') : Math.round(Player.zoom * 100) + '%') + ' ▾'; byId('ddQual').textContent = { full: L('Pełna', 'Full'), half: '1/2', quarter: '1/4' }[this.settings.previewQuality] + ' ▾';
  },
  relabel() {
    LANG = this.settings.lang; applyI18n(); if (Start.visible) Start.render();
    const lk = (s) => L(...s.split('|'));
    document.querySelectorAll('[data-l]').forEach(e => { e.textContent = lk(e.dataset.l); }); document.querySelectorAll('[data-lt]').forEach(e => { e.title = lk(e.dataset.lt); });
    document.querySelectorAll('[data-cmd]:not([data-mode])').forEach(b => { const k = cmdKeys(b.dataset.cmd)[0]; b.title = cmdName(b.dataset.cmd) + (k ? ' (' + keyLabel(k) + ')' : ''); });
    document.querySelectorAll('.tab[data-panel]').forEach(b => { b.textContent = L(...PANELS[b.dataset.panel]); });
    document.querySelectorAll('.tool').forEach(b => { const v = TOOLS[b.dataset.tool], k = cmdKeys('tool_' + b.dataset.tool)[0]; b.title = L(v[1], v[2]) + (k ? ' (' + k + ')' : ''); });
    byId('prjSearch').placeholder = byId('fxSearch').placeholder = L('Szukaj', 'Search');
    Menus.bar(); this.renderWs(); this.setTool(Timeline.tool); this.updateToggles(); this.renderSeqTabs(); this.updateTitle(); this.updateStatus();
    Panels.renderProject(); Panels.renderEffects(); Panels.renderMarkers(); Panels.renderMixer(); Panels.renderHistory(); Timeline.render(); Inspector.render(); Monitor.show();
  },

  onKey(e) {
    const el = e.target, tag = (el.tagName || '').toLowerCase();
    if (this.capture) return this.capture(e);
    if (['input', 'textarea', 'select'].includes(tag) && !['range', 'checkbox', 'color'].includes(el.type)) { if (e.key === 'Escape') el.blur(); return; }
    if (e.key === 'Escape' && !byId('ctxMenu').classList.contains('hidden')) return this.hideCtx();
    if (e.key === 'Escape' && this.picker) { const f = this.picker; this.picker = null; Inspector.render(); return f && toast(L('Anulowano', 'Cancelled')); }
    if (!byId('modalLayer').classList.contains('hidden')) { if (e.key === 'Escape') this.closeModal(); return; }
    if (!byId('exportView').classList.contains('hidden')) { if (e.key === 'Escape') ExportView.close(); return; }
    const k = keyOf(e); if (!k) return;
    if (Start.visible) { if (e.key === 'Escape') return Start.hide(); const s = Start.KEEP.find(c => cmdKeys(c).includes(k)); if (s) { e.preventDefault(); if (!e.repeat) this.cmd(s); } return; }
    if (this.focus === 'project' && k === 'Delete') { e.preventDefault(); return Panels.deleteSelected(); }
    const id = Object.keys(CMDS).find(c => cmdKeys(c).includes(k));
    if (id) { e.preventDefault(); if (e.repeat && !/Frame|back5|fwd5|nudge|zoom|Edit$|vol/.test(id)) return; this.cmd(id); }
  },
  async cmd(id) {
    const c = CMDS[id]; if (!c) return; if (Start.visible && !Start.KEEP.includes(id)) Start.hide();
    Store.nextLabel = cmdName(id);
    try { const r = c[3](); Store.nextLabel = null; await r; } catch (err) { Store.nextLabel = null; console.error(err); toast(String(err.message || err), true); }
  },

  // ---------------------------------------------------------------- editing
  activeSelectedVisual() { const x = Player.time; return Store.selectedClips().find(c => c.kind !== 'audio' && x >= c.start && x < clipEnd(c)); },
  edit(label, fn) { const sel = Store.selectedClips(); if (!sel.length) return toast(t('msg.selectClip')); Store.checkpoint(label); sel.forEach(fn); Store.changed(); Store.emit('selection'); },
  unlocked: () => Store.project.clips.filter(c => !Store.isLocked(c)),
  copy() { const sel = Store.selectedClips(); if (!sel.length) return; const m = Math.min(...sel.map(x => x.start)); Store.clipboard = sel.map(x => { const type = Edit.typeOf(x); return { ...clone(x), _off: x.start - m, _type: type, _ti: Edit.ofType(type).findIndex(q => q.id === x.trackId) }; }); },
  del(ripple) {
    if (['controls', 'source'].includes(this.focus) && Inspector.deleteSelKf()) return;
    if (Store.selTrans) { Store.checkpoint(L('Usuń przejście', 'Clear transition')); Store.project.transitions = Store.project.transitions.filter(x => x.id !== Store.selTrans); Store.selTrans = null; Store.changed(); return Store.emit('selection'); }
    const g = Timeline.gap; if (g && !Store.selection.size) { Store.checkpoint(L('Zamknij lukę', 'Ripple delete gap')); Edit.closeGap(g.s, g.e, new Set([g.trackId])); Timeline.gap = null; return Store.changed(); }
    const sel = Store.selectedClips(); if (!sel.length) return; Store.checkpoint(ripple ? cmdName('ripple') : cmdName('delete')); Edit.remove(sel, ripple); Store.changed(); Store.emit('selection');
  },
  duplicate() { const sel = Store.selectedClips(); if (!sel.length) return; Store.checkpoint(cmdName('duplicate')); const s = Math.min(...sel.map(c => c.start)), e = Math.max(...sel.map(clipEnd)), cp = Edit.copies(sel); Edit.openGap(e, e - s, new Set(sel.map(c => c.trackId))); for (const c of cp) c.start = r5(c.start + e - s); Store.project.clips.push(...cp); Store.changed(); Store.select(cp.map(c => c.id), false, false); },
  // paste at the playhead: onto the track clicked last, otherwise onto the original tracks
  paste(insert) {
    const cb = Store.clipboard; if (!cb) return;
    const at = fq(Player.time), act = Store.getTrack(Store.activeTrackId), idx = cb.map(c => c._ti);
    if (act) { const own = cb.filter(c => c._type === act.type); if (own.length) { const lo = Math.min(...own.map(c => c._ti)), sh = Edit.ofType(act.type).indexOf(act) - lo; cb.forEach((c, i) => { if (c._type === act.type) idx[i] = c._ti + sh; }); } }
    if (cb.some((c, i) => { const tr = Edit.ofType(c._type)[Math.max(0, idx[i])]; return tr && tr.locked; })) return toast(t('msg.trackLocked'), true);
    if (cb.some(c => c.mediaId && !Store.getMedia(c.mediaId))) return toast(L('Materiału ze schowka nie ma w tym projekcie', 'The copied media is not in this project'), true);
    Store.checkpoint(cmdName(insert ? 'pasteInsert' : 'paste'));
    const add = Edit.copies(cb).map((d, i) => { d.start = r5(at + d._off); d.trackId = Edit.trackAt(d._type, Math.max(0, idx[i])).id; delete d._off; delete d._type; delete d._ti; return d; }), end = Math.max(...add.map(clipEnd));
    if (insert) Edit.openGap(at, end - at, new Set(add.map(c => c.trackId)));
    Store.project.clips.push(...add); Edit.overlaps(add); Store.changed(); Store.select(add.map(d => d.id), false, false); Player.seek(end); Timeline.updatePlayhead(true);
  },
  pasteAttributes() {
    const src = Store.clipboard, sel = Store.selectedClips(); if (!src || !sel.length) return; const v = src.find(VID), a = src.find(c => c.kind === 'audio');
    const box = (k, n) => '<label class="chk"><input type="checkbox" checked data-p="' + k + '">' + n + '</label>';
    this.openModal(this.head(L('Wklej atrybuty', 'Paste Attributes')) + '<div class="modal-body">' + (v ? '<h4>' + L('Atrybuty wideo', 'Video Attributes') + '</h4>' + box('motion', L('Ruch', 'Motion')) + box('opacity', L('Krycie i tryb mieszania', 'Opacity')) + box('vfx', L('Efekty', 'Effects')) : '') + (a ? '<h4>' + L('Atrybuty audio', 'Audio Attributes') + '</h4>' + box('vol', L('Głośność i panorama', 'Volume and Panner')) + box('afx', L('Efekty audio', 'Audio Effects')) : '') + '</div><div class="modal-foot"><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="paOk">OK</button></div>', (m) => {
      m.querySelector('#paOk').onclick = () => {
        const on = (k) => m.querySelector('[data-p=' + k + ']')?.checked, kf = (s, d, test) => { for (const p in d.kf) if (test(p)) delete d.kf[p]; for (const p in s.kf) if (test(p)) d.kf[p] = clone(s.kf[p]); };
        const fx = (s, d) => { for (const p in d.kf) if (p.startsWith('fx:')) delete d.kf[p]; d.effects = s.effects.map(e => { const n = clone(e); n.id = uid('e'); for (const p in s.kf) if (p.startsWith('fx:' + e.id + ':')) d.kf[p.replace(e.id, n.id)] = clone(s.kf[p]); return n; }); };
        this.edit(cmdName('pasteAttr'), d => { const s = d.kind === 'audio' ? a : v; if (!s) return; if (d.kind === 'audio') { if (on('vol')) { for (const k of ['volume', 'gain', 'pan', 'audioFadeIn', 'audioFadeOut']) d[k] = s[k]; kf(s, d, p => p === 'volume'); } if (on('afx')) fx(s, d); } else { if (on('motion')) { const op = d.transform.opacity; d.transform = { ...clone(s.transform), opacity: op }; kf(s, d, p => p.startsWith('transform.') && p !== 'transform.opacity'); } if (on('opacity')) { d.transform.opacity = s.transform.opacity; d.blend = s.blend; d.fadeIn = s.fadeIn; d.fadeOut = s.fadeOut; kf(s, d, p => p === 'transform.opacity'); } if (on('vfx')) fx(s, d); } });
        this.closeModal();
      };
    });
  },
  link() { const sel = Store.selectedClips(); if (!sel.length) return; const linked = sel.some(c => c.linkId); if (!linked && sel.length < 2) return toast(L('Zaznacz klip wideo i audio, aby je połączyć', 'Select a video and an audio clip to link them')); const id = linked ? null : uid('l'); this.edit(linked ? L('Rozłącz', 'Unlink') : L('Połącz', 'Link'), c => { c.linkId = id; }); },
  nudge(f) { const sel = Store.selectedClips(); if (!sel.length) return; let d = f / Store.project.settings.fps; d = Math.max(d, -Math.min(...sel.map(c => c.start))); this.edit(L('Przesuń klip', 'Nudge'), c => { c.start = r5(c.start + d); }); Edit.overlaps(sel); Store.changed(); },
  nudgeTrack(n) { const sel = Store.selectedClips(), act = sel.some(c => c.kind !== 'audio') ? sel.filter(c => c.kind !== 'audio') : sel; if (!act.length) return; const T = Edit.ofType(Edit.typeOf(act[0])), dir = act[0].kind === 'audio' ? -n : n, to = act.map(c => T[T.findIndex(x => x.id === c.trackId) + dir]); if (to.some(x => !x || x.locked)) return; Store.checkpoint(L('Przesuń na inną ścieżkę', 'Nudge track')); act.forEach((c, i) => { c.trackId = to[i].id; }); Edit.overlaps(act); Store.changed(); },
  volStep(db) { this.edit(L('Głośność', 'Volume'), c => { if (c.kind !== 'audio') return; const f = Math.pow(10, db / 20), g = (v) => clamp(r5(v * f), 0, 4); if (hasKf(c, 'volume')) for (const k of c.kf.volume) k.v = g(k.v); else c.volume = g(c.volume); }); },
  // clips under the playhead: selected ones, then targeted tracks, then everything
  under(all) { const x = fq(Player.time), hit = this.unlocked().filter(c => x > c.start + EPS && x < clipEnd(c) - EPS); if (all) return hit; const sel = hit.filter(c => Store.selection.has(c.id)); if (sel.length) return sel; const tg = hit.filter(c => Store.getTrack(c.trackId).target); return tg.length ? tg : hit; },
  split(all) { let l = this.under(all); if (!l.length) return; if (!all && Store.linkedSel) l = [...new Set(l.flatMap(c => Store.linked(c)))].filter(c => !Store.isLocked(c)); Store.checkpoint(cmdName(all ? 'splitAll' : 'split')); Edit.splitAt(l, fq(Player.time)); Store.changed(); },
  trimTo(edge) {
    let l = this.under(); if (!l.length) return; if (Store.linkedSel) l = [...new Set(l.flatMap(c => Store.linked(c)))].filter(c => !Store.isLocked(c));
    const x = fq(Player.time), s = edge === 'l' ? Math.max(...l.map(c => c.start)) : x, e = edge === 'l' ? x : Math.min(...l.map(clipEnd));
    Store.checkpoint(cmdName(edge === 'l' ? 'trimPrev' : 'trimNext')); for (const c of l) { if (!(x > c.start && x < clipEnd(c))) continue; if (edge === 'l') trimClipStart(c, x); else trimClipEnd(c, x); }
    Edit.closeGap(s, e, new Set(l.map(c => c.trackId))); Store.changed(); if (edge === 'l') Player.seek(s);
  },
  extendEdit() { const sel = Store.selectedClips(), x = fq(Player.time); if (!sel.length) return toast(t('msg.selectClip')); this.edit(cmdName('extend'), c => { const n = neighbours(c), L0 = Math.abs(c.start - x) < Math.abs(clipEnd(c) - x), f = frameDur(); if (L0) trimClipStart(c, clamp(x, Math.max(minStartFor(c), n.prev ? clipEnd(n.prev) : 0), clipEnd(c) - f)); else trimClipEnd(c, clamp(x, c.start + f, Math.min(maxEndFor(c), n.next ? n.next.start : Infinity))); }); },
  defTrans(kind) { Store.checkpoint(cmdName(kind === 'audio' ? 'defAudio' : 'defVideo')); let n = 0; if (kind !== 'audio') n += Edit.applyDefault('video'); if (kind !== 'video') n += Edit.applyDefault('audio'); if (!n) { Store.history.pop(); return toast(L('Brak cięcia, na którym można dodać przejście', 'There is no cut to apply a transition to')); } Store.changed(); },
  lift(extract) {
    const P = Store.project, R = Store.range(); if (!R.set) return toast(L('Najpierw ustaw wejście (I) i wyjście (O)', 'Set In (I) and Out (O) first'));
    const tr = new Set(P.tracks.filter(x => x.target && !x.locked).map(x => x.id)); if (!tr.size) return toast(L('Włącz co najmniej jedną ścieżkę docelową', 'Target at least one track'));
    Store.checkpoint(cmdName(extract ? 'extract' : 'lift')); for (const x of [R.s, R.e]) Edit.splitAt(P.clips.filter(c => tr.has(c.trackId) || (extract && Store.getTrack(c.trackId).sync !== false && !Store.isLocked(c))), x);
    const inside = P.clips.filter(c => c.start >= R.s - EPS && clipEnd(c) <= R.e + EPS && !Store.isLocked(c)), gone = inside.filter(c => tr.has(c.trackId) || extract && Store.getTrack(c.trackId).sync !== false); Store.clipboard = null;
    if (gone.length) { const m = R.s; Store.clipboard = gone.map(x => { const type = Edit.typeOf(x); return { ...clone(x), _off: x.start - m, _type: type, _ti: Edit.ofType(type).findIndex(q => q.id === x.trackId) }; }); }
    Edit.drop(gone); if (extract) Edit.closeGap(R.s, R.e, tr); P.inPt = P.outPt = null; Player.seek(R.s); Store.changed(); Store.emit('selection');
  },
  closeGaps() { Store.checkpoint(cmdName('closeGaps')); const R = Store.range(), T = Store.project.tracks.filter(x => !x.locked); // only gaps empty on every track, so nothing goes out of sync
    const iv = this.unlocked().concat(Store.project.clips.filter(c => Store.isLocked(c))).map(c => [c.start, clipEnd(c)]).sort((a, b) => a[0] - b[0]), gaps = []; let e = 0; for (const [a, b] of iv) { if (a > e + EPS) gaps.push([e, a]); e = Math.max(e, b); }
    if (T.length < Store.project.tracks.length && Store.project.clips.some(c => Store.isLocked(c))) { Store.history.pop(); return toast(t('msg.trackLocked'), true); }
    for (const [a, b] of gaps.reverse()) if (!R.set || (a >= R.s - EPS && b <= R.e + EPS)) for (const c of Store.project.clips) if (c.start >= b - EPS) c.start = r5(c.start - (b - a)); Store.changed(); },
  gotoEdit(dir) { const P = Store.project, tg = new Set(P.tracks.filter(x => x.target).map(x => x.id)); let l = P.clips.filter(c => tg.has(c.trackId)); if (!l.length) l = P.clips; const pts = [...new Set([0, ...l.flatMap(c => [c.start, r5(clipEnd(c))])])].sort((a, b) => a - b), x = Player.time, n = dir > 0 ? pts.find(q => q > x + 0.003) : pts.reverse().find(q => q < x - 0.003); if (n !== undefined) { Player.pause(); Player.seek(n); Timeline.updatePlayhead(true); } },
  matchFrame() { const x = Player.time, order = Store.project.tracks, c = Store.selectedClips().concat(order.flatMap(tr => Store.clipsOnTrack(tr.id))).find(q => q.mediaId && x >= q.start && x < clipEnd(q)); if (c) Monitor.open(Store.getMedia(c.mediaId), Player.srcTime(c, x)); },
  replaceClip() { const m = Monitor.media, c = Store.selectedClips().find(x => x.kind !== 'audio') || Store.selectedClips()[0]; if (!m || !c) return; const kind = m.type; Store.checkpoint(cmdName('replace')); let n = 0; for (const x of Store.linked(c)) { if (Store.isLocked(x) || SYNTH[kind] || (x.kind === 'audio' ? !m.hasAudio : kind === 'audio')) continue; const d = clipDur(x), i = m.mIn ?? 0; if (kind !== 'image' && m.duration - i < d * x.speed - 0.05) continue; x.mediaId = m.id; x.name = m.name; if (x.kind !== 'audio') x.kind = kind; x.in = kind === 'image' ? 0 : i; x.out = r5(x.in + d * x.speed); n++; } if (!n) { Store.history.pop(); return toast(L('Materiał źródłowy jest za krótki lub innego typu', 'The source is too short or of another type'), true); } Store.changed(); },
  deleteEmptyTracks() { const P = Store.project, used = new Set(P.clips.map(c => c.trackId)); Store.checkpoint(cmdName('deleteEmptyTracks')); for (const type of ['video', 'audio']) { let left = Edit.ofType(type).length; for (const tr of Edit.ofType(type).reverse()) if (!used.has(tr.id) && !tr.locked && left > 1) { P.tracks = P.tracks.filter(x => x !== tr); left--; } } Edit.nameTracks(); Store.changed(); },

  // ---------- marks and markers
  mark(which, clear) { if (inSource()) return Monitor.mark(which, clear); const P = Store.project, x = fq(Player.time); if (clear) { if (which !== 'out') P.inPt = null; if (which !== 'in') P.outPt = null; } else if (which === 'in') { P.inPt = x; if (P.outPt !== null && P.outPt <= x) P.outPt = null; } else { P.outPt = r5(x + (Player.time >= Store.duration() - EPS ? 0 : frameDur())); if (P.inPt !== null && P.inPt >= P.outPt) P.inPt = null; } Store.setDirty(true); Timeline.drawRuler(); this.drawPrgMarks(); },
  markClip(selOnly) { let l = Store.selectedClips(); if (!selOnly || !l.length) { const x = Player.time, u = Store.project.clips.filter(c => x >= c.start && x < clipEnd(c)); l = u.filter(c => Store.getTrack(c.trackId).target); if (!l.length) l = u; } if (!l.length) return; Store.project.inPt = Math.min(...l.map(c => c.start)); Store.project.outPt = r5(Math.max(...l.map(clipEnd))); Store.setDirty(true); Timeline.drawRuler(); this.drawPrgMarks(); },
  addMarker() { const P = Store.project, x = fq(Player.time), ex = P.markers.find(m => Math.abs(m.t - x) < frameDur() / 2); if (ex) return this.editMarker(ex.id); Store.checkpoint(cmdName('marker')); P.markers.push({ id: uid('k'), t: x, name: '', note: '', color: '#4cc26b' }); P.markers.sort((a, b) => a.t - b.t); Store.changed(); },
  gotoMarker(d) { const l = Store.project.markers.map(m => m.t), n = d > 0 ? l.find(x => x > Player.time + 0.003) : l.reverse().find(x => x < Player.time - 0.003); if (n !== undefined) { Player.seek(n); Timeline.updatePlayhead(true); } },
  editMarker(id) {
    const m = Store.project.markers.find(x => x.id === id); if (!m) return; const cols = ['#4cc26b', '#e05555', '#a45fe0', '#f0913d', '#f2d64b', '#e8e8e8', '#4096f3', '#45c8d8']; let col = m.color || cols[0];
    this.openModal(this.head(L('Znacznik ', 'Marker ') + fmtTC(m.t)) + '<div class="modal-body"><div class="field"><label>' + t('ins.name') + '</label><input class="inp" id="mkN" value="' + escapeHtml(m.name || '') + '"></div><div class="field"><label>' + L('Czas trwania', 'Duration') + '</label><input class="inp" id="mkD" value="' + fmtTC(m.dur || 0) + '"></div><div class="field"><label>' + L('Komentarz', 'Comments') + '</label><textarea class="inp" id="mkT">' + escapeHtml(m.note || '') + '</textarea></div><div class="accent-swatches">' + cols.map(c => '<div class="swatch ' + (c === col ? 'on' : '') + '" data-mc="' + c + '" style="background:' + c + '"></div>').join('') + '</div></div><div class="modal-foot"><button class="btn danger" id="mkX">' + L('Usuń', 'Delete') + '</button><span class="grow"></span><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="mkOk">OK</button></div>', (d) => {
      d.querySelectorAll('[data-mc]').forEach(s => { s.onclick = () => { col = s.dataset.mc; d.querySelectorAll('[data-mc]').forEach(x => x.classList.toggle('on', x === s)); }; }); d.querySelector('#mkN').focus();
      const mk = () => Store.project.markers.find(x => x.id === id);
      d.querySelector('#mkX').onclick = () => { Store.checkpoint(L('Usuń znacznik', 'Clear marker')); Store.project.markers = Store.project.markers.filter(x => x.id !== id); Store.changed(); this.closeModal(); };
      d.querySelector('#mkOk').onclick = () => { Store.checkpoint(L('Edytuj znacznik', 'Edit marker')); Object.assign(mk(), { name: d.querySelector('#mkN').value, note: d.querySelector('#mkT').value, color: col, dur: parseTC(d.querySelector('#mkD').value, Store.project.settings.fps) || 0 }); Store.changed(); this.closeModal(); };
    });
  },

  // ---------- adding things
  addToTimeline(m, o) {
    const first = !Store.project.clips.length && m.type === 'video' && m.width; Store.checkpoint(o.insert ? cmdName('insert') : cmdName('overwrite'));
    if (first) this.matchSequence(m); // the first clip decides the sequence settings
    const d = o.v !== undefined || o.a !== undefined ? { v: o.v, a: o.a } : Edit.dest(m, typeof o.track === 'string' ? Store.getTrack(o.track) : o.track), cl = Edit.place(m, { ...o, ...d });
    if (!cl.length) { Store.history.pop(); return []; }
    Store.changed({ seq: !!first }); Store.select(cl.map(c => c.id)); return cl;
  },
  matchSequence(m) { const s = Store.project.settings; s.width = even(m.width); s.height = even(m.height); s.fps = clamp(Math.round((m.fps || 30) * 1000) / 1000, 1, 120); },
  newSequence() {
    const P = Store.project, def = L('Sekwencja ', 'Sequence ') + String(P.seqs.length + 1).padStart(2, '0'), R = [['1920x1080', '1920×1080 (16:9)'], ['3840x2160', '3840×2160 (4K)'], ['1280x720', '1280×720'], ['1080x1920', '1080×1920 (9:16)'], ['1080x1080', '1080×1080 (1:1)'], ['1080x1350', '1080×1350 (4:5)']], cur = P.settings.width + 'x' + P.settings.height;
    this.openModal(this.head(L('Nowa sekwencja', 'New Sequence')) + '<div class="modal-body"><div class="field"><label>' + t('ins.name') + '</label><input class="inp" id="sqN" value="' + def + '"></div><div class="field"><label>' + t('proj.resolution') + '</label><select id="sqR">' + (R.some(r => r[0] === cur) ? '' : '<option value="' + cur + '">' + cur.replace('x', '×') + '</option>') + R.map(r => '<option value="' + r[0] + '" ' + (r[0] === cur ? 'selected' : '') + '>' + r[1] + '</option>').join('') + '</select></div><div class="field"><label>' + t('proj.fps') + '</label><select id="sqF">' + [...new Set([P.settings.fps, 23.976, 24, 25, 29.97, 30, 50, 59.94, 60])].map(f => '<option>' + f + '</option>').join('') + '</select></div></div><div class="modal-foot"><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="sqOk">OK</button></div>', (d) => { d.querySelector('#sqN').select(); d.querySelector('#sqOk').onclick = () => { const [w, h] = d.querySelector('#sqR').value.split('x').map(Number); this.addSequence(d.querySelector('#sqN').value || def, { width: w, height: h, fps: +d.querySelector('#sqF').value }); this.closeModal(); }; });
  },
  addSequence(name, settings) { Store.checkpoint(L('Nowa sekwencja', 'New sequence')); const s = { id: uid('s'), name, data: newSequence(settings), bin: Panels.bin }; Store.project.seqs.push(s); Player.pause(); Store.switchSeq(s.id); Player.seek(0); },
  newSequenceFrom(m) { this.addSequence(m.name.replace(/\.[^.]+$/, ''), m.width && !SYNTH[m.type] ? { width: even(m.width), height: even(m.height), fps: m.type === 'video' ? clamp(round3(m.fps || 30), 1, 120) : 30 } : {}); this.addToTimeline(m, { time: 0 }); Timeline.zoomFit(); },
  topTrack(s, d) { const T = Edit.ofType('video'), used = T.reduce((a, tr, i) => Store.clipsOnTrack(tr.id).some(c => c.start < s + d - EPS && clipEnd(c) > s + EPS) ? i : a, -1); for (let i = used + 1; i < T.length; i++) if (!T[i].locked) return T[i]; return Edit.addTrack('video'); },
  addGraphic(kind, at, tr, fn, label) { Store.checkpoint(label); const d = this.settings.defaultImageDur, c = makeClip(kind, '', at ?? fq(Player.time), null); c.trackId = (tr && !tr.locked && tr.type === 'video' ? tr : this.topTrack(c.start, d)).id; fn(c); Store.project.clips.push(c); Edit.overlaps([c]); Store.changed(); Store.select([c.id]); this.showPanel('graphics'); return c; },
  addText(key, time, trackId, pos) { const { _x, _y, ...x } = TEXT_PRESETS[key] || TEXT_PRESETS.title; return this.addGraphic('text', time, Store.getTrack(trackId), c => { const k = Math.min(Store.project.settings.height, Store.project.settings.width) / 1080; Object.assign(c.text, x); c.text.size = Math.round(c.text.size * k); c.text.outline = Math.round(c.text.outline * k * 2) / 2; c.transform.x = pos ? r5(pos.x) : _x || 0; c.transform.y = pos ? r5(pos.y) : _y || 0; c.name = t('text.' + key); }, L('Dodaj tekst', 'New text layer')); },
  addShape(type, r) { const S = Store.project.settings; return this.addGraphic('shape', null, null, c => { Object.assign(c.shape, r ? { w: Math.round(r.w), h: Math.round(r.h) } : { w: Math.round(S.width * 0.3), h: Math.round(S.height * 0.3) }, { type }); if (r) { c.transform.x = r5(r.x / S.width - 0.5); c.transform.y = r5(r.y / S.height - 0.5); } c.name = type === 'rect' ? L('Prostokąt', 'Rectangle') : L('Elipsa', 'Ellipse'); }, L('Dodaj kształt', 'New shape')); },
  textCss(p) { return "font-family:'" + (p.font || 'Segoe UI') + "';font-weight:" + (p.bold ? 700 : 400) + ';font-size:' + Math.max(11, Math.min(26, p.size / 7)) + 'px;color:' + (p.color || '#fff') + ';' + (p.bgOn ? 'background:' + p.bg + ';padding:3px 8px;border-radius:4px;' : '') + (p.outline ? '-webkit-text-stroke:1px #000;' : ''); },
  addEffect(type, preset, clips) {
    const aud = type && !!EFFECTS[type].audio, all = clips || Store.selectedClips(), pool = clips ? [...new Set(all.flatMap(c => Store.linked(c)))] : all, l = pool.filter(c => (c.kind === 'audio') === !!aud && !Store.isLocked(c)); if (!l.length) return toast(all.length ? L('Ten efekt nie pasuje do zaznaczonego klipu', 'This effect does not fit the selected clip') : t('msg.selectClip'));
    Store.checkpoint(type ? fxName(type) : L('Ustawienie gotowe', 'Preset')); for (const c of l) c.effects.push(...(type ? [makeEffect(type)] : preset.startsWith('look:') ? [makeEffect('lumetri', { look: preset.slice(5) })] : legacyFx(FX_PRESETS[preset]))); Store.changed(); Store.select(l.map(c => c.id)); this.showPanel('controls');
  },
  async freezeFrame(insert) {
    const x = fq(Player.time), hit = (c) => c.kind === 'video' && x >= c.start - EPS && x < clipEnd(c) - EPS && !Store.isLocked(c), c0 = Store.selectedClips().find(hit) || Store.project.tracks.flatMap(tr => Store.clipsOnTrack(tr.id)).find(hit); if (!c0) return toast(t('msg.selectClip'));
    Player.pause(); const m0 = Store.getMedia(c0.mediaId), p = await window.api.dataPath('freeze', 'png');
    const res = await window.api.runFfmpeg({ id: uid('job'), args: ['-ss', n6(clamp(Player.srcTime(c0, x), 0, m0.duration - 0.05)), '-i', m0.path, '-frames:v', '1', '-update', '1', p], duration: 1 }); if (!res.ok) return toast(L('Nie udało się pobrać klatki', 'Could not grab the frame'), true);
    const c = Store.getClip(c0.id); if (!c) return; const m = { id: uid('m'), path: p, name: L('Stop-klatka ', 'Frame Hold ') + fmtTC(x).replace(/:/g, '.') + '.png', type: 'image', duration: 5, width: m0.width, height: m0.height, hasAudio: false, hasVideo: true, fps: 30, bin: m0.bin || null };
    Store.checkpoint(cmdName(insert ? 'freezeInsert' : 'freeze')); Store.project.media.push(m); let d = 2;
    if (insert) Edit.openGap(x, d, new Set([c.trackId])); else { d = clipEnd(c) - x; if (x > c.start + frameDur() / 2) { const r = Edit.split(c, x); if (r) Edit.drop([r]); } else Edit.drop([c]); }
    const img = makeClip('image', c.trackId, x, m, { out: r5(d), effects: clone(c.effects), kf: {}, transform: clone(c.transform), blend: c.blend }); for (const k of Object.keys(img.transform)) if (hasKf(c, 'transform.' + k)) img.transform[k] = kfVal(c.kf['transform.' + k], x - c.start);
    Store.project.clips.push(img); Edit.overlaps([img]); Store.changed({ media: true }); MediaLib.prepare(m); Store.select([img.id]);
  },
  speech() { const iv = []; for (const c of Store.project.clips) { if (c.kind !== 'audio' || c.role !== 'dialog' || c.enabled === false || c.muted) continue; const pk = MediaLib.cache[c.mediaId]?.peaks; if (!pk) continue; const g = Math.pow(10, (c.gain || 0) / 20); let s = null; const d = clipDur(c); for (let x = 0; x <= d; x += 0.05) { const i = Math.floor(Player.srcTime(c, c.start + x) * 100), on = Math.max(pk[i] || 0, pk[i + 2] || 0, pk[i + 4] || 0) * g > 0.04; if (on && s === null) s = x; if (!on && s !== null) { iv.push([c.start + s, c.start + x]); s = null; } } if (s !== null) iv.push([c.start + s, c.start + d]); } iv.sort((a, b) => a[0] - b[0]); const o = []; for (const [a, b] of iv) { const l = o[o.length - 1]; if (l && a - l[1] < 0.9) l[1] = Math.max(l[1], b); else o.push([a, b]); } return o.filter(q => q[1] - q[0] > 0.1); },

  // ---------- captions
  async importSrt(p) {
    p = typeof p === 'string' ? p : await window.api.openDialog({ filters: [{ name: 'SRT', extensions: ['srt'] }] }); if (!p) return; const T = (s) => { const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + +(m[4].padEnd(3, '0').slice(0, 3)) / 1000 : null; }, list = [];
    for (const b of (await window.api.readText(p)).replace(/^\uFEFF/, '').split(/\r?\n\s*\r?\n/)) { const l = b.split(/\r?\n/).filter(x => x.trim()), i = l.findIndex(x => x.includes('-->')); if (i < 0) continue; const [a, z] = l[i].split('-->').map(T), txt = l.slice(i + 1).join('\n').replace(/<[^>]+>/g, ''); if (a !== null && z > a && txt) list.push([a, z, txt]); }
    if (!list.length) return toast(L('W pliku nie ma napisów', 'No captions in the file'), true); Store.checkpoint(L('Import napisów', 'Import captions')); const s0 = list[0][0], e0 = Math.max(...list.map(x => x[1])), tr = this.topTrack(s0, e0 - s0), H = Math.min(Store.project.settings.height, Store.project.settings.width) / 1080, add = [];
    for (const [a, z, x] of list) { const c = makeClip('text', tr.id, fq(a), null, { out: Math.max(frameDur(), r5(fq(z) - fq(a))), caption: true, name: x.split('\n')[0] }), { _x, _y, ...s } = TEXT_PRESETS.caption; Object.assign(c.text, s, { content: x, size: Math.round(46 * H) }); c.transform.y = 0.4; add.push(c); }
    Store.project.clips.push(...add); Edit.overlaps(add); tr.label = tr.label || L('Napisy', 'Captions'); Store.changed(); toast(L('Napisy: ', 'Captions: ') + add.length);
  },
  async exportSrt() { let l = Store.project.clips.filter(c => c.kind === 'text' && c.caption); if (!l.length) l = Store.project.clips.filter(c => c.kind === 'text'); if (!l.length) return toast(L('Na osi czasu nie ma napisów', 'There are no captions on the timeline'), true); const p = await window.api.saveDialog({ defaultPath: await this.folder('exportDir') + '\\' + Store.seqName() + '.srt', filters: [{ name: 'SRT', extensions: ['srt'] }] }); if (!p) return; await window.api.writeText(p, this.srt(l)); toast(t('msg.saved')); },
  srt(l) { const T = (s) => { const q = Math.round(s * 1000), z = (n, k = 2) => String(n).padStart(k, '0'); return z(Math.floor(q / 3600000)) + ':' + z(Math.floor(q / 60000) % 60) + ':' + z(Math.floor(q / 1000) % 60) + ',' + z(q % 1000, 3); }; return l.sort((a, b) => a.start - b.start).map((c, i) => (i + 1) + '\r\n' + T(c.start) + ' --> ' + T(clipEnd(c)) + '\r\n' + c.text.content.replace(/\n/g, '\r\n') + '\r\n').join('\r\n'); },
  async snapshot() { const url = inSource() && Monitor.el && Monitor.el.videoWidth ? (() => { const c = document.createElement('canvas'); c.width = Monitor.el.videoWidth; c.height = Monitor.el.videoHeight; c.getContext('2d').drawImage(Monitor.el, 0, 0); try { return c.toDataURL(); } catch { return null; } })() : null; const u = url || Player.snapshotDataUrl(), p = await window.api.saveDialog({ defaultPath: await this.folder('exportDir') + '\\' + Store.seqName() + '_' + fmtTC(Player.time).replace(/:/g, '-') + '.png', filters: [{ name: 'PNG', extensions: ['png'] }] }); if (!p) return; await window.api.writeDataUrl(p, u); toast(t('msg.frameSaved')); },

  // ---------------------------------------------------------------- status
  updateTime() { const f = Store.project.settings.fps, tc = fmtTC(Player.time, f), d = Store.duration(); for (const id of ['timeCur', 'tlTC']) if (!byId(id).querySelector('input')) byId(id).textContent = tc; byId('timeDur').textContent = fmtTC(Store.range().set ? Store.range().e - Store.range().s : d, f); byId('prgHead').style.left = (d ? clamp(Player.time / d, 0, 1) * 100 : 0) + '%'; Inspector.values(); },
  drawPrgMarks() { const d = Store.duration() || 1, R = Store.range(), io = byId('prgIO'), pc = (v) => clamp(v / d, 0, 1) * 100 + '%'; io.classList.toggle('set', R.set); io.style.left = R.set ? pc(R.s) : 0; io.style.width = R.set ? clamp((R.e - R.s) / d, 0, 1) * 100 + '%' : '100%'; byId('prgMarks').innerHTML = Store.project.markers.map(m => '<i style="left:' + pc(m.t) + ';background:' + (m.color || '#4cc26b') + '"></i>').join(''); this.updateTime(); },
  updatePlayBtn() { byId('playBtn').innerHTML = icon(Player.playing ? 'pause' : 'play'); },
  updateTitle() { const n = Store.filePath ? Store.filePath.split(/[\\/]/).pop().replace(/\.vcut$/i, '') : t('app.untitled'); byId('projectTitle').innerHTML = escapeHtml(n) + (Store.dirty ? ' <span class="dirty">– ' + L('Edytowano', 'Edited') + '</span>' : ''); document.title = (Store.dirty ? '• ' : '') + n + ' — VideoCut'; },
  updateRes() { const s = Store.project.settings; byId('projectRes').textContent = s.width + '×' + s.height + ' · ' + s.fps + ' fps'; },
  updateStatus() { const n = Store.selectedClips().length; byId('statusL').textContent = n ? L('Zaznaczono klipów: ', 'Clips selected: ') + n : L('Klik: zaznacz · przeciągnij: przesuń · Alt: kopiuj · Ctrl: wstaw · Shift: bez przyciągania', 'Click: select · drag: move · Alt: copy · Ctrl: insert · Shift: no snapping'); byId('statusR').textContent = 'VideoCut ' + this.info.version; },
  updateRange(r) { const a = +(r.min || 0), b = +(r.max || 100); r.style.setProperty('--pct', (+r.value - a) / (b - a) * 100 + '%'); },

  // ---------------------------------------------------------------- project files
  serialize() { return JSON.stringify({ app: 'VideoCut', ...Store.project }, null, 1); },
  // folder for projects ('projectDir') or exports ('exportDir'): the one from Preferences, else Videos\VideoCut
  async folder(key) { const d = this.settings[key]; if (d && await window.api.ensureDir(d)) return d; await window.api.ensureDir(this.info.defaultDir); return this.info.defaultDir; },
  async askPath() { return window.api.saveDialog({ defaultPath: Store.filePath || await this.folder('projectDir') + '\\' + L('projekt', 'project') + '.vcut', filters: [{ name: 'VideoCut', extensions: ['vcut'] }] }); },
  async saveProject(as) { let p = Store.filePath; if (!p || as) { p = await this.askPath(); if (!p) return false; } await window.api.writeText(p, this.serialize()); Store.filePath = p; Store.setDirty(false); window.api.writeText(this.autosavePath, ''); Start.remember(p); Panels.renderProject(); toast(t('msg.saved')); return true; },
  async saveCopy() { const p = await this.askPath(); if (p) { await window.api.writeText(p, this.serialize()); toast(t('msg.saved')); } },
  async openProject(p, skip) { if (!skip && Store.dirty && !(await this.confirmDiscard())) return; if (!(await window.api.exists(p))) { if (Start.visible) Start.renderRecent(); return toast(L('Nie znaleziono pliku: ', 'File not found: ') + p, true); } try { this.loadProjectData(JSON.parse(await window.api.readText(p)), p); Start.remember(p); toast(t('msg.opened')); } catch (e) { toast('Error: ' + e.message, true); } },
  loadProjectData(j, filePath) {
    const P = normalizeProject(j); Player.pause(); Monitor.close(); for (const id in Player.els) Player.dropEl(id); MediaLib.cache = {}; Player.time = 0; Panels.bin = null; Panels.sel.clear();
    Store.load(P, filePath); Start.hide(); Edit.nameTracks(); this.updateTitle(); let miss = 0;
    const cubes = new Set([P, ...P.seqs.map(s => s.data)].flatMap(d => d ? d.clips.flatMap(c => c.effects.map(e => e.p.lut)) : []).filter(Boolean)); Promise.all([...cubes].map(loadCube)).then(() => Player.render());
    Promise.all(P.media.map(m => MediaLib.prepare(m).then(() => { if (MediaLib.cache[m.id]?.status === 'missing') miss++; }))).then(() => { if (miss) toast(t('msg.missingMedia', { n: miss }) + L(' – PPM na pliku w panelu Projekt → Połącz media ponownie', ' – right-click the file in Project → Link Media'), true); });
    setTimeout(() => { Timeline._fit = null; Timeline.zoomFit(); }, 50);
  },
  async confirmDiscard() { if (!Store.dirty) return true; const r = await window.api.confirm({ message: t('msg.unsaved'), buttons: [t('msg.save'), t('msg.dontSave'), t('msg.cancel')] }); return r === 0 ? await this.saveProject(false) : r === 1; },
  async requestClose() { if (ExportView.busy) return ExportView.note(L('Trwa eksport. Aby zamknąć program, najpierw go anuluj.', 'Export in progress. Cancel it before closing the program.')); if (await this.confirmDiscard()) { await window.api.writeText(this.autosavePath, ''); window.api.closeConfirmed(); } },
  autosave() { if (this.settings.autosave && Store.dirty && (Store.project.clips.length || Store.project.media.length)) window.api.writeText(this.autosavePath, JSON.stringify({ filePath: Store.filePath, project: { app: 'VideoCut', ...Store.project } })); },

  applyTheme() { const d = document.documentElement; d.dataset.theme = this.settings.theme; d.style.setProperty('--accent', this.settings.accent); d.lang = this.settings.lang; if (Timeline.ruler) { Timeline.drawRuler(); Timeline.queueVisuals(); } },
  applyLayout() { const l = this.settings.layout, s = document.documentElement.style; s.setProperty('--src', l.srcW); s.setProperty('--side', l.sideW + 'px'); s.setProperty('--prj', l.prjW + 'px'); s.setProperty('--bot', l.botH * 100 + '%'); Player.fitCanvas(); },
  async saveSettings() { const r = await window.api.saveSettings(this.settings); if (r) { this.info.ffmpeg = r.ffmpeg; this.info.ffprobe = r.ffprobe; } },

  // ---------------------------------------------------------------- dialogs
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
  closeModal() { if (this.modalLocked) return; this.capture = null; const f = this.onModalClose; this.onModalClose = null; document.getElementById('modalLayer').classList.add('hidden'); document.getElementById('modal').innerHTML = ''; if (f) f(); },
  head(title) { return `<div class="modal-head">${title}<button class="ib x" data-close title="${t('set.close')}">${icon('x')}</button></div>`; },


  prompt(title, value, type = 'text') { return new Promise(res => { let done = false; const fin = (v) => { if (done) return; done = true; this.onModalClose = null; this.closeModal(); res(v); }; this.openModal(this.head(title) + '<div class="modal-body"><input class="inp" type="' + type + '" id="prV" value="' + escapeHtml(value) + '"></div><div class="modal-foot"><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="prOk">OK</button></div>', (m) => { const i = m.querySelector('#prV'); this.onModalClose = () => fin(null); i.focus(); if (type === 'text') i.select(); i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') fin(i.value); if (e.key === 'Escape') fin(null); }; m.querySelector('#prOk').onclick = () => fin(i.value); }); }); },
  async renameClip() { const c = Store.selectedClips()[0]; if (!c) return; const n = await this.prompt(cmdName('rename'), c.name); if (n) this.edit(cmdName('rename'), x => { x.name = n; }); },
  showSpeed() {
    const l = Store.selectedClips(), c = l.find(x => !isStill(x)), s = c || l[0]; if (!s) return toast(t('msg.selectClip')); const fps = Store.project.settings.fps, d0 = clipDur(s) * s.speed;
    this.openModal(this.head(L('Prędkość/Czas trwania klipu', 'Clip Speed / Duration')) + '<div class="modal-body">' + (c ? '<div class="field-row"><label class="lb">' + L('Prędkość', 'Speed') + '</label><input class="inp" id="spS" value="' + Math.round(s.speed * 10000) / 100 + '"><span>%</span></div>' : '') + '<div class="field-row"><label class="lb">' + L('Czas trwania', 'Duration') + '</label><input class="inp" id="spD" value="' + fmtTC(clipDur(s)) + '"></div>' + (c ? '<label class="chk"><input type="checkbox" id="spR" ' + (s.reverse ? 'checked' : '') + '>' + L('Odwróć prędkość', 'Reverse Speed') + '</label><label class="chk"><input type="checkbox" id="spP" ' + (s.preservePitch !== false ? 'checked' : '') + '>' + L('Zachowaj wysokość dźwięku', 'Maintain Audio Pitch') + '</label>' : '') + '<label class="chk"><input type="checkbox" id="spX">' + L('Przesuń kolejne klipy (Ripple)', 'Ripple Edit, Shifting Trailing Clips') + '</label></div><div class="modal-foot"><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="spOk">OK</button></div>', (m) => {
      const $ = (q) => m.querySelector(q), S = $('#spS'), D = $('#spD'); (S || D).select(); const num = () => parseFloat(S.value.replace(',', '.')) / 100;
      if (S) { S.oninput = () => { const v = num(); if (v > 0) D.value = fmtTC(d0 / v); }; D.onchange = () => { const v = parseTC(D.value, fps); if (v > 0) S.value = Math.round(d0 / v * 10000) / 100; }; }
      const go = () => { const rip = $('#spX').checked; if (S && !(num() > 0)) return; const v = S ? num() : 0, still = parseTC(D.value, fps); Store.checkpoint(cmdName('speed')); const l2 = Store.selectedClips();
        if (S) { for (const x of l2) if (!isStill(x)) { x.reverse = $('#spR').checked; x.preservePitch = $('#spP').checked; } Edit.setSpeed(l2, v, rip); } else if (still > 0) for (const x of l2) { const e0 = clipEnd(x), { next } = neighbours(x); let ne = x.start + still; if (!rip && next) ne = Math.min(ne, next.start); trimClipEnd(x, ne); if (rip) for (const o of Store.project.clips) if (o !== x && o.trackId === x.trackId && o.start >= e0 - EPS) o.start = r5(o.start + clipEnd(x) - e0); }
        Store.changed(); Store.emit('selection'); this.closeModal(); };
      $('#spOk').onclick = go; m.querySelectorAll('.inp').forEach(i => { i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { i.blur(); go(); } if (e.key === 'Escape') this.closeModal(); }; });
    });
  },
  showGain() {
    const l = Store.selectedClips().filter(c => c.kind === 'audio'); if (!l.length) return toast(L('Zaznacz klip audio', 'Select an audio clip')); const pk = Math.max(...l.map(c => Edit.peakOf(c))), pdb = pk ? 20 * Math.log10(pk) : null, r = (k, n, v) => '<label class="chk gr"><input type="radio" name="g" value="' + k + '" ' + (k === 'set' ? 'checked' : '') + '><span>' + n + '</span><input class="inp" data-g="' + k + '" value="' + v + '"><span>dB</span></label>';
    this.openModal(this.head(L('Wzmocnienie dźwięku', 'Audio Gain')) + '<div class="modal-body">' + r('set', L('Ustaw wzmocnienie na', 'Set Gain to'), l[0].gain || 0) + r('adj', L('Zmień wzmocnienie o', 'Adjust Gain by'), 0) + r('nmax', L('Normalizuj najwyższy szczyt do', 'Normalize Max Peak to'), 0) + r('nall', L('Normalizuj wszystkie szczyty do', 'Normalize All Peaks to'), 0) + '<div class="dim">' + L('Szczytowa amplituda: ', 'Peak Amplitude: ') + (pdb === null ? '–' : pdb.toFixed(1) + ' dB') + '</div></div><div class="modal-foot"><button class="btn" data-close>' + t('msg.cancel') + '</button><button class="btn primary" id="gOk">OK</button></div>', (m) => {
      m.querySelectorAll('[data-g]').forEach(i => { i.onfocus = () => { m.querySelector('[value=' + i.dataset.g + ']').checked = true; }; i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); if (e.key === 'Escape') this.closeModal(); }; }); m.querySelector('[data-g=set]').select();
      const go = () => { const k = m.querySelector('[name=g]:checked').value, v = parseFloat(m.querySelector('[data-g=' + k + ']').value.replace(',', '.')); if (isNaN(v)) return; this.edit(cmdName('gain'), c => { if (c.kind !== 'audio') return; const p = k === 'nmax' ? pk : Edit.peakOf(c), g = k === 'set' ? v : k === 'adj' ? (c.gain || 0) + v : p ? v - 20 * Math.log10(p) : c.gain; c.gain = clamp(Math.round(g * 10) / 10, -96, 40); }); this.closeModal(); }; m.querySelector('#gOk').onclick = go;
    });
  },
  showKeys() {
    const draw = (m) => { const q = m.querySelector('#kq').value.toLowerCase(), box = m.querySelector('#kl'); box.innerHTML = ''; for (const id in CMDS) { const n = cmdName(id); if (q && !n.toLowerCase().includes(q) && !cmdKeys(id).some(k => keyLabel(k).toLowerCase().includes(q))) continue; const d = document.createElement('div'); d.className = 'krow'; d.innerHTML = '<span>' + n + '</span><button class="kbtn">' + (cmdKeys(id).map(k => '<kbd>' + escapeHtml(keyLabel(k)) + '</kbd>').join(' ') || '—') + '</button><button class="rs2" title="' + L('Przywróć domyślny', 'Restore default') + '">' + icon('reset') + '</button>'; const b = d.querySelector('.kbtn');
      b.onclick = () => { b.textContent = L('Naciśnij klawisze… (Esc: anuluj)', 'Press keys… (Esc: cancel)'); this.capture = (e) => { e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { this.capture = null; return draw(m); } const k = keyOf(e); if (!k) return; this.capture = null; const old = Object.keys(CMDS).filter(o => o !== id && cmdKeys(o).includes(k)); for (const o of old) this.settings.keys[o] = cmdKeys(o).filter(x => x !== k); this.settings.keys[id] = [k]; this.saveSettings(); if (old.length) toast(L('Skrót zabrano z: ', 'Shortcut taken from: ') + old.map(cmdName).join(', ')); this.relabel(); draw(m); }; };
      d.querySelector('.rs2').onclick = () => { delete this.settings.keys[id]; this.saveSettings(); this.relabel(); draw(m); }; box.appendChild(d); } };
    this.openModal(this.head(t('help.title')) + '<div class="modal-body keysb"><input class="inp" id="kq" placeholder="' + L('Szukaj', 'Search') + '"><div id="kl"></div></div><div class="modal-foot"><button class="btn" id="kr">' + L('Przywróć wszystkie domyślne', 'Restore all defaults') + '</button><button class="btn primary" data-close>' + t('set.close') + '</button></div>', (m) => { m.querySelector('#kq').oninput = () => draw(m); m.querySelector('#kr').onclick = () => { this.settings.keys = {}; this.saveSettings(); this.relabel(); draw(m); }; draw(m); });
  },
  aboutHtml() {
    return `<div class="about"><img src="logo.svg" alt="" draggable="false"><h2>VideoCut</h2><div class="about-v">${L('Wersja', 'Version')} ${this.info.version}</div>
      <p>${L('Edytor wideo dla Windows z układem i skrótami znanymi z Premiere Pro: montaż na wielu ścieżkach, klatki kluczowe, korekcja koloru, przejścia, napisy, miks dźwięku i eksport do najpopularniejszych formatów. Projekty zapisują się w plikach .vcut.', 'A video editor for Windows with the layout and shortcuts known from Premiere Pro: multi-track editing, keyframes, colour correction, transitions, titles, audio mixing and export to the most popular formats. Projects are saved as .vcut files.')}</p>
      <div class="about-card"><div>${t('set.author')}: <b>Exoriem</b></div><a href="#" id="setAuthor" class="about-link">${icon('github')}<span>https://github.com/Exoriem</span></a></div>
      <small>${L('Zbudowano w oparciu o Electron i FFmpeg. Niezależny projekt, niezwiązany z firmą Adobe.', 'Built with Electron and FFmpeg. An independent project, not affiliated with Adobe.')}</small></div>`;
  },
  showAbout() { this.showSettings('about'); },
  // changes apply at once; Cancel, X and Esc restore `before`
  showSettings(tab = 'ui', before = clone(this.settings)) {
    const s = this.settings;
    const seg = (key, opts) => `<div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${s[key] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    this.openModal(`${this.head(L('Preferencje', 'Preferences'))}
      <div class="mtabs">${[['ui', L('Interfejs', 'Interface')], ['perf', L('Wydajność i pliki', 'Performance and Files')], ['about', t('set.about')]].map(([k, n]) => `<button data-tab="${k}">${n}</button>`).join('')}</div>
      <div class="modal-body prefs"><div data-page="ui">
        <div class="field"><label>${t('set.language')}</label>${seg('lang', [['pl', 'Polski'], ['en', 'English']])}</div>
        <div class="field"><label>${t('set.theme')}</label>${seg('theme', [['dark', t('set.dark')], ['midnight', t('set.midnight')], ['light', t('set.light')]])}</div>
        <div class="field"><label>${t('set.accent')}</label><div class="accent-swatches">${ACCENTS.map(a => `<div class="swatch ${s.accent === a ? 'on' : ''}" data-acc="${a}" style="background:${a}"></div>`).join('')}</div></div>
        <div class="field"><label>${L('Oś czasu', 'Timeline')}</label>
          <label class="chk"><input type="checkbox" data-chk="thumbs" ${s.thumbs ? 'checked' : ''}>${t('set.thumbs')}</label>
          <label class="chk"><input type="checkbox" data-chk="waveforms" ${s.waveforms ? 'checked' : ''}>${t('set.waveforms')}</label>
        </div>
        <div class="field"><label>${t('set.defaultImageDur')}</label><input class="inp" type="number" min="0.5" max="120" step="0.5" id="setImgDur" value="${s.defaultImageDur}" style="width:120px"></div>
        </div><div data-page="perf">
        <div class="field"><label>${t('set.previewQuality')}</label>${seg('previewQuality', [['full', t('set.full')], ['half', t('set.half')], ['quarter', t('set.quarter')]])}</div>
        <div class="field"><label class="chk"><input type="checkbox" data-chk="autosave" ${s.autosave ? 'checked' : ''}>${t('set.autosave')}</label></div>
        ${[['projectDir', L('Domyślny folder projektów', 'Default project folder')], ['exportDir', t('set.exportDir')]].map(([k, n]) => `<div class="field"><label>${n}</label><div class="field-row"><input class="inp" data-dir="${k}" value="${escapeHtml(s[k] || this.info.defaultDir)}"><button class="btn" data-browse="${k}">${t('set.browse')}</button></div></div>`).join('')}
        <div class="field"><label>${t('set.ffmpeg')}</label><div class="field-row"><input class="inp" id="setFfmpeg" value="${escapeHtml(s.ffmpegDir || '')}"><button class="btn" id="setBrowseFf">${t('set.browse')}</button></div>
          <div id="ffStatus">${this.info.ffmpeg ? `<span class="ok-text">${t('set.ffmpegFound')} ${escapeHtml(this.info.ffmpeg)}</span>` : `<span class="err-text">${t('set.ffmpegMissing')}</span>`}</div></div>
        </div><div data-page="about">${this.aboutHtml()}</div>
      </div>
      <div class="modal-foot"><button class="btn" data-close>${t('msg.cancel')}</button><button class="btn primary" id="setOk">OK</button></div>`, (m) => {
      const show = (k) => { tab = k; m.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === k)); m.querySelectorAll('[data-page]').forEach(p => p.classList.toggle('hidden', p.dataset.page !== k)); };
      m.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => show(b.dataset.tab); }); show(tab);
      document.getElementById('modalLayer').onmousedown = null; // a stray click must not discard the changes
      this.onModalClose = () => { if (JSON.stringify(before) === JSON.stringify(s)) return; for (const k in s) if (!(k in before)) delete s[k]; Object.assign(s, before); this.applyTheme(); this.relabel(); Player.resize(); Timeline.queueVisuals(); this.saveSettings(); };
      m.querySelector('#setOk').onclick = () => { this.onModalClose = null; this.closeModal(); };
      m.querySelector('#setAuthor').onclick = (e) => { e.preventDefault(); window.api.openAuthor(); };
      m.querySelectorAll('[data-seg]').forEach(sg => sg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        sg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        const key = sg.dataset.seg;
        s[key] = b.dataset.v;
        if (key === 'lang') { this.relabel(); this.showSettings(tab, before); }
        if (key === 'theme') { this.applyTheme(); Timeline.drawRuler(); }
        if (key === 'previewQuality') { Player.resize(); this.updateToggles(); }
        this.saveSettings();
      })));
      m.querySelectorAll('[data-acc]').forEach(sw => sw.addEventListener('click', () => {
        s.accent = sw.dataset.acc; this.applyTheme();
        m.querySelectorAll('[data-acc]').forEach(x => x.classList.toggle('on', x === sw));
        this.saveSettings();
      }));
      m.querySelectorAll('[data-chk]').forEach(ch => ch.addEventListener('change', () => { s[ch.dataset.chk] = ch.checked; this.saveSettings(); Timeline.queueVisuals(); }));
      m.querySelector('#setImgDur').addEventListener('change', (e) => { s.defaultImageDur = clamp(parseFloat(e.target.value) || 5, 0.5, 120); this.saveSettings(); });
      m.querySelectorAll('[data-dir]').forEach(i => { // an empty field or an unusable path brings the default folder back
        const k = i.dataset.dir, set = async (d) => { d = d.trim(); if (d && d !== this.info.defaultDir && !(await window.api.ensureDir(d))) { toast(L('Nie można użyć tego folderu: ', 'This folder cannot be used: ') + d, true); d = ''; } s[k] = d === this.info.defaultDir ? '' : d; i.value = s[k] || this.info.defaultDir; this.saveSettings(); };
        i.addEventListener('change', () => set(i.value));
        m.querySelector(`[data-browse=${k}]`).addEventListener('click', async () => { const d = await window.api.folderDialog(await this.folder(k)); if (d) set(d); });
      });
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
    this.openModal(`${this.head(L('Ustawienia sekwencji', 'Sequence Settings'))}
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
        Store.checkpoint(L('Ustawienia sekwencji', 'Sequence settings'));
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


  // ---------------------------------------------------------------- menus
  menuAt(e, items) { const r = e.currentTarget.getBoundingClientRect(); this.showCtx(r.left, r.bottom + 2, Menus.ctx(items)); },
  showCtx(x, y, items) {
    this.hideCtx(); const root = byId('ctxMenu');
    const fill = (el, list, depth) => {
      el.innerHTML = ''; for (const it of list) {
        if (it === '-') { el.appendChild(document.createElement('hr')); continue; }
        const b = document.createElement('button'); if (it.dis) b.className = 'dis';
        b.innerHTML = '<i>' + (it.color ? '<s style="background:' + it.color + '"></s>' : it.chk ? '✓' : '') + '</i><span>' + escapeHtml(it.label) + '</span><span class="k">' + (it.sub ? '▸' : escapeHtml(it.k || '')) + '</span>';
        b.addEventListener('mouseenter', () => { document.querySelectorAll('.ctx.sub').forEach(s => { if (+s.dataset.d > depth) s.remove(); }); if (!it.sub) return; const s = document.createElement('div'); s.className = 'ctx sub'; s.dataset.d = depth + 1; document.body.appendChild(s); fill(s, it.sub, depth + 1); const r = b.getBoundingClientRect(), q = s.getBoundingClientRect(); s.style.left = (r.right + q.width > innerWidth ? r.left - q.width : r.right - 2) + 'px'; s.style.top = Math.max(4, Math.min(r.top - 4, innerHeight - q.height - 6)) + 'px'; });
        b.addEventListener('click', () => { if (it.sub || it.dis) return; this.hideCtx(); it.fn(); }); el.appendChild(b);
      }
    };
    root.classList.remove('hidden'); root.style.left = root.style.top = '0px'; fill(root, items, 0); const r = root.getBoundingClientRect(); root.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 6)) + 'px'; root.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 6)) + 'px';
  },
  hideCtx() { byId('ctxMenu').classList.add('hidden'); document.querySelectorAll('.ctx.sub').forEach(s => s.remove()); const f = this.onCtxHide; this.onCtxHide = null; if (f) f(); }
};

function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (err ? ' err' : '');
  el.innerHTML = (err ? icon('warning') : '') + `<span>${escapeHtml(msg)}</span>`;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, err ? 4500 : 2200);
}

window.addEventListener('DOMContentLoaded', () => App.init().catch(e => { console.error(e); setTimeout(() => alert('Init error: ' + e.message), 300); }).finally(() => window.api.ready()));
