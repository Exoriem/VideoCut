// Source Monitor: view a project item, mark In/Out and send it to the timeline
const Monitor = {
  media: null, el: null, playing: false, rate: 1, raf: 0,

  init() {
    this.view = document.getElementById('srcView');
    const bar = document.getElementById('srcBar');
    const at = (e) => { const r = bar.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * this.dur(); };
    bar.addEventListener('mousedown', (e) => { if (!this.media) return; this.pause(); this.scrub = true; this.seek(at(e)); });
    window.addEventListener('mousemove', (e) => { if (this.scrub) this.seek(at(e)); });
    window.addEventListener('mouseup', () => { this.scrub = false; });
    const drag = (el, only) => { el.draggable = true; el.addEventListener('dragstart', (e) => { if (!this.media) return e.preventDefault(); e.dataTransfer.setData('text/vc', '1'); e.dataTransfer.effectAllowed = 'copy'; Panels.dragItem = this.item(only); }); };
    drag(this.view, null); drag(document.getElementById('srcV'), 'v'); drag(document.getElementById('srcA'), 'a');
    App.tcField(document.getElementById('srcCur'), () => this.time(), (x) => this.seek(x), () => this.fps());
    this.show();
  },
  fps() { return this.media && this.media.type === 'video' && this.media.fps ? this.media.fps : Store.project.settings.fps; },
  dur() { const m = this.media; return !m ? 0 : SYNTH[m.type] || m.type === 'image' ? App.settings.defaultImageDur || 5 : m.duration; },
  time() { return this.el && this.el.duration ? this.el.currentTime : this._t || 0; },
  item(only) { const m = this.media; return { media: m, in: m.mIn ?? undefined, out: m.mOut ?? undefined, only }; },
  open(m, at) {
    if (!m) return;
    this.pause();
    if (this.media !== m) { if (this.el && this.el.src) { this.el.removeAttribute('src'); this.el.load && this.el.load(); } this.media = m; this.build(); }
    this._t = 0;
    App.showPanel('source');
    this.seek(at ?? m.mIn ?? 0);
    Timeline.render(); // source patch buttons depend on the open item
  },
  build() {
    const m = this.media, st = MediaLib.cache[m.id];
    this.view.innerHTML = ''; this.el = null;
    if (SYNTH[m.type]) { const d = document.createElement('div'); d.className = 'src-matte'; d.style.background = m.type === 'matte' ? m.color : 'repeating-conic-gradient(#555 0 25%, #777 0 50%) 0 0/20px 20px'; this.view.appendChild(d); return; }
    if (st && st.status === 'missing') { this.view.innerHTML = `<p>${t('media.missing')}</p>`; return; }
    if (m.type === 'image') { this.el = new Image(); this.el.src = MediaLib.url(m); this.el.draggable = false; this.view.appendChild(this.el); return; }
    this.el = document.createElement(m.type === 'audio' ? 'audio' : 'video');
    this.el.src = MediaLib.url(m); this.el.preload = 'auto'; this.el.volume = clamp(App.settings.monitorVol ?? 1, 0, 1);
    this.el.addEventListener('loadedmetadata', () => { if (this._t) this.el.currentTime = this._t; });
    this.el.addEventListener('ended', () => this.pause());
    if (m.type === 'audio') { this.wave = document.createElement('canvas'); this.view.appendChild(this.wave); }
    this.view.appendChild(this.el);
  },
  close() { this.pause(); this.media = null; this.el = null; this.view.innerHTML = ''; this.show(); },
  seek(x) { if (!this.media) return; x = clamp(x, 0, this.dur()); this._t = x; if (this.el && this.el.duration) this.el.currentTime = Math.min(x, Math.max(0, this.el.duration - 0.001)); this.show(); },
  step(n) { this.pause(); const f = this.fps(); this.seek((Math.round(this.time() * f) + n) / f + 0.0005); },
  play() { if (!this.el || !this.el.play) return; Player.pause(); if (this.time() >= this.dur() - 0.05) this.seek(this.media.mIn ?? 0); this.el.playbackRate = this.rate; this.el.play().catch(() => {}); this.playing = true; this.loop(); this.show(); },
  pause() { if (!this.playing) return; this.playing = false; this.rate = 1; clearInterval(this.rev); this.rev = null; if (this.el) this.el.pause(); this._t = this.time(); this.show(); },
  toggle() { this.playing ? this.pause() : this.play(); },
  shuttle(dir) {
    if (dir > 0) { this.rate = this.playing && !this.rev ? Math.min(8, this.rate * 2) : 1; clearInterval(this.rev); this.rev = null; this.play(); return; }
    const sp = this.rev ? Math.min(8, this.rate * 2) : 1; this.pause(); this.rate = sp; this.playing = true; clearInterval(this.rev);
    this.rev = setInterval(() => { this.seek(this.time() - 0.1 * this.rate); if (this.time() <= 0) this.pause(); }, 100);
  },
  loop() { cancelAnimationFrame(this.raf); const f = () => { if (!this.playing) return; this.show(); this.raf = requestAnimationFrame(f); }; f(); },
  mark(which, clear) {
    const m = this.media, x = Math.round(this.time() * this.fps()) / this.fps();
    if (clear) { if (which !== 'out') m.mIn = null; if (which !== 'in') m.mOut = null; }
    else if (which === 'in') { m.mIn = r5(x); if (m.mOut != null && m.mOut <= x) m.mOut = null; }
    else { m.mOut = r5(Math.min(this.dur(), x + 1 / this.fps())); if (m.mIn != null && m.mIn >= m.mOut) m.mIn = null; }
    this.show();
  },
  edit(insert) { // three-point edit into the patched tracks
    const m = this.media; if (!m) return toast(L('Otwórz najpierw materiał w monitorze źródła', 'Open a clip in the Source Monitor first'));
    const P = Store.project, v = Edit.patched('video'), a = Edit.patched('audio');
    if (!(m.type === 'audio' ? a : v || (m.hasAudio && a))) return toast(L('Wybierz ścieżkę źródła (V1/A1) w nagłówkach', 'Turn on source patching in the track headers'), true);
    let time = P.inPt ?? Player.time, max; if (P.outPt !== null) { if (P.inPt === null && P.outPt > Player.time) time = Player.time; if (P.outPt > time) max = P.outPt - time; }
    const cl = App.addToTimeline(m, { time, v, a, insert, in: m.mIn ?? undefined, out: m.mOut ?? undefined, max });
    if (cl.length) { if (P.inPt !== null || P.outPt !== null) { Store.project.inPt = Store.project.outPt = null; } Player.seek(clipEnd(cl[0])); Timeline.updatePlayhead(true); Timeline.drawRuler(); }
  },
  show() {
    const $ = (id) => document.getElementById(id), m = this.media, d = this.dur(), f = this.fps(), x = this.time();
    $('srcName').textContent = m ? m.name : L('(brak klipów)', '(no clips)');
    if (!$('srcCur').querySelector('input')) $('srcCur').textContent = fmtTC(x, f);
    const a = m ? m.mIn ?? 0 : 0, b = m ? m.mOut ?? d : 0;
    $('srcDur').textContent = fmtTC(b - a, f);
    $('srcPlay').innerHTML = icon(this.playing ? 'pause' : 'play');
    const pc = (v) => (d ? v / d * 100 : 0) + '%', io = $('srcIO');
    $('srcHead').style.left = pc(x); io.style.left = pc(a); io.style.width = d ? (b - a) / d * 100 + '%' : 0; io.classList.toggle('set', !!m && (m.mIn != null || m.mOut != null));
    if (m && m.type === 'audio' && this.wave) {
      const cv = this.wave, W = cv.width = this.view.clientWidth || 300, H = cv.height = this.view.clientHeight || 150, c = cv.getContext('2d'), pk = MediaLib.cache[m.id]?.peaks || [];
      c.fillStyle = '#35c79a'; for (let i = 0; i < W; i++) { let mx = 0; const p0 = Math.floor(i / W * pk.length), p1 = Math.max(p0 + 1, Math.floor((i + 1) / W * pk.length)); for (let j = p0; j < p1 && j < pk.length; j++) mx = Math.max(mx, pk[j]); const h = Math.max(1, mx * H * 0.9); c.fillRect(i, (H - h) / 2, 1, h); }
      c.fillStyle = '#4ea1ff'; c.fillRect(d ? x / d * W : 0, 0, 2, H);
    }
  }
};
