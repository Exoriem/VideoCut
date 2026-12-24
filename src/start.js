// Start screen: new project, open, import, drop area and recent projects
const Start = {
  // commands that work without leaving the start screen
  KEEP: ['home', 'new', 'open', 'import', 'settings', 'keys', 'help', 'about', 'exit'],
  MAX: 10,
  get el() { return document.getElementById('startView'); },
  get visible() { return !this.el.classList.contains('hidden'); },
  hasWork() { return !!(Store.filePath || Store.dirty || Store.project.clips.length || Store.project.media.length); },

  show() {
    if (ExportView.busy) return toast(L('Trwa eksport', 'Export in progress'), true);
    if (!document.getElementById('exportView').classList.contains('hidden')) ExportView.close();
    Player.pause(); if (Monitor.el && Monitor.el.pause) Monitor.el.pause();
    this.el.classList.remove('hidden'); this.render();
  },
  hide() { this.el.classList.add('hidden'); this.el.classList.remove('drop-over'); },

  render() {
    const card = (cmd, ic, pl, en) => `<button class="st-card" data-st="${cmd}">${icon(ic)}<b>${L(pl, en)}</b><small>${cmdKeys(cmd).slice(0, 1).map(keyLabel)[0] || ''}</small></button>`;
    this.el.innerHTML = `<div class="st-box">
      <div class="st-head"><img src="logo.svg" alt="" draggable="false"><div><h1>VideoCut</h1><p>${L('Szybki edytor wideo', 'Fast video editor')}</p></div>
        ${this.hasWork() ? `<button class="btn" id="stBack">${L('Wróć do projektu', 'Back to project')}</button>` : ''}</div>
      <div class="st-cards">${card('new', 'plus', 'Nowy projekt', 'New project')}${card('open', 'folder', 'Otwórz projekt', 'Open project')}${card('import', 'film', 'Importuj wideo', 'Import video')}</div>
      <div class="st-drop">${L('…lub przeciągnij tu wideo, dźwięk i zdjęcia (MP4, MOV, MKV, WEBM, MP3, WAV, PNG, JPG…) albo projekt <b>.vcut</b>', '…or drop video, audio and images here (MP4, MOV, MKV, WEBM, MP3, WAV, PNG, JPG…) or a <b>.vcut</b> project')}</div>
      <h4>${L('Ostatnie projekty', 'Recent projects')}</h4><div class="st-list"></div></div>`;
    this.el.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => App.cmd(b.dataset.st)));
    const back = this.el.querySelector('#stBack'); if (back) back.addEventListener('click', () => this.hide());
    this.renderRecent();
  },
  async renderRecent() {
    const list = this.recent(), box = this.el.querySelector('.st-list');
    if (!list.length) { box.innerHTML = `<p class="dim">${L('Tu pojawią się projekty, które zapiszesz lub otworzysz.', 'Projects you save or open will appear here.')}</p>`; return; }
    const ok = await Promise.all(list.map(r => window.api.exists(r.p)));
    box.innerHTML = '';
    list.forEach((r, i) => {
      const cut = r.p.lastIndexOf('\\'), row = document.createElement('div'); row.className = 'st-row' + (ok[i] ? '' : ' missing'); row.title = r.p;
      row.innerHTML = `<button class="st-open">${icon('film')}<b></b><span></span><time></time></button><button class="ib sm st-x" title="${L('Usuń z listy', 'Remove from list')}">${icon('x')}</button>`;
      row.querySelector('b').textContent = r.p.slice(cut + 1); row.querySelector('span').textContent = r.p.slice(0, cut);
      row.querySelector('time').textContent = ok[i] ? this.when(r.t) : L('Brak pliku', 'File missing');
      row.querySelector('.st-open').addEventListener('click', () => App.openProject(r.p));
      row.querySelector('.st-x').addEventListener('click', () => this.forget(r.p));
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); App.showCtx(e.clientX, e.clientY, [{ label: L('Otwórz', 'Open'), dis: !ok[i], fn: () => App.openProject(r.p) }, { label: L('Pokaż w folderze', 'Show in folder'), dis: !ok[i], fn: () => window.api.showItem(r.p) }, '-', { label: L('Usuń z listy', 'Remove from list'), fn: () => this.forget(r.p) }]); });
      box.appendChild(row);
    });
  },
  when(ms) {
    const d = new Date(ms), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), n = Math.round((day(new Date()) - day(d)) / 864e5), loc = LANG === 'pl' ? 'pl-PL' : 'en-GB';
    if (n === 0 || n === 1) return (n ? L('wczoraj', 'yesterday') : L('dzisiaj', 'today')) + ', ' + d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' });
  },

  // ---------- recent projects, kept in the settings
  recent() { return Array.isArray(App.settings.recent) ? App.settings.recent : []; },
  remember(p) { App.settings.recent = [{ p, t: Date.now() }, ...this.recent().filter(r => r.p.toLowerCase() !== p.toLowerCase())].slice(0, this.MAX); App.saveSettings(); },
  forget(p) { App.settings.recent = this.recent().filter(r => r.p !== p); App.saveSettings(); if (this.visible) this.renderRecent(); },
  menu() { const l = this.recent(); return l.length ? l.map(r => ({ label: r.p.split('\\').pop(), fn: () => App.openProject(r.p) })) : [{ label: L('Brak projektów', 'No projects'), dis: true }]; },

  // files chosen or dropped here; in an empty project they also go to the timeline, one after another
  async importFiles(paths) {
    const empty = !Store.project.media.length && !Store.project.clips.length, added = await MediaLib.importFiles(paths);
    if (!added.length) return;
    this.hide(); if (!empty) return;
    const pics = added.filter(m => m.type !== 'audio'); let time = 0;
    for (const m of pics.length ? pics : added) { const cl = App.addToTimeline(m, { time }); time = Math.max(time, ...cl.map(clipEnd)); }
    Player.seek(0); Timeline.zoomFit();
  }
};
