// Effect Controls, Lumetri Color, Essential Graphics and Essential Sound
const FONTS = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Consolas', 'Segoe Script', 'Bahnschrift', 'Candara', 'Calibri', 'Cambria'];
const ANIM = new Set(['transform.x', 'transform.y', 'transform.scale', 'transform.rotation', 'transform.opacity', 'volume']);
const VID = (c) => c.kind !== 'audio';

const Inspector = {
  closed: new Set(), editing: false, selKf: null, curve: 'm',

  init() {
    Store.on('selection', () => { this.selKf = null; this.render(); });
    Store.on('change', () => this.render());
    this.render();
  },
  begin(label) { if (!this.editing) { Store.checkpoint(label || L('Zmień właściwość', 'Change property')); this.editing = true; } },
  end() { this.editing = false; Store.changed(); },

  // ---------- property descriptions: stored value <-> displayed value
  spec(path, c) {
    const S = Store.project.settings, pc = (min, max, def = 1) => ({ min, max, to: v => v * 100, from: v => v / 100, unit: '%', dec: 1, step: 0.5, def });
    const sec = { min: 0, max: 10, to: v => v, from: v => v, unit: ' s', dec: 2, step: 0.05, def: 0 }, num = (min, max, def, unit = '', step = 1, dec = 0) => ({ min, max, to: v => v, from: v => v, unit, dec, step, def });
    const db = (max) => ({ min: -60, max, to: v => v <= 0.001 ? -60 : 20 * Math.log10(v), from: v => v <= -59.9 ? 0 : Math.round(Math.pow(10, v / 20) * 1e5) / 1e5, unit: ' dB', dec: 1, step: 0.2, def: 1 });
    const map = {
      'transform.x': { min: -S.width, max: 2 * S.width, to: v => S.width / 2 + v * S.width, from: v => (v - S.width / 2) / S.width, unit: '', dec: 1, step: 1, def: 0 },
      'transform.y': { min: -S.height, max: 2 * S.height, to: v => S.height / 2 + v * S.height, from: v => (v - S.height / 2) / S.height, unit: '', dec: 1, step: 1, def: 0 },
      'transform.scale': { ...pc(0, 400), hard: 5000 }, 'transform.rotation': { ...num(-360, 360, 0, '°', 0.5, 1), hard: 36000 }, 'transform.opacity': pc(0, 100),
      volume: db(12), gain: num(-60, 40, 0, ' dB', 0.2, 1), pan: { min: -100, max: 100, to: v => v * 100, from: v => v / 100, unit: '', dec: 0, step: 1, def: 0 },
      fadeIn: sec, fadeOut: sec, audioFadeIn: sec, audioFadeOut: sec,
      'text.size': num(8, 600, 90, ' px'), 'text.outline': num(0, 40, 0, ' px', 0.5, 1), 'text.bgOpacity': pc(0, 100, 0.6), 'shape.w': num(2, 8000, 600, ' px'), 'shape.h': num(2, 8000, 300, ' px'), 'shape.strokeW': num(0, 200, 0, ' px'), 'shape.radius': num(0, 1000, 0, ' px')
    };
    if (map[path]) return map[path];
    const [k, a, b] = path.split(':'), type = k === 'lum' ? 'lumetri' : c.effects.find(e => e.id === a)?.type, p = type && EFFECTS[type].params.find(q => q.k === (k === 'lum' ? a : b));
    return p && { min: p.min, max: p.max, to: v => v, from: v => v, unit: p.unit, dec: p.step < 1 ? 2 : 0, step: (p.max - p.min) / 300, def: p.def, name: L(...p.name), anim: p.anim };
  },
  lum(c, make) { let e = c.effects.find(x => x.type === 'lumetri'); if (!e && make) { e = makeEffect('lumetri'); c.effects.push(e); } return e || (this._def || (this._def = makeEffect('lumetri'))); },
  get(c, path) { return path.startsWith('lum:') ? this.lum(c).p[path.slice(4)] : valAt(c, path, clamp(Player.time - c.start, 0, clipDur(c))); },
  // clips changed by a control: every selected clip that has the property
  targets(path) { const sel = Store.selectedClips(); return path.startsWith('fx:') ? sel.filter(c => getProp(c, path) !== undefined) : path.startsWith('lum:') ? sel.filter(c => VID(c)) : path === 'volume' || path === 'pan' || path === 'gain' || path.startsWith('audioFade') ? sel.filter(c => c.kind === 'audio') : /^(transform|fade)/.test(path) ? sel.filter(VID) : sel.filter(c => getProp(c, path) !== undefined); },
  set(path, v, label) {
    this.begin(label);
    for (const c of this.targets(path)) path.startsWith('lum:') ? (this.lum(c, true).p[path.slice(4)] = v) : setProp(c, path, v);
    this.refresh();
  },
  refresh() {
    if (!Player.playing) Player.sync(false); Player.render(); Timeline.queueVisuals();
    for (const c of Store.selectedClips()) { const el = Timeline.clipEls[c.id]; if (el) Timeline.updateFades(el, c); }
    this.values();
  },
  fmt(s, v) { const d = s.to(v); return s.unit === ' dB' && d <= -59.9 && s.def === 1 ? '-∞' : (Math.round(d * 10 ** s.dec) / 10 ** s.dec).toFixed(s.dec) + s.unit; },
  values() { // show values at the playhead without rebuilding the panel
    const c = Store.selectedClips()[0]; if (!c) return;
    for (const r of document.querySelectorAll('.pr[data-path]')) {
      const T = this.targets(r.dataset.path)[0]; if (!T) continue;
      const s = this.spec(r.dataset.path, T), v = this.get(T, r.dataset.path); if (!s || v === undefined) continue;
      const el = r.querySelector('.val'), sl = r.querySelector('input[type=range]'); if (el && !el.querySelector('input')) el.textContent = this.fmt(s, v); if (sl && document.activeElement !== sl || sl && !this.sliding) { sl.value = s.to(v); App.updateRange(sl); }
      const kd = r.querySelector('.kd'); if (kd) kd.classList.toggle('on', (T.kf[r.dataset.path] || []).some(k => Math.abs(k.t - (Player.time - T.start)) < frameDur() / 2));
    }
    document.getElementById('fxControls').style.setProperty('--ph', clamp((Player.time - c.start) / clipDur(c), 0, 1));
  },

  // ---------- rows
  row(c, path, name, o = {}) {
    const s = this.spec(path, c), an = !o.plain && (ANIM.has(path) || s.anim), k = c.kf[path], d = clipDur(c);
    const lane = o.plain ? '' : `<div class="lane" data-lane="${path}">${(k || []).map((q, i) => q.t >= -EPS && q.t <= d + EPS ? `<i class="${q.e || 'lin'} ${this.selKf && this.selKf.path === path && this.selKf.i === i && this.selKf.id === c.id ? 'sel' : ''}" data-i="${i}" style="left:${q.t / d * 100}%"></i>` : '').join('')}</div>`;
    return `<div class="pr" data-path="${path}"><div class="pl">${o.plain ? '' : an ? `<button class="sw ${k ? 'on' : ''}" title="${L('Włącz/wyłącz animację', 'Toggle animation')}">${icon('stopwatch')}</button>` : '<span class="sw"></span>'}<label>${name || s.name}</label><span class="val" title="${L('Przeciągnij lub kliknij', 'Drag or click')}">${this.fmt(s, this.get(c, path))}</span><input type="range" min="${s.min}" max="${s.max}" step="${s.dec ? 1 / 10 ** s.dec : 1}" value="${s.to(this.get(c, path))}">${k ? '<span class="kn"><button data-n="-1">◂</button><button class="kd" data-n="0">◆</button><button data-n="1">▸</button></span>' : ''}<button class="rs" title="${L('Resetuj', 'Reset')}">${icon('reset')}</button></div>${lane}</div>`;
  },
  sec(id, title, body, x = '') { return `<div class="fxs ${this.closed.has(id) ? 'shut' : ''}" data-sec="${id}"><div class="fxh"><b class="tw"></b>${x}<span>${title}</span></div><div class="fxb2">${body}</div></div>`; },
  check(path, name, v) { return `<label class="chk"><input type="checkbox" data-ck="${path}" ${v ? 'checked' : ''}>${name}</label>`; },
  color(path, name, v, pick) { return `<div class="cr"><label>${name}</label><input type="color" data-col="${path}" value="${v}">${pick ? `<button class="ib sm" data-pick="${path}" title="${L('Pobierz kolor z podglądu', 'Eyedropper')}">${icon('dropper')}</button>` : ''}</div>`; },

  render() {
    if (this.editing) return;
    this.renderControls(); this.renderLumetri(); this.renderGraphics(); this.renderSound(); this.values();
  },
  renderControls() {
    const el = document.getElementById('fxControls'), tx = Store.selTrans && Store.getTrans(Store.selTrans), sel = Store.selectedClips();
    if (tx) return this.renderTransition(el, tx);
    if (!sel.length) { el.innerHTML = `<div class="ins-empty">${L('(nie zaznaczono klipu)', '(no clip selected)')}</div>`; return; }
    // a linked pair shows both its picture and its sound
    const v = sel.find(VID), a = sel.find(c => c.kind === 'audio');
    let h = `<div class="ec-head"><div class="pl"><b>${escapeHtml((v || a).name)}</b>${sel.length > (v && a ? 2 : 1) ? `<em>${t('ins.multi', { n: sel.length })}</em>` : ''}</div><div class="lane ruler" id="ecRuler"></div></div>`;
    const fx = (c, aud) => c.effects.filter(e => !!EFFECTS[e.type].audio === aud).map((e) => {
      const d = EFFECTS[e.type], P = (k) => `fx:${e.id}:${k}`;
      const btn = `<button class="fxon ${e.on ? 'on' : ''}" data-fx="${e.id}" data-a="on" title="${L('Włącz/wyłącz efekt', 'Toggle effect')}">fx</button>`;
      const body = d.panel ? `<button class="btn sm" data-open="lumetri">${L('Otwórz panel Lumetri Color', 'Open Lumetri Color panel')}</button>` : d.params.map(p => p.type === 'color' ? this.color(P(p.k), L(...p.name), e.p[p.k], p.pick) : this.row(c, P(p.k))).join('') + (d.note ? `<p class="hint">${L(...d.note)}</p>` : '') || `<p class="hint">${L('Brak ustawień', 'No settings')}</p>`;
      return this.sec('fx' + e.id, fxName(e.type), body, btn).replace('</span></div>', `</span><span class="grow"></span><button class="rs2" data-fx="${e.id}" data-a="up" title="${L('Wyżej', 'Move up')}">▴</button><button class="rs2" data-fx="${e.id}" data-a="reset" title="${L('Resetuj', 'Reset')}">${icon('reset')}</button><button class="rs2" data-fx="${e.id}" data-a="del" title="${L('Usuń', 'Clear')}">${icon('x')}</button></div>`);
    }).join('');
    if (v) {
      h += `<h5>${L('Wideo', 'Video')}</h5>`;
      if (v.kind !== 'adjust') h += this.sec('motion', L('Ruch', 'Motion'), this.row(v, 'transform.x', L('Pozycja X', 'Position X')) + this.row(v, 'transform.y', L('Pozycja Y', 'Position Y')) + this.row(v, 'transform.scale', L('Skala', 'Scale')) + this.row(v, 'transform.rotation', L('Obrót', 'Rotation')) + `<div class="ckr">${this.check('transform.flipH', t('ins.flipH'), v.transform.flipH)}${this.check('transform.flipV', t('ins.flipV'), v.transform.flipV)}</div>`) +
        this.sec('opacity', L('Krycie', 'Opacity'), this.row(v, 'transform.opacity', L('Krycie', 'Opacity')) + `<div class="cr"><label>${L('Tryb mieszania', 'Blend Mode')}</label><select data-sel="blend">${Object.entries(BLEND).map(([k, n]) => `<option value="${k}" ${v.blend === k ? 'selected' : ''}>${L(n[0], n[1])}</option>`).join('')}</select></div>` + this.row(v, 'fadeIn', t('ins.fadeIn')) + this.row(v, 'fadeOut', t('ins.fadeOut')));
      if (isGraphic(v)) h += `<button class="btn sm wide" data-open="graphics">${L('Edytuj we Właściwościach grafiki', 'Edit in Essential Graphics')}</button>`;
      h += fx(v, false);
    }
    if (a) h += `<h5>Audio</h5>` + this.sec('volume', L('Głośność', 'Volume'), this.row(a, 'volume', L('Poziom', 'Level')) + this.row(a, 'gain', L('Wzmocnienie', 'Gain')) + this.row(a, 'audioFadeIn', t('ins.fadeIn')) + this.row(a, 'audioFadeOut', t('ins.fadeOut')) + this.check('muted', t('ins.mute'), a.muted)) + this.sec('panner', L('Panorama', 'Panner'), this.row(a, 'pan', L('Balans', 'Balance'))) + fx(a, true);
    const tm = sel.find(c => !isStill(c)); if (tm) h += this.sec('time', L('Czas', 'Time Remapping'), `<div class="cr"><label>${L('Prędkość', 'Speed')}</label><button class="btn sm" data-c="speed">${tm.reverse ? '-' : ''}${Math.round(tm.speed * 10000) / 100}%…</button></div>`);
    const sc = el.scrollTop; el.innerHTML = h; el.scrollTop = sc;
    this.bind(el);
  },
  renderTransition(el, tx) {
    const w = transWindow(tx), aud = !!TRANS[tx.type].audio;
    el.innerHTML = `<div class="ec-head"><div class="pl"><b>${transName(tx.type)}</b></div></div><div class="tform">
      <div class="cr"><label>${L('Przejście', 'Transition')}</label><select id="txType">${Object.keys(TRANS).filter(k => !!TRANS[k].audio === aud).map(k => `<option value="${k}" ${k === tx.type ? 'selected' : ''}>${transName(k)}</option>`).join('')}</select></div>
      <div class="cr"><label>${L('Czas trwania', 'Duration')}</label><input class="inp" id="txDur" value="${fmtTC(tx.dur)}"></div>
      ${w && w.a && w.b ? `<div class="cr"><label>${L('Wyrównanie', 'Alignment')}</label><select id="txAl">${[['center', L('Na środku cięcia', 'Center at Cut')], ['start', L('Początek na cięciu', 'Start at Cut')], ['end', L('Koniec na cięciu', 'End at Cut')]].map(([k, n]) => `<option value="${k}" ${(tx.align || 'center') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}
      <button class="btn sm" id="txDef">${L('Ustaw jako domyślny czas przejść', 'Set as default transition duration')}</button></div>`;
    const ch = (fn) => { Store.checkpoint(L('Ustawienia przejścia', 'Transition settings')); fn(Store.getTrans(tx.id)); Store.changed(); };
    el.querySelector('#txType').onchange = (e) => ch(x => { x.type = e.target.value; });
    el.querySelector('#txDur').onchange = (e) => { const v = parseTC(e.target.value, Store.project.settings.fps, tx.dur); if (v) ch(x => { x.dur = v; }); else this.render(); };
    const al = el.querySelector('#txAl'); if (al) al.onchange = (e) => ch(x => { x.align = e.target.value; });
    el.querySelector('#txDef').onclick = () => { App.settings.transDur = Store.getTrans(tx.id).dur; App.saveSettings(); toast(L('Zapisano', 'Saved')); };
  },

  bind(root) {
    root.querySelectorAll('.fxh').forEach(h => h.addEventListener('click', (e) => { if (e.target.closest('button')) return; const s = h.parentElement, id = s.dataset.sec; s.classList.toggle('shut') ? this.closed.add(id) : this.closed.delete(id); }));
    root.querySelectorAll('.pr').forEach(r => this.bindRow(r));
    root.querySelectorAll('[data-ck]').forEach(i => i.addEventListener('change', () => { this.set(i.dataset.ck, i.checked); this.end(); }));
    root.querySelectorAll('[data-col]').forEach(i => { i.addEventListener('input', () => this.set(i.dataset.col, i.value)); i.addEventListener('change', () => this.end()); });
    root.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { toast(L('Kliknij kolor w monitorze programu', 'Click a colour in the Program Monitor')); const c = Store.selectedClips().find(VID), id = b.dataset.pick.split(':')[1], e = c && c.effects.find(q => q.id === id); if (e) { e.on = false; Player.render(); } App.picker = (col) => { if (e) e.on = true; this.set(b.dataset.pick, col); this.end(); }; }));
    root.querySelectorAll('[data-sel]').forEach(s => s.addEventListener('change', () => { this.begin(); for (const c of Store.selectedClips().filter(VID)) setRaw(c, s.dataset.sel, s.value); this.end(); }));
    root.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => App.showPanel(b.dataset.open)));
    root.querySelectorAll('[data-c]').forEach(b => b.addEventListener('click', () => App.cmd(b.dataset.c)));
    root.querySelectorAll('[data-fx]').forEach(b => b.addEventListener('click', () => {
      const c = Store.selectedClips().find(x => x.effects.some(e => e.id === b.dataset.fx)); if (!c) return; const i = c.effects.findIndex(e => e.id === b.dataset.fx), e = c.effects[i];
      this.begin({ on: L('Włącz/wyłącz efekt', 'Toggle effect'), up: L('Kolejność efektów', 'Reorder effects'), reset: L('Resetuj efekt', 'Reset effect'), del: L('Usuń efekt', 'Clear effect') }[b.dataset.a]);
      const wipe = () => { for (const p in c.kf) if (p.startsWith(`fx:${e.id}:`)) delete c.kf[p]; };
      if (b.dataset.a === 'on') e.on = !e.on; else if (b.dataset.a === 'up') { if (i) { c.effects.splice(i, 1); c.effects.splice(i - 1, 0, e); } } else if (b.dataset.a === 'reset') { e.p = makeEffect(e.type).p; wipe(); } else { c.effects.splice(i, 1); wipe(); }
      this.end();
    }));
    const ru = root.querySelector('#ecRuler'); if (ru) { const go = (e) => { const c = Store.selectedClips()[0], r = ru.getBoundingClientRect(); Player.pause(); Player.seek(fq(c.start + clamp((e.clientX - r.left) / r.width, 0, 0.9999) * clipDur(c))); }; ru.addEventListener('mousedown', (e) => { go(e); const mv = (q) => go(q), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); }); }
  },
  bindRow(r) {
    const path = r.dataset.path, T = () => this.targets(path)[0], S = () => this.spec(path, T()), lim = (s, v) => s.hard ? clamp(v, s.min < 0 ? -s.hard : 0, s.hard) : /^transform\.[xy]$/.test(path) ? v : clamp(v, s.min, s.max);
    const val = r.querySelector('.val'), sl = r.querySelector('input[type=range]');
    App.updateRange(sl);
    sl.addEventListener('input', () => { this.sliding = true; App.updateRange(sl); this.set(path, S().from(+sl.value)); });
    sl.addEventListener('change', () => { this.sliding = false; if (this.editing) this.end(); });
    val.addEventListener('mousedown', (e) => {
      if (e.button || val.querySelector('input')) return; e.preventDefault();
      const s = S(), v0 = s.to(this.get(T(), path)); let moved = false;
      const mv = (q) => { const dx = q.clientX - e.clientX; if (!moved && Math.abs(dx) < 3) return; moved = true; this.set(path, s.from(lim(s, v0 + dx * s.step * (q.shiftKey ? 10 : q.ctrlKey ? 0.1 : 1)))); };
      const up = () => {
        removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (moved) return this.end();
        const i = document.createElement('input'); i.value = Math.round(v0 * 100) / 100; val.textContent = ''; val.appendChild(i); i.select(); let done = false;
        const ok = (save) => { if (done) return; done = true; const x = parseFloat(i.value.replace(',', '.')); i.remove(); if (save && !isNaN(x)) { this.set(path, s.from(lim(s, x))); this.end(); } else this.render(); };
        i.addEventListener('keydown', (q) => { q.stopPropagation(); if (q.key === 'Enter') ok(true); if (q.key === 'Escape') ok(false); }); i.addEventListener('blur', () => ok(true));
      };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
    r.querySelector('.rs').addEventListener('click', () => { this.begin(L('Resetuj', 'Reset')); for (const c of this.targets(path)) if (!path.startsWith('lum:')) delete c.kf[path]; this.set(path, S().def); this.end(); });
    const sw = r.querySelector('button.sw'); if (sw) sw.addEventListener('click', () => {
      this.begin(L('Animacja', 'Animation')); const on = !T().kf[path];
      for (const c of this.targets(path)) { const lt = clamp(Player.time - c.start, 0, clipDur(c)), v = valAt(c, path, lt); if (on) upsertKf(c, path, lt, v); else { delete c.kf[path]; setRaw(c, path, v); } }
      this.end();
    });
    r.querySelectorAll('.kn button').forEach(b => b.addEventListener('click', () => {
      const c = T(), lt = Player.time - c.start, k = c.kf[path] || [], n = +b.dataset.n;
      if (n) { const q = n < 0 ? [...k].reverse().find(x => x.t < lt - frameDur() / 2) : k.find(x => x.t > lt + frameDur() / 2); if (q) { Player.pause(); Player.seek(c.start + q.t); } return; }
      this.begin(L('Klatka kluczowa', 'Keyframe')); const i = k.findIndex(x => Math.abs(x.t - lt) < frameDur() / 2);
      if (i >= 0) this.removeKf(c, path, i); else upsertKf(c, path, clamp(lt, 0, clipDur(c)), valAt(c, path, lt)); this.end();
    }));
    const lane = r.querySelector('.lane'); if (!lane) return;
    lane.querySelectorAll('i').forEach(d => {
      const i = +d.dataset.i;
      d.addEventListener('mousedown', (e) => {
        if (e.button) return; e.preventDefault(); e.stopPropagation(); const c = T(), k0 = clone(c.kf[path]), W = lane.clientWidth; this.selKf = { id: c.id, path, i }; App.focus = 'source';
        document.querySelectorAll('.lane i.sel').forEach(x => x.classList.remove('sel')); d.classList.add('sel');
        const mv = (q) => { if (Math.abs(q.clientX - e.clientX) < 3 && !this.editing) return; this.begin(L('Przesuń klatkę kluczową', 'Move keyframe')); const lo = i ? k0[i - 1].t + frameDur() : 0, hi = k0[i + 1] ? k0[i + 1].t - frameDur() : clipDur(c), n = clamp(fq(c.start + k0[i].t + (q.clientX - e.clientX) / W * clipDur(c)) - c.start, lo, Math.max(lo, hi)); c.kf[path][i].t = r5(n); d.style.left = n / clipDur(c) * 100 + '%'; this.refresh(); };
        const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (this.editing) this.end(); };
        addEventListener('mousemove', mv); addEventListener('mouseup', up);
      });
      d.addEventListener('contextmenu', (e) => {
        e.preventDefault(); const ip = (m) => () => { this.begin(L('Interpolacja', 'Interpolation')); T().kf[path][i].e = m; this.end(); }, cur = T().kf[path][i].e || 'lin';
        App.showCtx(e.clientX, e.clientY, [{ label: L('Liniowa', 'Linear'), chk: cur === 'lin', fn: ip('lin') }, { label: 'Ease In / Ease Out', chk: cur === 'ease', fn: ip('ease') }, { label: L('Wstrzymaj (Hold)', 'Hold'), chk: cur === 'hold', fn: ip('hold') }, '-', { label: L('Usuń klatkę kluczową', 'Clear'), fn: () => { this.begin(L('Usuń klatkę kluczową', 'Delete keyframe')); this.removeKf(T(), path, i); this.end(); } }]);
      });
    });
  },
  removeKf(c, path, i) { const k = c.kf[path], v = k[i].v; k.splice(i, 1); if (!k.length) { delete c.kf[path]; setRaw(c, path, v); } this.selKf = null; },
  deleteSelKf() { const s = this.selKf, c = s && Store.getClip(s.id); if (!c || !c.kf[s.path] || !c.kf[s.path][s.i]) return false; this.begin(L('Usuń klatkę kluczową', 'Delete keyframe')); this.removeKf(c, s.path, s.i); this.end(); return true; },

  // ---------------------------------------------------------------- Lumetri Color
  renderLumetri() {
    const el = document.getElementById('lumetri'); if (!el.classList.contains('active')) return;
    const c = Store.selectedClips().find(x => VID(x)); if (!c) { el.innerHTML = `<div class="ins-empty">${L('Zaznacz klip, aby poprawić kolory', 'Select a clip to adjust its colour')}</div>`; return; }
    const e = this.lum(c), p = e.p, R = (...ks) => ks.map(k => this.row(c, 'lum:' + k, null, { plain: true })).join(''), S = Store.scrollLum || 0;
    const wheel = (k, n) => `<div class="wheel"><small>${n}</small><canvas width="104" height="104" data-wh="${k}"></canvas><input type="range" min="-100" max="100" value="${p[k][2] * 100}" data-wl="${k}"></div>`;
    el.innerHTML = `<div class="ec-head"><b>${escapeHtml(c.name)}</b><span class="grow"></span><button class="fxon ${e.on ? 'on' : ''}" id="lumOn">fx</button><button class="rs2" id="lumReset" title="${L('Resetuj', 'Reset')}">${icon('reset')}</button></div>` +
      this.sec('lb', L('Korekcja podstawowa', 'Basic Correction'), `<div class="cr"><label>LUT</label><button class="btn sm" id="lutPick">${p.lut ? escapeHtml(p.lut.split(/[\\/]/).pop()) : L('Wybierz .cube…', 'Browse .cube…')}</button>${p.lut ? `<button class="rs2" id="lutX">${icon('x')}</button>` : ''}</div><h6>${L('Kolor', 'Color')}</h6>` + R('temp', 'tint', 'sat') + `<h6>${L('Światło', 'Light')}</h6>` + R('exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks')) +
      this.sec('lc', L('Kreatywne', 'Creative'), `<div class="cr"><label>Look</label><select id="look">${Object.entries(LOOKS).map(([k, n]) => `<option value="${k}" ${p.look === k ? 'selected' : ''}>${L(...n)}</option>`).join('')}</select></div>` + R('lookAmt', 'faded', 'sharpen', 'vibrance', 'csat')) +
      this.sec('lk', L('Krzywe', 'Curves'), `<div class="seg cs">${[['m', '#ddd'], ['r', '#f55'], ['g', '#5c5'], ['b', '#58f']].map(([k, q]) => `<button data-cv="${k}" class="${this.curve === k ? 'on' : ''}"><i style="background:${q}"></i></button>`).join('')}</div><canvas id="curve" width="256" height="256"></canvas><p class="hint">${L('Klik: dodaj punkt, dwuklik: usuń', 'Click to add a point, double-click to remove')}</p>`) +
      this.sec('lw', L('Koła kolorów', 'Color Wheels'), `<div class="wheels">${wheel('wShadow', L('Cienie', 'Shadows'))}${wheel('wMid', L('Półtony', 'Midtones'))}${wheel('wHigh', L('Światła', 'Highlights'))}</div>`) + this.sec('lv', L('Winieta', 'Vignette'), R('vignette'));
    this.bind(el);
    const ch = (fn, lab) => { this.begin(lab || 'Lumetri Color'); for (const x of Store.selectedClips().filter(q => VID(q))) fn(this.lum(x, true)); this.end(); };
    const $ = (s) => el.querySelector(s);
    $('#lumOn').onclick = () => ch(x => { x.on = !x.on; }); $('#lumReset').onclick = () => ch(x => { x.p = makeEffect('lumetri').p; }); $('#look').onchange = (q) => ch(x => { x.p.look = q.target.value; });
    $('#lutPick').onclick = async () => { const f = await window.api.openDialog({ filters: [{ name: 'LUT (.cube)', extensions: ['cube'] }] }); if (!f) return; if (!(await loadCube(f))) return toast(L('Nie udało się wczytać LUT', 'Could not read the LUT'), true); ch(x => { x.p.lut = f; }); };
    if (p.lut) $('#lutX').onclick = () => ch(x => { x.p.lut = ''; });
    el.querySelectorAll('[data-cv]').forEach(b => { b.onclick = () => { this.curve = b.dataset.cv; this.renderLumetri(); }; });
    this.bindCurve($('#curve')); el.querySelectorAll('[data-wh]').forEach(w => this.bindWheel(w));
    el.querySelectorAll('[data-wl]').forEach(i => { App.updateRange(i); i.oninput = () => { this.begin('Lumetri Color'); App.updateRange(i); for (const x of Store.selectedClips().filter(q => VID(q))) this.lum(x, true).p[i.dataset.wl][2] = +i.value / 100; this.refresh(); }; i.onchange = () => this.end(); i.ondblclick = () => { ch(x => { x.p[i.dataset.wl][2] = 0; }); }; });
  },
  bindCurve(cv) {
    const ctx = cv.getContext('2d'), c = () => Store.selectedClips().find(x => VID(x)), pts = () => this.lum(c()).p.curves[this.curve], N = 256;
    const draw = () => { ctx.fillStyle = '#161616'; ctx.fillRect(0, 0, N, N); ctx.strokeStyle = '#333'; ctx.beginPath(); for (let i = 1; i < 4; i++) { ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, N); ctx.moveTo(0, i * 64); ctx.lineTo(N, i * 64); } ctx.moveTo(0, N); ctx.lineTo(N, 0); ctx.stroke(); const T = curveTable(pts()); ctx.strokeStyle = { m: '#ddd', r: '#f55', g: '#5c5', b: '#58f' }[this.curve]; ctx.lineWidth = 2; ctx.beginPath(); T.forEach((v, i) => ctx.lineTo(i, (1 - v) * 255)); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = '#fff'; for (const [x, y] of pts()) { ctx.beginPath(); ctx.arc(x * 255, (1 - y) * 255, 4, 0, 7); ctx.fill(); } };
    const at = (e) => { const r = cv.getBoundingClientRect(); return [c01((e.clientX - r.left) / r.width), c01(1 - (e.clientY - r.top) / r.height)]; }, near = (x, y) => pts().findIndex(p => Math.hypot(p[0] - x, p[1] - y) < 0.06);
    const put = (P) => { for (const x of Store.selectedClips().filter(q => VID(q))) this.lum(x, true).p.curves[this.curve] = clone(P); this.refresh(); draw(); };
    cv.onmousedown = (e) => { const [x, y] = at(e); this.begin(L('Krzywa', 'Curve')); let P = clone(pts()), i = near(x, y); if (i < 0) { P.push([x, y]); P.sort((a, b) => a[0] - b[0]); i = P.findIndex(p => p[0] === x); put(P); } const mv = (q) => { const [a, b] = at(q); P[i] = [clamp(a, i ? P[i - 1][0] + 0.01 : 0, i < P.length - 1 ? P[i + 1][0] - 0.01 : 1), b]; put(P); }, up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); this.end(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); };
    cv.ondblclick = (e) => { const i = near(...at(e)), P = clone(pts()); if (i > 0 && i < P.length - 1) { this.begin(L('Krzywa', 'Curve')); P.splice(i, 1); put(P); this.end(); } };
    draw();
  },
  bindWheel(cv) {
    const k = cv.dataset.wh, ctx = cv.getContext('2d'), R = 50, c = () => Store.selectedClips().find(x => VID(x));
    const draw = () => { ctx.clearRect(0, 0, 104, 104); const g = ctx.createConicGradient(0, 52, 52); ['#f33', '#f3f', '#33f', '#3ff', '#3f3', '#ff3', '#f33'].forEach((q, i) => g.addColorStop(i / 6, q)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(52, 52, R, 0, 7); ctx.fill(); const d = ctx.createRadialGradient(52, 52, 4, 52, 52, R); d.addColorStop(0, '#3a3a3a'); d.addColorStop(0.86, 'rgba(50,50,50,.82)'); d.addColorStop(0.9, 'rgba(50,50,50,0)'); ctx.fillStyle = d; ctx.fill(); const [x, y] = this.lum(c()).p[k]; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(52 + x * R, 52 - y * R, 5, 0, 7); ctx.stroke(); };
    const put = (x, y) => { const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } this.begin(L('Koło kolorów', 'Color wheel')); for (const q of Store.selectedClips().filter(z => VID(z))) { const w = this.lum(q, true).p[k]; w[0] = round3(x); w[1] = round3(y); } this.refresh(); draw(); };
    cv.onmousedown = (e) => { const r = cv.getBoundingClientRect(), mv = (q) => put((q.clientX - r.left - r.width / 2) / (r.width / 2), -(q.clientY - r.top - r.height / 2) / (r.height / 2)), up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); this.end(); }; mv(e); addEventListener('mousemove', mv); addEventListener('mouseup', up); };
    cv.ondblclick = () => { put(0, 0); this.end(); };
    draw();
  },

  // ---------------------------------------------------------------- Essential Graphics
  renderGraphics() {
    const el = document.getElementById('graphics'); if (!el.classList.contains('active')) return;
    const c = Store.selectedClips().find(isGraphic); let h = '';
    if (c && c.kind === 'text') {
      const x = c.text;
      h = this.sec('gt', L('Tekst', 'Text'), `<textarea class="inp" id="gTxt">${escapeHtml(x.content)}</textarea><div class="cr"><label>${t('ins.font')}</label><select data-tx="font">${[...new Set([x.font, ...(this.sysFonts || FONTS)])].map(f => `<option ${f === x.font ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('')}</select></div>` + this.row(c, 'text.size', t('ins.size'), { plain: true }) +
        `<div class="cr"><button class="btn sm ${x.bold ? 'on' : ''}" data-tg="bold"><b>B</b></button><button class="btn sm ${x.italic ? 'on' : ''}" data-tg="italic"><i>I</i></button><span class="grow"></span>${['left', 'center', 'right'].map(a => `<button class="btn sm ${x.align === a ? 'on' : ''}" data-al="${a}">${t('ins.' + a)}</button>`).join('')}</div>`) +
        this.sec('ga', L('Wygląd', 'Appearance'), this.color('text.color', L('Wypełnienie', 'Fill'), x.color) + this.color('text.outlineColor', L('Obrys', 'Stroke'), x.outlineColor || '#000000') + this.row(c, 'text.outline', L('Grubość obrysu', 'Stroke Width'), { plain: true }) + this.check('text.bgOn', t('ins.bgOn'), x.bgOn) + this.color('text.bg', L('Tło', 'Background'), x.bg) + this.row(c, 'text.bgOpacity', L('Krycie tła', 'Background Opacity'), { plain: true }) + this.check('text.shadow', t('ins.shadow'), x.shadow));
    } else if (c) {
      const s = c.shape;
      h = this.sec('gs', L('Kształt', 'Shape'), `<div class="cr"><label>${L('Typ', 'Type')}</label><select id="shType"><option value="rect" ${s.type === 'rect' ? 'selected' : ''}>${L('Prostokąt', 'Rectangle')}</option><option value="ellipse" ${s.type === 'ellipse' ? 'selected' : ''}>${L('Elipsa', 'Ellipse')}</option></select></div>` + this.row(c, 'shape.w', t('proj.width'), { plain: true }) + this.row(c, 'shape.h', t('proj.height'), { plain: true }) + this.row(c, 'shape.radius', L('Zaokrąglenie', 'Corner Radius'), { plain: true }) + this.check('shape.fillOn', L('Wypełnienie', 'Fill'), s.fillOn !== false) + this.color('shape.fill', L('Kolor wypełnienia', 'Fill Color'), s.fill) + this.color('shape.stroke', L('Obrys', 'Stroke'), s.stroke) + this.row(c, 'shape.strokeW', L('Grubość obrysu', 'Stroke Width'), { plain: true }));
    }
    if (c) h += this.sec('gal', L('Wyrównanie i przekształcenie', 'Align and Transform'), `<div class="cr">${[['l', '⇤'], ['cx', '↔'], ['r', '⇥'], ['t', '⤒'], ['cy', '↕'], ['b', '⤓']].map(([k, s]) => `<button class="btn sm" data-ag="${k}">${s}</button>`).join('')}</div>` + [['transform.x', t('ins.posX')], ['transform.y', t('ins.posY')], ['transform.scale', t('ins.scale')], ['transform.rotation', t('ins.rotation')], ['transform.opacity', t('ins.opacity')]].map(([p, n]) => this.row(c, p, n, { plain: true })).join(''));
    h += this.sec('gb', L('Przeglądaj – gotowe napisy', 'Browse – title templates'), `<div class="text-presets">${Object.keys(TEXT_PRESETS).map(k => `<div class="text-preset" draggable="true" data-tp="${k}"><span style="${App.textCss(TEXT_PRESETS[k])}">${t('text.' + k)}</span></div>`).join('')}</div><div class="cr"><button class="btn sm" data-c="newRect">${icon('rect')} ${L('Prostokąt', 'Rectangle')}</button><button class="btn sm" data-c="newEllipse">${icon('ellipse')} ${L('Elipsa', 'Ellipse')}</button></div>`);
    el.innerHTML = h; this.bind(el);
    const all = (fn) => { this.begin(L('Edytuj grafikę', 'Edit graphic')); for (const q of Store.selectedClips().filter(isGraphic)) fn(q); this.refresh(); };
    const ta = el.querySelector('#gTxt'); if (ta) { ta.oninput = () => all(q => { if (q.text) q.text.content = ta.value; }); ta.onchange = () => this.end(); ta.onkeydown = (e) => e.stopPropagation(); }
    el.querySelectorAll('[data-tx]').forEach(s => { s.onchange = () => { all(q => { if (q.text) q.text[s.dataset.tx] = s.value; }); this.end(); }; });
    el.querySelectorAll('[data-tg]').forEach(b => { b.onclick = () => { const v = !c.text[b.dataset.tg]; all(q => { if (q.text) q.text[b.dataset.tg] = v; }); this.end(); }; });
    el.querySelectorAll('[data-al]').forEach(b => { b.onclick = () => { all(q => { if (q.text) q.text.align = b.dataset.al; }); this.end(); }; });
    const st = el.querySelector('#shType'); if (st) st.onchange = () => { all(q => { if (q.shape) q.shape.type = st.value; }); this.end(); };
    el.querySelectorAll('[data-ag]').forEach(b => { b.onclick = () => { const S = Store.project.settings, k = b.dataset.ag; all(q => { const bb = graphicSize(q).box, s = q.transform.scale, mx = (0.5 - bb.w * s / S.width / 2), my = (0.5 - bb.h * s / S.height / 2); if (k === 'cx') setProp(q, 'transform.x', 0); if (k === 'cy') setProp(q, 'transform.y', 0); if (k === 'l') setProp(q, 'transform.x', -mx); if (k === 'r') setProp(q, 'transform.x', mx); if (k === 't') setProp(q, 'transform.y', -my); if (k === 'b') setProp(q, 'transform.y', my); }); this.end(); }; });
    el.querySelectorAll('[data-tp]').forEach(d => { d.onclick = () => App.addText(d.dataset.tp); d.ondragstart = (e) => { e.dataTransfer.setData('text/vc', '1'); Panels.dragItem = { text: d.dataset.tp }; }; });
    if (!this.sysFonts && window.queryLocalFonts) { this.sysFonts = FONTS; window.queryLocalFonts().then(f => { this.sysFonts = [...new Set(f.map(x => x.family))]; }).catch(() => {}); }
  },

  // ---------------------------------------------------------------- Essential Sound
  renderSound() {
    const el = document.getElementById('sound'); if (!el.classList.contains('active')) return;
    const list = Store.selectedClips().filter(c => c.kind === 'audio'), c = list[0]; if (!c) { el.innerHTML = `<div class="ins-empty">${L('Zaznacz klip audio', 'Select an audio clip')}</div>`; return; }
    const roles = [['dialog', L('Dialog', 'Dialogue')], ['music', L('Muzyka', 'Music')], ['sfx', 'SFX'], ['amb', L('Tło dźwiękowe', 'Ambience')]];
    el.innerHTML = this.sec('sr', L('Typ dźwięku', 'Audio Type'), `<div class="seg">${roles.map(([k, n]) => `<button data-role="${k}" class="${c.role === k ? 'on' : ''}">${n}</button>`).join('')}</div>`) +
      this.sec('sl', L('Głośność', 'Loudness'), `<button class="btn sm wide" id="sNorm">${L('Wyrównaj głośność (Auto-Match)', 'Auto-Match loudness')}</button>` + this.row(c, 'volume', L('Poziom', 'Level'), { plain: true }) + this.row(c, 'pan', L('Panorama', 'Pan'), { plain: true })) +
      (c.role === 'music' ? this.sec('sd', 'Ducking', `<p class="hint">${L('Ścisza muzykę tam, gdzie klipy oznaczone jako Dialog mają dźwięk.', 'Lowers the music wherever clips marked as Dialogue have sound.')}</p><div class="cr"><label>${L('Ściszenie', 'Duck Amount')}</label><select id="dAmt">${[-6, -9, -12, -18, -24].map(v => `<option value="${v}" ${v === -12 ? 'selected' : ''}>${v} dB</option>`).join('')}</select><button class="btn sm" id="dGo">${L('Generuj klatki kluczowe', 'Generate Keyframes')}</button></div>`) : '') +
      this.sec('sf', L('Napraw i popraw', 'Repair and Clarity'), `<div class="btns">${[['denoise', L('Redukuj szum', 'Reduce Noise')], ['highpass', L('Usuń dudnienie', 'Reduce Rumble')], ['compressor', L('Dynamika', 'Dynamics')], ['eq', 'EQ'], ['bass', t('ins.bass')], ['treble', t('ins.treble')]].map(([k, n]) => `<button class="btn sm ${c.effects.some(e => e.type === k) ? 'on' : ''}" data-ae="${k}">${n}</button>`).join('')}</div>`);
    this.bind(el);
    const all = (lab, fn) => { this.begin(lab); for (const q of Store.selectedClips().filter(x => x.kind === 'audio')) fn(q); this.end(); };
    el.querySelectorAll('[data-role]').forEach(b => { b.onclick = () => all(L('Typ dźwięku', 'Audio type'), q => { q.role = q.role === b.dataset.role ? null : b.dataset.role; }); });
    const has = (k) => c.effects.some(e => e.type === k); el.querySelectorAll('[data-ae]').forEach(b => { b.onclick = () => { const off = has(b.dataset.ae); all(b.textContent, q => { if (off) q.effects = q.effects.filter(e => e.type !== b.dataset.ae); else if (!q.effects.some(e => e.type === b.dataset.ae)) q.effects.push(makeEffect(b.dataset.ae)); }); }; });
    el.querySelector('#sNorm').onclick = () => all('Auto-Match', q => { const pk = MediaLib.cache[q.mediaId]?.peaks; if (!pk) return; let s = 0, n = 0; for (let i = Math.floor(q.in * 100); i < Math.min(pk.length, q.out * 100); i++) if (pk[i] > 0.01) { s += pk[i] ** 2; n++; } if (!n) return; const tg = { dialog: -12, music: -16, sfx: -14, amb: -22 }[q.role] ?? -14; q.gain = Math.round(Math.min(tg - 20 * Math.log10(Math.sqrt(s / n)), -1 - 20 * Math.log10(Edit.peakOf(q))) * 10) / 10; });
    const dg = el.querySelector('#dGo'); if (dg) dg.onclick = () => { const a = Math.pow(10, +el.querySelector('#dAmt').value / 20), sp = App.speech(); if (!sp.length) return toast(L('Oznacz klipy z mową jako Dialog', 'Mark the speech clips as Dialogue'), true); all('Ducking', q => { if (q.role !== 'music') return; const b = q.kf.volume ? Math.max(...q.kf.volume.map(k => k.v)) : q.volume, d = clipDur(q); const kf = []; for (const [s, e] of sp) { const x = s - q.start, y = e - q.start; if (y < 0 || x > d) continue; kf.push([x - 0.3, b], [x, b * a], [y, b * a], [y + 0.5, b]); } delete q.kf.volume; if (kf.length) { q.volume = b; const lv = (z) => { let g = b; for (let i = 0; i < kf.length; i += 4) { const [A, B, C, D] = kf.slice(i, i + 4); const m = z <= A[0] || z >= D[0] ? b : z < B[0] ? b + (B[1] - b) * (z - A[0]) / 0.3 : z <= C[0] ? b * a : b * a + (b - b * a) * (z - C[0]) / 0.5; g = Math.min(g, m); } return g; }; for (const z of [0, ...kf.map(k => k[0]), d]) if (z >= 0 && z <= d) upsertKf(q, 'volume', z, round3(lv(z)), 'lin'); } }); };
  }
};
