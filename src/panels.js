// Project, Effects, Markers, History, Info, audio meters, mixer and scopes
window.Panels = {
  dragItem: null, bin: null, sel: new Set(), hold: [0, 0], holdT: [0, 0], openCats: new Set(['vfx', 'vtr']),

  init() {
    const $ = (id) => document.getElementById(id);
    $('prjSearch').addEventListener('input', () => this.renderProject());
    $('fxSearch').addEventListener('input', () => this.renderEffects());
    $('viewList').addEventListener('click', () => { App.settings.prjView = 'list'; App.saveSettings(); this.renderProject(); });
    $('viewIcon').addEventListener('click', () => { App.settings.prjView = 'icon'; App.saveSettings(); this.renderProject(); });
    $('iconSize').value = App.settings.iconSize; App.updateRange($('iconSize'));
    $('iconSize').addEventListener('input', () => { App.settings.iconSize = +$('iconSize').value; App.updateRange($('iconSize')); $('mediaList').style.setProperty('--icon', App.settings.iconSize + 'px'); });
    $('iconSize').addEventListener('change', () => App.saveSettings());
    $('newItem').addEventListener('click', (e) => App.showCtx(e.clientX, e.clientY - 10, Menus.ctx(['newSeq', 'newBin', '-', 'newAdjust', 'newMatte', 'newBlack', '-', 'newText', 'import'])));
    $('prjDel').addEventListener('click', () => this.deleteSelected());
    const list = $('mediaList');
    list.addEventListener('mousedown', (e) => { if (e.target === list) { this.sel.clear(); this.markSel(); } });
    list.addEventListener('dblclick', (e) => { if (e.target === list) App.cmd('import'); });
    list.addEventListener('contextmenu', (e) => { if (!e.target.closest('.item')) { e.preventDefault(); App.showCtx(e.clientX, e.clientY, Menus.ctx(['import', '-', 'newBin', 'newSeq', 'newAdjust', 'newMatte', 'newBlack'])); } });
    document.addEventListener('dragend', () => { this.dragItem = null; Timeline.ghost.style.display = 'none'; Timeline.showSnap(null); document.querySelectorAll('.drop-target,.drop-fx').forEach(x => x.classList.remove('drop-target', 'drop-fx')); });
  },

  // ---------------------------------------------------------------- project
  key: (x) => x.type === undefined && x.data !== undefined ? 'seq' : x.type || 'bin',
  renderProject() {
    const P = Store.project, list = document.getElementById('mediaList'), q = document.getElementById('prjSearch').value.trim().toLowerCase(), icon2 = App.settings.prjView === 'icon';
    if (this.bin && !P.bins.some(b => b.id === this.bin)) this.bin = null;
    const inBin = (x) => q ? x.name.toLowerCase().includes(q) : (x.bin || null) === this.bin;
    const bins = P.bins.filter(b => q ? b.name.toLowerCase().includes(q) : (b.parent || null) === this.bin), seqs = P.seqs.filter(inBin), media = P.media.filter(inBin);
    const path = document.getElementById('binPath'); path.innerHTML = '';
    const name = Store.filePath ? Store.filePath.split(/[\\/]/).pop() : t('app.untitled') + '.vcut';
    const crumb = (label, id) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { this.bin = id; this.renderProject(); }; this.binDrop(b, id); path.appendChild(b); };
    crumb(name, null);
    const chainB = []; for (let b = P.bins.find(x => x.id === this.bin); b; b = P.bins.find(x => x.id === b.parent)) chainB.unshift(b);
    chainB.forEach(b => { path.append(' › '); crumb(b.name, b.id); });
    document.getElementById('prjCount').textContent = L('Elementy: ', 'Items: ') + (bins.length + seqs.length + media.length);
    list.className = icon2 ? 'icons' : 'list'; list.style.setProperty('--icon', App.settings.iconSize + 'px');
    list.innerHTML = icon2 ? '' : `<div class="lh"><span>${L('Nazwa', 'Name')}</span><span>${L('Klatki/s', 'Frame Rate')}</span><span>${L('Czas trwania', 'Media Duration')}</span><span>${L('Wideo', 'Video Info')}</span></div>`;
    if (!P.media.length && !P.bins.length) { const d = document.createElement('div'); d.className = 'empty-hint'; d.innerHTML = icon('import') + `<p>${L('Importuj media, aby zacząć\n(dwuklik albo przeciągnij pliki)', 'Import media to start\n(double-click or drop files)')}</p>`; list.appendChild(d); }
    for (const b of bins) this.item(list, b, 'bin', icon2, icon('folder'), ['', '', L('elementów: ', 'items: ') + P.media.filter(m => m.bin === b.id).length]);
    for (const s of seqs) { const d = s.data || P; this.item(list, s, 'seq', icon2, icon('seq'), [d.settings.fps, fmtTC(d.clips.reduce((a, c) => Math.max(a, clipEnd(c)), 0), d.settings.fps), d.settings.width + ' × ' + d.settings.height]); }
    for (const m of media) {
      const c = MediaLib.cache[m.id] || {}, syn = SYNTH[m.type];
      const st = { loading: t('media.loading'), proxy: t('media.proxy'), missing: L('Media offline', 'Media offline'), error: '⚠ ' + L('Błąd pliku', 'File error') }[c.status];
      this.item(list, m, 'media', icon2, icon({ audio: 'wave', image: 'image', matte: 'rect', adjust: 'sliders' }[m.type] || 'film'), [m.type === 'video' ? Math.round(m.fps * 100) / 100 + ' fps' : '', syn || m.type === 'image' ? '' : fmtTC(m.duration, m.type === 'video' ? m.fps : 30), m.width ? m.width + ' × ' + m.height : m.type === 'audio' ? 'Audio' : ''], st, m.type === 'matte' ? `background:${m.color}` : c.poster ? `background-image:url(${c.poster})` : '');
    }
    this.markSel();
  },
  item(list, x, kind, icons, ic, cols, status, bg) {
    const el = document.createElement('div'); el.className = 'item ' + kind + (status === undefined ? '' : ' busy'); el.dataset.id = x.id; el.title = x.path || x.name;
    const lb = LABELS[x.label] || { media: { audio: LABELS.caribbean, image: LABELS.lavender, matte: LABELS.rose, adjust: LABELS.violet }[x.type] || LABELS.iris, seq: LABELS.forest, bin: LABELS.mango }[kind];
    el.innerHTML = icons ? `<div class="th" style="${bg || ''}">${bg ? '' : ic}${status ? `<em>${status}</em>` : ''}</div><div class="nm"><i style="background:${lb[0]}"></i><span>${escapeHtml(x.name)}</span></div><div class="du">${cols[1] || ''}</div>`
      : `<span class="nm"><i style="background:${lb[0]}"></i>${ic}<span>${escapeHtml(x.name)}</span></span><span>${status || cols[0] || ''}</span><span>${cols[1] || ''}</span><span>${cols[2] || ''}</span>`;
    el.addEventListener('mousedown', (e) => { if (e.button === 0 || !this.sel.has(x.id)) { if (!e.ctrlKey && !this.sel.has(x.id)) this.sel.clear(); e.ctrlKey && this.sel.has(x.id) ? this.sel.delete(x.id) : this.sel.add(x.id); this.markSel(); } });
    el.addEventListener('dblclick', (e) => { e.stopPropagation(); if (kind === 'bin') { this.bin = x.id; this.renderProject(); } else if (kind === 'seq') Store.switchSeq(x.id); else Monitor.open(x); });
    el.querySelector('.nm span').addEventListener('dblclick', (e) => { if (e.altKey) { e.stopPropagation(); this.rename(x); } });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.menu(e, x, kind); });
    el.draggable = true;
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/vc', '1'); e.dataTransfer.effectAllowed = 'copyMove'; this.dragItem = kind === 'media' ? { media: x, in: x.mIn ?? undefined, out: x.mOut ?? undefined, id: x.id } : kind === 'seq' ? { seq: x.id, id: x.id } : { bin: x.id, id: x.id }; });
    if (kind === 'bin') this.binDrop(el, x.id);
    list.appendChild(el);
  },
  binDrop(el, id) {
    el.addEventListener('dragover', (e) => { if (this.dragItem && this.dragItem.id && this.dragItem.id !== id) { e.preventDefault(); e.stopPropagation(); el.classList.add('drop-target'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', (e) => {
      const it = this.dragItem; if (!it || !it.id) return; e.preventDefault(); e.stopPropagation(); this.dragItem = null;
      const P = Store.project, ids = this.sel.has(it.id) ? this.sel : new Set([it.id]);
      for (let b = id; b; b = P.bins.find(x => x.id === b)?.parent) if (ids.has(b)) return; // a bin cannot go into itself
      Store.checkpoint(L('Przenieś do kosza', 'Move to bin'));
      for (const x of [...P.media, ...P.seqs]) if (ids.has(x.id)) x.bin = id;
      for (const b of P.bins) if (ids.has(b.id)) b.parent = id;
      Store.changed({ media: true });
    });
  },
  markSel() { document.querySelectorAll('#mediaList .item').forEach(x => x.classList.toggle('selected', this.sel.has(x.dataset.id))); },
  async rename(x) { const n = await App.prompt(L('Nowa nazwa', 'New name'), x.name); if (!n) return; Store.checkpoint(L('Zmień nazwę', 'Rename')); for (const k of ['media', 'seqs', 'bins']) for (const y of Store.project[k]) if (y.id === x.id) y.name = n; Store.changed({ media: true, seq: true }); },
  menu(e, x, kind) {
    const items = [];
    if (kind === 'media') {
      const add = (insert) => { const cl = App.addToTimeline(x, { time: Player.time, insert, in: x.mIn ?? undefined, out: x.mOut ?? undefined }); if (cl.length) Player.seek(clipEnd(cl[0])); };
      items.push({ label: L('Otwórz w monitorze źródła', 'Open in Source Monitor'), fn: () => Monitor.open(x) }, { label: L('Wstaw przy głowicy', 'Insert'), fn: () => add(true) }, { label: L('Nadpisz przy głowicy', 'Overwrite'), fn: () => add(false) }, { label: L('Dodaj na końcu osi czasu', 'Append to Timeline'), fn: () => App.addToTimeline(x, { time: Store.duration() }) }, { label: L('Nowa sekwencja z klipu', 'New Sequence From Clip'), fn: () => App.newSequenceFrom(x) }, '-');
      if (x.path) items.push({ label: L('Połącz media ponownie…', 'Link Media…'), fn: () => this.relink(x) }, { label: L('Pokaż w folderze', 'Reveal in Explorer'), fn: () => window.api.showItem(x.path) }, '-');
      items.push({ label: L('Etykieta', 'Label'), sub: Object.entries(LABELS).map(([k, v]) => ({ label: L(v[1], v[2]), color: v[0], fn: () => { Store.checkpoint(L('Etykieta', 'Label')); const m = Store.getMedia(x.id); m.label = k; Store.changed({ media: true }); } })) });
    } else if (kind === 'seq') items.push({ label: L('Otwórz na osi czasu', 'Open in Timeline'), fn: () => Store.switchSeq(x.id) }, { label: L('Duplikuj', 'Duplicate'), fn: () => { Store.checkpoint(L('Duplikuj sekwencję', 'Duplicate sequence')); const P = Store.project, d = {}; if (x.data) Object.assign(d, clone(x.data)); else for (const k of SEQ_KEYS) d[k] = clone(P[k]); P.seqs.push({ id: uid('s'), name: x.name + L(' kopia', ' Copy'), data: d, bin: x.bin }); Store.changed({ media: true, seq: true }); } });
    else items.push({ label: L('Otwórz', 'Open'), fn: () => { this.bin = x.id; this.renderProject(); } });
    items.push({ label: L('Zmień nazwę…', 'Rename…'), fn: () => this.rename(x) }, '-', { label: L('Usuń z projektu', 'Clear'), k: 'Del', fn: () => this.deleteSelected() });
    App.showCtx(e.clientX, e.clientY, items);
  },
  async relink(m) { const p = await window.api.openDialog({ title: m.name }); if (!p) return; const n = await MediaLib.probeFile(p); if (!n || (n.type !== m.type)) return toast(t('msg.unsupported', { f: p.split(/[\\/]/).pop() }), true); Object.assign(m, n, { id: m.id, name: n.name, proxy: null }); MediaLib.cache[m.id] = undefined; delete MediaLib.cache[m.id]; Store.setDirty(true); MediaLib.prepare(m); },
  deleteSelected() {
    const P = Store.project; if (!this.sel.size) return;
    const ids = new Set(this.sel); // a bin takes its contents with it
    for (let grew = true; grew;) { grew = false; for (const x of [...P.bins.map(b => [b.id, b.parent]), ...P.media.map(m => [m.id, m.bin]), ...P.seqs.map(s => [s.id, s.bin])]) if (ids.has(x[1]) && !ids.has(x[0])) { ids.add(x[0]); grew = true; } }
    if (ids.has(P.seqId)) return toast(L('Nie można usunąć otwartej sekwencji', 'The open sequence cannot be deleted'), true);
    const used = (c) => ids.has(c.mediaId);
    if (P.clips.some(c => used(c) && Store.isLocked(c))) return toast(t('msg.trackLocked'), true);
    Store.checkpoint(L('Usuń z projektu', 'Clear from project'));
    P.clips = P.clips.filter(c => !used(c)); for (const s of P.seqs) if (s.data) s.data.clips = s.data.clips.filter(c => !used(c));
    for (const k of ['media', 'bins', 'seqs']) P[k] = P[k].filter(x => !ids.has(x.id));
    if (Monitor.media && ids.has(Monitor.media.id)) Monitor.close();
    this.sel.clear(); Store.selection.clear(); Store.changed({ media: true, seq: true }); Store.emit('selection');
  },
  async newBin() { const n = await App.prompt(L('Nazwa kosza', 'Bin name'), L('Kosz', 'Bin')); if (!n) return; Store.checkpoint(L('Nowy kosz', 'New bin')); Store.project.bins.push({ id: uid('b'), name: n, parent: this.bin }); Store.changed({ media: true }); App.showPanel('project'); },
  async newSynth(kind) {
    let color = '#000000';
    if (kind === 'matte') { color = await App.prompt(L('Kolor planszy', 'Matte color'), '#3b82f6', 'color'); if (!color) return; }
    Store.checkpoint(L('Nowy element', 'New item'));
    const S = Store.project.settings, m = { id: uid('m'), type: kind === 'adjust' ? 'adjust' : 'matte', color, name: kind === 'adjust' ? L('Warstwa dopasowania', 'Adjustment Layer') : kind === 'black' ? L('Czarne wideo', 'Black Video') : L('Plansza ', 'Color Matte ') + color, path: '', duration: 5, width: S.width, height: S.height, bin: this.bin };
    Store.project.media.push(m); MediaLib.prepare(m); Store.changed({ media: true }); App.showPanel('project'); this.sel = new Set([m.id]); this.markSel();
  },

  // ---------------------------------------------------------------- effects browser
  renderEffects() {
    const root = document.getElementById('fxTree'), q = document.getElementById('fxSearch').value.trim().toLowerCase(); root.innerHTML = '';
    const fx = (aud) => Object.entries(FX_CATS).map(([c, n]) => [c, L(...n), Object.keys(EFFECTS).filter(k => EFFECTS[k].cat === c && !!EFFECTS[k].audio === aud).map(k => ({ fx: k, name: fxName(k) }))]).filter(x => x[2].length);
    const tr = (aud) => Object.entries(TRANS_CATS).map(([c, n]) => [c, L(...n), Object.keys(TRANS).filter(k => TRANS[k].cat === c && !!TRANS[k].audio === aud).map(k => ({ trans: k, name: transName(k) }))]).filter(x => x[2].length);
    const tree = [
      ['pre', L('Ustawienia gotowe', 'Presets'), Object.keys(FX_PRESETS).map(k => ({ preset: k, name: t('fx.' + k) }))],
      ['look', L('Ustawienia Lumetri', 'Lumetri Presets'), Object.keys(LOOKS).filter(k => k !== 'none').map(k => ({ preset: 'look:' + k, name: L(...LOOKS[k]) }))],
      ['afx', L('Efekty audio', 'Audio Effects'), fx(true)], ['atr', L('Przejścia audio', 'Audio Transitions'), tr(true)], ['vfx', L('Efekty wideo', 'Video Effects'), fx(false)], ['vtr', L('Przejścia wideo', 'Video Transitions'), tr(false)]
    ];
    const node = (parent, [id, name, kids]) => {
      const all = []; const box = document.createElement('div'); box.className = 'kids';
      for (const k of kids) { if (Array.isArray(k)) { const n = node(box, k); if (n) all.push(n); } else if (!q || k.name.toLowerCase().includes(q)) { all.push(1); box.appendChild(this.fxItem(k)); } }
      if (q && !all.length) return 0;
      const h = document.createElement('div'), open = q || this.openCats.has(id); h.className = 'cat' + (open ? ' open' : ''); h.innerHTML = `<b></b>${icon('folder')}<span>${name}</span>`;
      h.onclick = () => { this.openCats.has(id) ? this.openCats.delete(id) : this.openCats.add(id); this.renderEffects(); };
      parent.append(h); if (open) parent.append(box);
      return 1;
    };
    tree.forEach(n => node(root, n));
  },
  fxItem(k) {
    const d = document.createElement('div'), def = k.trans && (App.settings.defVideoTrans === k.trans || App.settings.defAudioTrans === k.trans);
    d.className = 'fx-row' + (def ? ' default' : ''); d.draggable = true; d.innerHTML = icon(k.trans ? 'rollTool' : k.fx && EFFECTS[k.fx].audio ? 'wave' : 'sparkle') + `<span>${k.name}</span>`;
    d.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/vc', '1'); this.dragItem = k; });
    const apply = () => {
      if (!k.trans) return App.addEffect(k.fx, k.preset);
      const aud = !!TRANS[k.trans].audio, sel = Store.selectedClips().filter(c => (c.kind === 'audio') === aud); if (!sel.length) return toast(t('msg.selectClip'));
      Store.checkpoint(k.name); for (const c of sel) for (const e of ['l', 'r']) { const x = Edit.cutAt(c, e); Edit.addTransition(k.trans, x.a, x.b); } Store.changed();
    };
    d.addEventListener('dblclick', apply);
    d.addEventListener('contextmenu', (e) => { e.preventDefault(); App.showCtx(e.clientX, e.clientY, [{ label: L('Zastosuj do zaznaczonych klipów', 'Apply to selected clips'), fn: apply }, ...(k.trans ? [{ label: L('Ustaw jako domyślne przejście', 'Set Selected as Default Transition'), fn: () => { App.settings[TRANS[k.trans].audio ? 'defAudioTrans' : 'defVideoTrans'] = k.trans; App.saveSettings(); this.renderEffects(); } }] : [])]); });
    return d;
  },

  // ---------------------------------------------------------------- small panels
  renderMarkers() {
    const el = document.getElementById('markersPanel'), M = Store.project.markers;
    el.innerHTML = M.length ? '' : `<p class="hint">${L('Brak znaczników. Naciśnij M, aby dodać znacznik przy głowicy.', 'No markers. Press M to add one at the playhead.')}</p>`;
    for (const m of M) { const d = document.createElement('div'); d.className = 'mk-row'; d.innerHTML = `<i style="background:${m.color || '#4cc26b'}"></i><span class="tc">${fmtTC(m.t)}</span><b>${escapeHtml(m.name || L('Znacznik', 'Marker'))}</b><span class="dim">${escapeHtml(m.note || '')}</span>`; d.onclick = () => { Player.seek(m.t); Timeline.updatePlayhead(true); }; d.ondblclick = () => App.editMarker(m.id); el.appendChild(d); }
  },
  renderHistory() {
    const el = document.getElementById('historyPanel'); if (!el.classList.contains('active')) return;
    el.innerHTML = ''; const H = Store.history, F = [...Store.future].reverse();
    const row = (label, i, cls) => { const d = document.createElement('div'); d.className = 'hs-row ' + cls; d.textContent = label; d.onclick = () => { while (Store.history.length > i) Store.undo(); while (Store.history.length < i && Store.future.length) Store.redo(); }; el.appendChild(d); };
    row(L('Otwarcie projektu', 'New/Open'), 0, H.length ? '' : 'cur');
    H.forEach((h, i) => row(h.label, i + 1, i === H.length - 1 ? 'cur' : '')); F.forEach((h, i) => row(h.label, H.length + i + 1, 'dimmed'));
    el.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  },
  cursorInfo(x) { this._cur = x; if (document.getElementById('infoPanel').classList.contains('active')) this.renderInfo(); },
  renderInfo() {
    const el = document.getElementById('infoPanel'), c = Store.selectedClips()[0], r = (a, b) => `<div><span>${a}</span><b>${escapeHtml(b)}</b></div>`;
    let h = ''; if (c) { const m = Store.getMedia(c.mediaId); h += `<h4>${escapeHtml(c.name)}</h4>` + r(L('Typ', 'Type'), { video: L('Wideo', 'Video'), audio: 'Audio', image: L('Obraz', 'Still Image'), text: L('Tekst', 'Text'), shape: L('Kształt', 'Shape'), adjust: L('Warstwa dopasowania', 'Adjustment Layer') }[c.kind]) + (m && m.width ? r(L('Wideo', 'Video'), `${m.width} × ${m.height}, ${Math.round(m.fps * 100) / 100} fps, ${m.vcodec || ''}`) : '') + (m && m.path ? r(L('Plik', 'File'), m.path) : '') + r('Start', fmtTC(c.start)) + r(L('Koniec', 'End'), fmtTC(clipEnd(c))) + r(L('Czas trwania', 'Duration'), fmtTC(clipDur(c))) + (isStill(c) ? '' : r(L('Prędkość', 'Speed'), Math.round(c.speed * 10000) / 100 + '%')); }
    const S = Store.project.settings; h += `<h4>${escapeHtml(Store.seqName())}</h4>` + r(L('Kadr', 'Frame'), `${S.width} × ${S.height}, ${S.fps} fps`) + r(L('Czas trwania', 'Duration'), fmtTC(Store.duration())) + r(L('Głowica', 'Playhead'), fmtTC(Player.time)) + r(L('Kursor', 'Cursor'), fmtTC(this._cur || 0)); el.innerHTML = h;
  },

  // ---------------------------------------------------------------- mixer, meters, scopes
  renderMixer() {
    const el = document.getElementById('mixer'); if (this.mixing || !el.parentElement.classList.contains('active')) return;
    el.innerHTML = ''; const P = Store.project;
    for (const tr of [...Edit.ofType('audio'), null]) {
      const d = document.createElement('div'); d.className = 'strip' + (tr ? '' : ' master'); d.dataset.id = tr ? tr.id : 'master';
      const db = (v) => v <= 0.001 ? '-∞' : (20 * Math.log10(v)).toFixed(1), v0 = tr ? tr.volume : P.master ?? 1;
      d.innerHTML = `${tr ? `<div class="pan"><input type="range" class="pn" min="-100" max="100" value="${(tr.pan || 0) * 100}"><small>${Math.round((tr.pan || 0) * 100)}</small></div><div class="ms"><button class="th-btn txt mute ${tr.muted ? 'on' : ''}">M</button><button class="th-btn txt solo ${tr.solo ? 'on' : ''}">S</button></div>` : '<div class="pan"></div><div class="ms"></div>'}
        <div class="fd"><canvas width="16" height="100"></canvas><input type="range" class="vf" min="0" max="100" step="0.1" value="${volFrac(Math.min(2, v0)) * 100}"></div><small class="db">${db(v0)} dB</small><b>${tr ? escapeHtml(tr.label || tr.name) : L('Miks', 'Mix')}</b>`;
      const live = (inp, fn) => { let on = false; const go = (v) => { if (!on) { on = this.mixing = true; Store.checkpoint(L('Mikser', 'Mixer')); } fn(v); Player.syncBuses(); }; inp.addEventListener('input', () => go(+inp.value)); inp.addEventListener('change', () => { on = this.mixing = false; Store.changed(); }); inp.addEventListener('dblclick', () => { go(inp.classList.contains('vf') ? 70 : 0); on = this.mixing = false; Store.changed(); }); };
      live(d.querySelector('.vf'), (v) => { const g = v < 0.5 ? 0 : round3(fracVol(v / 100)); if (tr) Store.getTrack(tr.id).volume = g; else Store.project.master = g; d.querySelector('.db').textContent = db(g) + ' dB'; });
      if (tr) { live(d.querySelector('.pn'), (v) => { Store.getTrack(tr.id).pan = v / 100; d.querySelector('.pan small').textContent = v; }); d.querySelector('.mute').onclick = () => Timeline.trackAction(Store.getTrack(tr.id), 'mute'); d.querySelector('.solo').onclick = () => Timeline.trackAction(Store.getTrack(tr.id), 'solo'); }
      el.appendChild(d);
    }
  },
  bar(ctx, x, w, H, db, hold) {
    const y = (v) => clamp(-v / 60, 0, 1) * H, g = this.grad && this.grad.H === H ? this.grad.g : (this.grad = { H, g: ctx.createLinearGradient(0, 0, 0, H) }).g;
    if (!g.done) { g.done = 1; g.addColorStop(0, '#ff4a4a'); g.addColorStop(0.08, '#ffc83d'); g.addColorStop(0.3, '#7ed957'); g.addColorStop(1, '#2f9e44'); }
    ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x, 0, w, H); ctx.fillStyle = g; ctx.fillRect(x, y(db), w, H - y(db));
    if (hold !== undefined && hold > -60) { ctx.fillStyle = hold > -0.1 ? '#ff4a4a' : '#e8e8e8'; ctx.fillRect(x, y(hold), w, 2); }
  },
  tick() {
    const active = Player.playing || this.wasPlaying; this.wasPlaying = Player.playing;
    const now = performance.now(), db = (v) => v > 0 ? 20 * Math.log10(v) : -99;
    if (active || this.dirtyMeters !== false) {
      const cv = document.getElementById('meterCv'), W = cv.width = cv.clientWidth, H = cv.height = cv.clientHeight, ctx = cv.getContext('2d'), pk = Player.master ? Player.peak(Player.master).map(db) : [-99, -99];
      const bw = Math.max(5, (W - 24) / 2);
      pk.forEach((v, i) => { if (v >= this.hold[i] || now - this.holdT[i] > 2000 || !Player.playing) { this.hold[i] = v; this.holdT[i] = now; } this.grad = null; this.bar(ctx, i * (bw + 2), bw, H, v, this.hold[i]); });
      ctx.fillStyle = '#8b8b8b'; ctx.font = '9px "Segoe UI"'; ctx.textAlign = 'right'; for (let v = 0; v > -60; v -= H > 260 ? 6 : 12) ctx.fillText(v, W - 1, clamp(-v / 60 * H + 3, 8, H));
      this.dirtyMeters = false;
      if (document.getElementById('mixer').parentElement.classList.contains('active') && Player.audioCtx) for (const s of document.querySelectorAll('#mixer .strip')) { const st = s.dataset.id === 'master' ? Player.master : Player.buses[s.dataset.id], c = s.querySelector('canvas'), x = c.getContext('2d'); c.height = c.clientHeight || 100; if (st) Player.peak(st).forEach((v, i) => { this.grad = null; this.bar(x, i * 8, 7, c.height, db(v)); }); }
    }
    if (document.getElementById('scopes').parentElement.classList.contains('active') && now - (this._sc || 0) > 150) { this._sc = now; this.drawScopes(); }
  },
  drawScopes() {
    const cv = document.getElementById('scopes'), W = cv.width = cv.parentElement.clientWidth, H = cv.height = cv.parentElement.clientHeight, ctx = cv.getContext('2d'); if (W < 40 || H < 40) return;
    const s = this.sc || (this.sc = document.createElement('canvas')), w = s.width = 256, h = s.height = 144, x = s.getContext('2d', { willReadFrequently: true }); x.drawImage(Player.canvas, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, hist = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
    const img = this.scImg = ctx.createImageData(w * 3, 256), o = img.data; // RGB parade
    for (let i = 0, p = 0; p < w * h; p++, i += 4) for (let c = 0; c < 3; c++) { const v = d[i + c]; hist[c][v]++; const q = ((255 - v) * w * 3 + c * w + p % w) * 4; o[q + c] = Math.min(255, o[q + c] + 60); o[q + (c + 1) % 3] = Math.min(150, o[q + (c + 1) % 3] + 14); o[q + 3] = 255; }
    ctx.fillStyle = '#111'; ctx.fillRect(0, 0, W, H);
    const tmp = this.sc2 || (this.sc2 = document.createElement('canvas')); tmp.width = w * 3; tmp.height = 256; tmp.getContext('2d').putImageData(img, 0, 0);
    const ph = H * 0.62; ctx.drawImage(tmp, 30, 8, W - 38, ph - 16);
    ctx.fillStyle = '#888'; ctx.font = '10px "Segoe UI"'; ctx.strokeStyle = 'rgba(255,255,255,.12)'; for (const v of [100, 75, 50, 25, 0]) { const y = 8 + (1 - v / 100) * (ph - 16); ctx.fillText(v, 4, y + 4); ctx.beginPath(); ctx.moveTo(30, y); ctx.lineTo(W - 8, y); ctx.stroke(); }
    const mx = Math.max(...hist.flatMap(q => [...q.slice(2, 254)])) || 1; ctx.globalCompositeOperation = 'lighter';
    ['#a33', '#3a3', '#36c'].forEach((col, c) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(30, H - 6); for (let i = 0; i < 256; i++) ctx.lineTo(30 + i / 255 * (W - 38), H - 6 - Math.min(1, hist[c][i] / mx) * (H - ph - 14)); ctx.lineTo(W - 8, H - 6); ctx.fill(); });
    ctx.globalCompositeOperation = 'source-over';
  }
};
