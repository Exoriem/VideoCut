// Inspector (properties panel)
const FONTS = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Consolas', 'Segoe Script', 'Bahnschrift', 'Candara', 'Calibri', 'Cambria'];

const Inspector = {
  el: null,
  collapsed: new Set(),
  editing: false,

  init() {
    this.el = document.getElementById('inspector');
    Store.on('selection', () => this.render());
    Store.on('change', (o) => { if (!o || !o.live) this.render(); });
    this.render();
  },

  begin() { if (!this.editing) { Store.checkpoint(); this.editing = true; } },
  end() { this.editing = false; Store.changed({ live: false }); },

  // apply to every selected clip; ripple neighbours if duration changes
  apply(fn, opts = {}) {
    this.begin();
    for (const c of Store.selectedClips()) {
      const oldEnd = clipEnd(c);
      fn(c);
      const newEnd = clipEnd(c);
      if (Math.abs(newEnd - oldEnd) > 0.0005 && opts.ripple) {
        const delta = newEnd - oldEnd;
        for (const o of Store.project.clips) if (o !== c && o.trackId === c.trackId && o.start >= oldEnd - 0.001 && !Store.selection.has(o.id)) o.start = round3(Math.max(0, o.start + delta));
      }
    }
    Player.textCache = {};
    if (!Player.playing) { Player.sync(false); Player.render(); }
    if (opts.rerenderTimeline) Timeline.render(); else Timeline.queueVisuals();
    for (const c of Store.selectedClips()) { const el = Timeline.clipEls[c.id]; if (el) { Timeline.positionClip(el, c); Timeline.updateFades(el, c); } }
    App.updateTime();
  },

  render() {
    if (this.editing) return;
    const sel = Store.selectedClips();
    if (!sel.length) {
      this.el.innerHTML = `<div class="ins-empty">${icon('sliders')}<div>${t('ins.empty')}</div></div>`;
      return;
    }
    const c = sel[0];
    const m = Store.getMedia(c.mediaId);
    const visual = c.kind !== 'audio';
    const hasAudio = c.kind === 'audio' || (c.kind === 'video' && m && m.hasAudio && !c.audioDetached);
    const timed = c.kind === 'video' || c.kind === 'audio';
    const color = { video: 'var(--video-clip)', audio: 'var(--audio-clip)', image: 'var(--image-clip)', text: 'var(--text-clip)' }[c.kind];
    let h = `<div class="ins-clipname"><span class="dot" style="background:${color}"></span><b>${escapeHtml(c.kind === 'text' ? (c.text.content || '').split('\n')[0] : c.name)}</b></div>`;
    if (sel.length > 1) h += `<div class="ins-clipname ins-info">${t('ins.multi', { n: sel.length })}</div>`;

    // clip info
    h += this.sec('clip', t('ins.clip'), `
      <div class="ins-row two"><label>${t('ins.start')}</label><span class="timecode">${fmtTime(c.start)}</span></div>
      ${(c.kind === 'image' || c.kind === 'text')
        ? this.slider('dur', t('ins.imageDuration'), clipDur(c), 0.2, 60, 0.1, 's')
        : `<div class="ins-row two"><label>${t('ins.duration')}</label><span class="timecode">${fmtTime(clipDur(c))}</span></div>`}
      ${m ? `<div class="ins-info">${escapeHtml(m.path)}<br>${m.width ? m.width + '×' + m.height + ' · ' : ''}${m.fps && m.type === 'video' ? Math.round(m.fps * 100) / 100 + ' fps · ' : ''}${m.type !== 'image' ? fmtTime(m.duration) : ''}</div>` : ''}
    `);

    if (c.kind === 'text') {
      const tx = c.text;
      h += this.sec('text', t('ins.text'), `
        <textarea class="inp" data-k="text.content">${escapeHtml(tx.content)}</textarea>
        <div class="ins-row two"><label>${t('ins.font')}</label><select data-k="text.font">${FONTS.map(f => `<option ${f === tx.font ? 'selected' : ''} style="font-family:'${f}'">${f}</option>`).join('')}</select></div>
        ${this.slider('text.size', t('ins.size'), tx.size, 10, 400, 1, 'px')}
        <div class="ins-row two"><label>${t('ins.textColor')}</label><div class="field-row"><input type="color" data-k="text.color" value="${tx.color}">
          <button class="btn sm ${tx.bold ? 'on' : ''}" data-toggle="text.bold"><b>B</b></button>
          <button class="btn sm ${tx.italic ? 'on' : ''}" data-toggle="text.italic"><i>I</i></button>
          <button class="btn sm ${tx.shadow ? 'on' : ''}" data-toggle="text.shadow">${t('ins.shadow')}</button></div></div>
        <div class="ins-row two"><label>${t('ins.align')}</label><div class="seg">
          ${['left', 'center', 'right'].map(a => `<button class="${tx.align === a ? 'on' : ''}" data-set="text.align" data-v="${a}">${t('ins.' + a)}</button>`).join('')}</div></div>
        ${this.slider('text.outline', t('ins.outline'), tx.outline, 0, 20, 0.5, 'px')}
        <div class="ins-row two"><label>${t('ins.outline')}</label><input type="color" data-k="text.outlineColor" value="${tx.outlineColor || '#000000'}"></div>
        <label class="chk"><input type="checkbox" data-k="text.bgOn" ${tx.bgOn ? 'checked' : ''}>${t('ins.bgOn')}</label>
        <div class="ins-row two"><label>${t('ins.bgColor')}</label><input type="color" data-k="text.bg" value="${tx.bg}"></div>
        ${this.slider('text.bgOpacity', t('ins.opacity'), tx.bgOpacity ?? 0.6, 0, 1, 0.01, '%')}
      `);
    }

    if (timed) {
      const chips = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map(s => `<button class="chip ${Math.abs(c.speed - s) < 0.001 ? 'on' : ''}" data-speed="${s}">${s}x</button>`).join('');
      h += this.sec('speed', t('ins.speed'), `
        ${this.slider('speed', t('ins.speed'), c.speed, 0.1, 8, 0.05, 'x')}
        <div class="speed-chips">${chips}</div>
        <label class="chk"><input type="checkbox" data-k="reverse" ${c.reverse ? 'checked' : ''}>${icon('reverse')} ${t('ins.reverse')}</label>
        <label class="chk"><input type="checkbox" data-k="preservePitch" ${c.preservePitch !== false ? 'checked' : ''}>${t('ins.preservePitch')}</label>
      `);
    }

    if (hasAudio || (c.kind === 'video' && c.audioDetached)) {
      h += this.sec('audio', t('ins.audio'), c.kind === 'video' && c.audioDetached ? `<div class="ins-info">${t('ins.audioDetached')}</div>` : `
        ${this.slider('volume', t('ins.volume'), c.volume, 0, 3, 0.01, '%')}
        <label class="chk"><input type="checkbox" data-k="muted" ${c.muted ? 'checked' : ''}>${t('ins.mute')}</label>
        ${this.slider('audioFadeIn', t('ins.fadeIn'), c.audioFadeIn, 0, 10, 0.1, 's')}
        ${this.slider('audioFadeOut', t('ins.fadeOut'), c.audioFadeOut, 0, 10, 0.1, 's')}
        ${this.slider('bass', t('ins.bass'), c.bass, -15, 15, 0.5, 'dB')}
        ${this.slider('treble', t('ins.treble'), c.treble, -15, 15, 0.5, 'dB')}
        ${c.kind === 'video' ? `<div class="btn-row"><button class="btn sm" data-cmd="detach">${icon('unlink')} ${t('tl.detach')}</button></div>` : ''}
      `);
    }

    if (visual) {
      const tf = c.transform;
      h += this.sec('transform', t('ins.transform'), `
        ${this.slider('transform.scale', t('ins.scale'), tf.scale, 0.05, 5, 0.01, '%')}
        ${this.slider('transform.x', t('ins.posX'), tf.x, -1, 1, 0.005, '%')}
        ${this.slider('transform.y', t('ins.posY'), tf.y, -1, 1, 0.005, '%')}
        ${this.slider('transform.rotation', t('ins.rotation'), tf.rotation, -180, 180, 1, '°')}
        ${this.slider('transform.opacity', t('ins.opacity'), tf.opacity, 0, 1, 0.01, '%')}
        ${c.kind !== 'text' ? `<div class="btn-row">
          <button class="btn sm ${tf.flipH ? 'on' : ''}" data-toggle="transform.flipH">⇋ ${t('ins.flipH')}</button>
          <button class="btn sm ${tf.flipV ? 'on' : ''}" data-toggle="transform.flipV">⇵ ${t('ins.flipV')}</button></div>` : ''}
        <div class="btn-row"><button class="btn sm" data-reset="transform">${icon('reset')} ${t('ins.resetTransform')}</button></div>
      `);
      h += this.sec('fades', t('ins.fades'), `
        ${this.slider('fadeIn', t('ins.fadeIn'), c.fadeIn, 0, 10, 0.1, 's')}
        ${this.slider('fadeOut', t('ins.fadeOut'), c.fadeOut, 0, 10, 0.1, 's')}
      `);
    }
    if (c.kind === 'video' || c.kind === 'image') {
      const fx = c.fx;
      h += this.sec('fx', t('ins.color'), `
        ${this.slider('fx.brightness', t('ins.brightness'), fx.brightness, -1, 1, 0.01, '')}
        ${this.slider('fx.contrast', t('ins.contrast'), fx.contrast, 0, 3, 0.01, '')}
        ${this.slider('fx.saturation', t('ins.saturation'), fx.saturation, 0, 3, 0.01, '')}
        ${this.slider('fx.hue', t('ins.hue'), fx.hue, -180, 180, 1, '°')}
        ${this.slider('fx.blur', t('ins.blur'), fx.blur, 0, 40, 0.5, 'px')}
        ${this.slider('fx.grayscale', t('ins.grayscale'), fx.grayscale, 0, 1, 0.01, '%')}
        ${this.slider('fx.sepia', t('ins.sepia'), fx.sepia, 0, 1, 0.01, '%')}
        ${this.slider('fx.vignette', t('ins.vignette'), fx.vignette, 0, 1, 0.01, '%')}
        ${this.slider('fx.pixelate', t('ins.pixelate'), fx.pixelate, 0, 80, 1, 'px')}
        <label class="chk"><input type="checkbox" data-k="fx.invert" ${fx.invert ? 'checked' : ''}>${t('ins.invert')}</label>
        <div class="btn-row"><button class="btn sm" data-reset="fx">${icon('reset')} ${t('ins.resetFx')}</button></div>
      `);
    }
    this.el.innerHTML = h;
    this.bind(c);
  },

  sec(id, title, body) {
    return `<div class="ins-sec ${this.collapsed.has(id) ? 'collapsed' : ''}" data-sec="${id}"><div class="ins-sec-head">${title}<svg class="ic chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6"/></svg></div><div class="ins-sec-body">${body}</div></div>`;
  },
  slider(k, label, v, min, max, step, unit) {
    return `<div class="ins-row"><label title="${label}">${label}</label><input type="range" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${v}" data-unit="${unit}"><input class="num" data-num="${k}" value="${this.fmt(v, unit)}" data-unit="${unit}"></div>`;
  },
  fmt(v, unit) {
    if (unit === '%') return Math.round(v * 100) + '%';
    if (unit === 'x') return (Math.round(v * 100) / 100) + 'x';
    if (unit === 's') return (Math.round(v * 10) / 10) + 's';
    if (unit === '°') return Math.round(v) + '°';
    if (unit === 'dB') return (v > 0 ? '+' : '') + v + 'dB';
    return String(Math.round(v * 100) / 100);
  },
  parse(s, unit) {
    let v = parseFloat(String(s).replace(',', '.').replace(/[^\d.\-]/g, ''));
    if (isNaN(v)) return null;
    if (unit === '%') v /= 100;
    return v;
  },

  setPath(c, k, v) {
    if (k === 'dur') { c.out = round3(c.in + v * c.speed); return; }
    if (k === 'speed') { const s = clamp(v, 0.1, 8); c.speed = round3(s); return; }
    const parts = k.split('.');
    let o = c;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = v;
  },
  getPath(c, k) { return k.split('.').reduce((o, p) => o && o[p], c); },

  bind(c) {
    const el = this.el;
    el.querySelectorAll('.ins-sec-head').forEach(hd => hd.addEventListener('click', () => {
      const s = hd.parentElement; s.classList.toggle('collapsed');
      const id = s.dataset.sec; s.classList.contains('collapsed') ? this.collapsed.add(id) : this.collapsed.delete(id);
    }));
    const ripple = (k) => k === 'speed' || k === 'dur';
    el.querySelectorAll('input[type=range][data-k]').forEach(r => {
      App.updateRange(r);
      const num = el.querySelector(`[data-num="${r.dataset.k}"]`);
      r.addEventListener('input', () => {
        const v = parseFloat(r.value);
        App.updateRange(r);
        if (num) num.value = this.fmt(v, r.dataset.unit);
        this.apply(cl => this.applyKey(cl, r.dataset.k, v), { ripple: ripple(r.dataset.k) });
      });
      r.addEventListener('change', () => this.end());
      r.addEventListener('dblclick', () => {
        const defs = { 'speed': 1, 'volume': 1, 'transform.scale': 1, 'transform.x': 0, 'transform.y': 0, 'transform.rotation': 0, 'transform.opacity': 1, 'fx.contrast': 1, 'fx.saturation': 1 };
        const v = defs[r.dataset.k] ?? 0;
        if (r.dataset.k === 'dur' || r.dataset.k.startsWith('text.')) return;
        this.apply(cl => this.applyKey(cl, r.dataset.k, v), { ripple: ripple(r.dataset.k) }); this.end();
      });
    });
    el.querySelectorAll('input.num').forEach(n => {
      const commit = () => {
        const v = this.parse(n.value, n.dataset.unit);
        if (v === null) return;
        this.apply(cl => this.applyKey(cl, n.dataset.num, v), { ripple: ripple(n.dataset.num) });
        this.end();
      };
      n.addEventListener('change', commit);
      n.addEventListener('keydown', (e) => { if (e.key === 'Enter') { n.blur(); } e.stopPropagation(); });
    });
    el.querySelectorAll('input[type=checkbox][data-k]').forEach(ch => ch.addEventListener('change', () => {
      this.apply(cl => { if (ch.dataset.k === 'reverse' && cl.kind !== 'video' && cl.kind !== 'audio') return; if (this.getPath(cl, ch.dataset.k) !== undefined || ch.dataset.k.startsWith('text.') && cl.text) this.setPath(cl, ch.dataset.k, ch.checked); }, { rerenderTimeline: true });
      this.end();
    }));
    el.querySelectorAll('input[type=color][data-k]').forEach(ci => {
      ci.addEventListener('input', () => this.apply(cl => { if (cl.text || !ci.dataset.k.startsWith('text.')) this.setPath(cl, ci.dataset.k, ci.value); }));
      ci.addEventListener('change', () => this.end());
    });
    el.querySelectorAll('textarea[data-k], select[data-k]').forEach(ta => {
      ta.addEventListener('input', () => this.apply(cl => { if (cl.text) this.setPath(cl, ta.dataset.k, ta.value); }));
      ta.addEventListener('change', () => { this.end(); });
      ta.addEventListener('keydown', (e) => e.stopPropagation());
    });
    el.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.toggle;
      const v = !this.getPath(c, k);
      this.apply(cl => { if (this.getPath(cl, k) !== undefined) this.setPath(cl, k, v); });
      this.end();
    }));
    el.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => {
      this.apply(cl => { if (cl.text) this.setPath(cl, b.dataset.set, b.dataset.v); });
      this.end();
    }));
    el.querySelectorAll('[data-speed]').forEach(b => b.addEventListener('click', () => {
      const s = parseFloat(b.dataset.speed);
      this.apply(cl => this.applyKey(cl, 'speed', s), { ripple: true });
      this.end();
    }));
    el.querySelectorAll('[data-reset]').forEach(b => b.addEventListener('click', () => {
      this.apply(cl => { if (b.dataset.reset === 'fx') cl.fx = DEFAULT_FX(); else cl.transform = DEFAULT_TRANSFORM(); });
      this.end();
    }));
    el.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('click', () => App.cmd(b.dataset.cmd)));
  },

  applyKey(cl, k, v) {
    if (k === 'speed' && cl.kind !== 'video' && cl.kind !== 'audio') return;
    if (k === 'dur' && cl.kind !== 'image' && cl.kind !== 'text') return;
    if (k.startsWith('text.') && !cl.text) return;
    if (k.startsWith('fx.') && cl.kind !== 'video' && cl.kind !== 'image') return;
    this.setPath(cl, k, v);
  }
};
