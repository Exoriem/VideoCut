// Export page (File > Export > Media)
const EXPORT_PRESETS = {
  match: ['Dopasuj do źródła – wysoka jakość', 'Match Source – High Quality', { format: 'mp4', height: 0, fps: 0, quality: 'high', speed: 'balanced' }],
  yt1080: ['YouTube 1080p Full HD', 'YouTube 1080p Full HD', { format: 'mp4', height: 1080, fps: 0, quality: 'high', speed: 'balanced' }],
  yt4k: ['YouTube 2160p 4K', 'YouTube 2160p 4K', { format: 'mp4', height: 2160, fps: 0, quality: 'high', speed: 'balanced' }],
  hd720: ['Mały plik 720p', 'Small file 720p', { format: 'mp4', height: 720, fps: 0, quality: 'medium', speed: 'balanced' }],
  prores: ['Apple ProRes 422 HQ', 'Apple ProRes 422 HQ', { format: 'prores', height: 0, fps: 0 }],
  gif: ['Animowany GIF', 'Animated GIF', { format: 'gif', height: 480, fps: 15 }],
  mp3: ['Tylko dźwięk – MP3', 'Audio only – MP3', { format: 'mp3', quality: 'high' }],
  wav: ['Tylko dźwięk – WAV', 'Audio only – WAV', { format: 'wav' }]
};
const fmtLabel = (k) => k === 'gif' ? L('Animowany GIF', 'Animated GIF') : k === 'wav' ? L('WAV (bez kompresji)', 'Waveform Audio (WAV)') : FORMATS[k].label;

