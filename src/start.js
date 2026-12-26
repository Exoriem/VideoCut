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
    const card = (cmd, icon, pl, en) => ({ icon, label: L(pl, en), key: cmdKeys(cmd).slice(0, 1).map(keyLabel)[0], fn: () => App.cmd(cmd) });
    this.ui = Brand.start({ logo: 'logo.svg', name: 'VideoCut', tagline: L('Szybki edytor wideo', 'Fast video editor'), back: this.hasWork() && [L('Wróć do projektu', 'Back to project'), () => this.hide()],
      cards: [card('new', 'plus', 'Nowy projekt', 'New project'), card('open', 'folder', 'Otwórz projekt', 'Open project'), card('import', 'film', 'Importuj wideo', 'Import video')],
      drop: L('…lub przeciągnij tu wideo, dźwięk i zdjęcia (MP4, MOV, MKV, WEBM, MP3, WAV, PNG, JPG…) albo projekt **.vcut**', '…or drop video, audio and images here (MP4, MOV, MKV, WEBM, MP3, WAV, PNG, JPG…) or a **.vcut** project'),
      recentTitle: L('Ostatnie projekty', 'Recent projects'), recentEmpty: L('Tu pojawią się projekty, które zapiszesz lub otworzysz.', 'Projects you save or open will appear here.') });
    this.el.replaceChildren(this.ui.el); this.renderRecent();
  },
  async renderRecent() {
    const list = this.recent(), ui = this.ui, ok = await Promise.all(list.map(r => window.api.exists(r.p)));
    ui.setRecent(list.map((r, i) => {
      const cut = r.p.lastIndexOf('\\'), open = () => App.openProject(r.p), remove = () => this.forget(r.p);
      return { icon: 'film', name: r.p.slice(cut + 1), dir: r.p.slice(0, cut), path: r.p, missing: !ok[i], time: ok[i] ? Brand.when(r.t) : L('Brak pliku', 'File missing'), open, remove,
        menu: (e) => App.showCtx(e.clientX, e.clientY, [{ label: L('Otwórz', 'Open'), dis: !ok[i], fn: open }, { label: L('Pokaż w folderze', 'Show in folder'), dis: !ok[i], fn: () => window.api.showItem(r.p) }, '-', { label: L('Usuń z listy', 'Remove from list'), fn: remove }]) };
    }));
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