const ExportView = {
  busy: null,
  async open() {
    if (!Store.project.clips.length) return toast(t('exp.empty'), true);
    if (!App.info.ffmpeg) return toast(t('exp.noFfmpeg'), true);
    Player.pause(); Monitor.pause();
    this.hw = await window.api.hwEncoders();
    const R = Store.range();
    this.o = Object.assign({ format: 'mp4', height: 0, fps: 0, quality: 'high', speed: 'balanced', hw: '' }, App.settings.export, { range: R.set ? 'io' : 'all' });
    if (!FORMATS[this.o.format]) this.o.format = 'mp4';
    if (!this.hw.includes(this.o.hw)) this.o.hw = '';
    this.dir = App.settings.exportDir || App.info.videosDir;
    this.name = Store.project.seqs.length > 1 || !Store.filePath ? Store.seqName() : Store.filePath.split(/[\\/]/).pop().replace(/\.vcut$/i, '');
    document.getElementById('exportView').classList.remove('hidden'); document.getElementById('work').classList.add('hidden'); App.setMode('export');
    this.render();
  },
  close() { if (this.busy) return; document.getElementById('exportView').classList.add('hidden'); document.getElementById('work').classList.remove('hidden'); App.setMode('edit'); Player.fitCanvas(); Timeline.render(); },
  span() { const R = Store.range(); return this.o.range === 'io' ? [R.s, R.e] : [0, Store.duration()]; },
  render() {
    const o = this.o, P = Store.project.settings, f = FORMATS[o.format], el = document.getElementById('exportView'), seg = (k, l) => `<div class="seg">${l.map(([v, n]) => `<button data-k="${k}" data-v="${v}" class="${String(o[k]) === String(v) ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const x264 = ['mp4', 'mov', 'mkv', 'hevc'].includes(o.format), [s, e] = this.span(), H = o.height || P.height, W = even(P.width * H / P.height);
    el.innerHTML = `<div class="ex-l"><h3>${L('Ustawienia', 'Settings')}</h3>
      <div class="field"><label>${L('Nazwa pliku', 'File Name')}</label><div class="field-row"><input class="inp" id="xName" value="${escapeHtml(this.name)}"><span class="dim">.${f.ext}</span></div></div>
      <div class="field"><label>${L('Lokalizacja', 'Location')}</label><div class="field-row"><a href="#" class="about-link" id="xDir">${escapeHtml(this.dir)}</a></div></div>
      <div class="field"><label>${L('Ustawienie gotowe', 'Preset')}</label><select id="xPre"><option value="">${L('Własne', 'Custom')}</option>${Object.entries(EXPORT_PRESETS).map(([k, p]) => `<option value="${k}" ${this.pre === k ? 'selected' : ''}>${L(p[0], p[1])}</option>`).join('')}</select></div>
      <div class="field"><label>${t('exp.format')}</label><select data-s="format">${Object.keys(FORMATS).map(k => `<option value="${k}" ${o.format === k ? 'selected' : ''}>${fmtLabel(k)}</option>`).join('')}</select></div>
      ${f.video ? `<h4>${L('Wideo', 'Video')}</h4><div class="field"><label>${t('exp.resolution')}</label><select data-s="height"><option value="0">${L('Jak sekwencja', 'Match Sequence')} (${P.width}×${P.height})</option>${[2160, 1440, 1080, 720, 480, 360].map(h => `<option value="${h}" ${+o.height === h ? 'selected' : ''}>${even(P.width * h / P.height)}×${h}</option>`).join('')}</select></div>
      <div class="field"><label>${L('Klatki na sekundę', 'Frame Rate')}</label><select data-s="fps"><option value="0">${L('Jak sekwencja', 'Match Sequence')} (${P.fps})</option>${[15, 24, 25, 30, 50, 60].map(q => `<option value="${q}" ${+o.fps === q ? 'selected' : ''}>${q}</option>`).join('')}</select></div>` : ''}
      ${['prores', 'wav', 'gif', 'aac'].includes(o.format) ? '' : `<div class="field"><label>${t('exp.quality')}</label>${seg('quality', [['high', t('exp.high')], ['medium', t('exp.medium')], ['low', t('exp.low')]])}</div>`}
      ${x264 || o.format === 'webm' ? `<div class="field"><label>${t('exp.speed')}</label>${seg('speed', [['fast', t('exp.fast')], ['balanced', t('exp.balanced')], ['best', t('exp.best')]])}</div>` : ''}
      ${x264 ? `<div class="field"><label>${L('Wydajność', 'Performance')}</label><select data-s="hw"><option value="">${L('Kodowanie programowe (najlepsza jakość)', 'Software Encoding (best quality)')}</option>${this.hw.map(h => `<option value="${h}" ${o.hw === h ? 'selected' : ''}>${L('Sprzętowe', 'Hardware')} – ${{ nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF' }[h]}</option>`).join('')}</select></div>` : ''}</div>
    <div class="ex-r"><h3>${L('Podgląd', 'Preview')}</h3><div class="ex-pv"><img id="xImg"></div>
      <input type="range" id="xSeek" min="0" max="${Store.duration()}" step="0.01" value="${Player.time}"><div class="field-row"><span class="tc" id="xTc">${fmtTC(Player.time)}</span><span class="grow"></span><label class="dim">${t('exp.range')}</label><select data-s="range" style="width:auto"><option value="all" ${o.range === 'all' ? 'selected' : ''}>${L('Cała sekwencja', 'Entire Source')}</option>${Store.range().set ? `<option value="io" ${o.range === 'io' ? 'selected' : ''}>${L('Od wejścia do wyjścia', 'Source In/Out')}</option>` : ''}</select></div>
      <div class="ex-sum"><div><b>${L('Źródło', 'Source')}</b><span>${escapeHtml(Store.seqName())}<br>${P.width}×${P.height}, ${P.fps} fps, ${fmtTC(Store.duration())}</span></div><div><b>${L('Wynik', 'Output')}</b><span>${fmtLabel(o.format)}<br>${f.video ? `${W}×${H}, ${+o.fps || P.fps} fps, ` : ''}${fmtTC(e - s)}</span></div></div>
      <div id="xProg" class="hidden"><div id="xStat"></div><div class="progress"><div id="xBar"></div></div><span id="xPct" class="dim"></span></div>
      <div class="ex-foot"><button class="btn" id="xBack">${t('exp.cancel')}</button><button class="btn primary" id="xGo">${t('exp.start')}</button></div></div>`;
    const $ = (q) => el.querySelector(q), snap = () => { this.shot = Player.canvas.toDataURL('image/jpeg', 0.85); $('#xImg').src = this.shot; };
    snap();
    el.querySelectorAll('input[type=range]').forEach(r => App.updateRange(r));
    let to; $('#xSeek').oninput = (q) => { App.updateRange(q.target); Player.seek(fq(+q.target.value)); $('#xTc').textContent = fmtTC(Player.time); clearTimeout(to); to = setTimeout(snap, 180); };
    $('#xName').oninput = (q) => { this.name = q.target.value; };
    $('#xDir').onclick = async (q) => { q.preventDefault(); const d = await window.api.folderDialog(); if (d) { this.dir = App.settings.exportDir = d; App.saveSettings(); this.render(); } };
    $('#xPre').onchange = (q) => { this.pre = q.target.value; if (this.pre) Object.assign(o, EXPORT_PRESETS[this.pre][2]); this.render(); };
    el.querySelectorAll('[data-s]').forEach(s2 => { s2.onchange = () => { const k = s2.dataset.s; o[k] = k === 'height' || k === 'fps' ? +s2.value : s2.value; if (k !== 'range') this.pre = ''; this.render(); }; });
    el.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => { o[b.dataset.k] = b.dataset.v; this.pre = ''; this.render(); }; });
    $('#xBack').onclick = () => { if (this.busy) window.api.cancelFfmpeg(this.busy); else this.close(); };
    $('#xGo').onclick = async () => {
      const file = (this.name.trim() || 'VideoCut').replace(/[\\/:*?"<>|]/g, '_') + '.' + f.ext; let out = this.dir + '\\' + file;
      if (Store.project.media.some(m => m.path && m.path.toLowerCase() === out.toLowerCase())) return toast(L('Ten plik jest używany w projekcie – wybierz inną nazwę', 'This file is used in the project – choose another name'), true);
      if (await window.api.exists(out)) { const r = await window.api.confirm({ message: L(`Plik „${file}” już istnieje. Zastąpić go?`, `"${file}" already exists. Replace it?`), buttons: [L('Zastąp', 'Replace'), L('Anuluj', 'Cancel')] }); if (r !== 0) return; }
      this.run(out);
    };
  },
  async run(out) {
    const o = this.o, el = document.getElementById('exportView'), $ = (q) => el.querySelector(q), [s, e] = this.span(), id = this.busy = uid('exp'), t0 = Date.now();
    const { range, ...keep } = o; App.settings.export = keep; App.saveSettings();
    el.querySelectorAll('input,select,.seg button,#xGo').forEach(x => { x.disabled = true; }); $('#xProg').classList.remove('hidden'); $('#xStat').textContent = t('exp.rendering');
    App.onProgress = (d) => { if (d.id !== id) return; $('#xBar').style.width = d.progress * 100 + '%'; const q = (Date.now() - t0) / 1000; $('#xPct').textContent = (d.progress * 100).toFixed(1) + '%' + (d.progress > 0.02 ? ' · ~' + fmtTime(q / d.progress - q, 30, true) : ''); };
    let res; try { const job = await Exporter.build({ ...o, output: out, rangeStart: s, rangeEnd: e }); res = await window.api.runFfmpeg({ id, args: job.args, duration: job.duration }); } catch (err) { res = { ok: false, error: String(err && err.stack || err) }; }
    App.onProgress = null; this.busy = null;
    el.querySelectorAll('input,select,.seg button,#xGo').forEach(x => { x.disabled = false; });
    if (res.ok) {
      $('#xBar').style.width = '100%'; $('#xPct').textContent = fmtTime((Date.now() - t0) / 1000, 30, true);
      $('#xStat').innerHTML = `<span class="ok-text">${t('exp.done')}</span> <button class="btn sm" id="xShow">${t('exp.open')}</button> <button class="btn sm" id="xPlay">${t('exp.play')}</button>`;
      $('#xShow').onclick = () => window.api.showItem(out); $('#xPlay').onclick = () => window.api.openPath(out); $('#xBack').textContent = t('set.close');
    } else $('#xStat').innerHTML = res.cancelled ? t('exp.cancelled') : `<span class="err-text">${t('exp.failed')}</span><details><summary class="dim">${t('exp.details')}</summary><pre class="log">${escapeHtml(res.error || '')}</pre></details>`;
    return res;
  }
};
