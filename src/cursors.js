// Tool cursors: own drawings, white with a dark outline so they stay visible on every clip.
// [hot spot x, y, fallback, shapes]; a shape is a path (line) or { d, fill } (closed shape); c = line colour
const CUR = (() => {
  const RED = '#ff5a5a', YEL = '#ffd23f', W = '#fff';
  const arrowL = 'M13 16H4M8 12l-4 4 4 4', arrowR = 'M19 16h9M24 12l4 4-4 4';
  // small tilted razor blade with a thin line beside it; the line is where the cut lands
  const blade = (x) => [{ d: `M${10.6 + x} 1.900l8.500 8.500-5.700 5.700-8.500-8.500z`, fill: W, k: '#fff', w: 0.2 }, { d: `M${9.400 + x} 6.400l5.200 5.200`, c: '#222', w: 1.8, plain: 1 }];
  const cut = [{ d: 'M3.500 4v13', c: '#111', w: 2.6, plain: 1 }, { d: 'M3.500 4v13', w: 1, plain: 1 }];
  const trk = (dir, two) => [0, two ? 8 : null].filter(x => x !== null).map(o => dir > 0 ? `M${4 + o} 16h12M${11 + o} 11l5 5-5 5` : `M${28 - o} 16h-12M${21 - o} 11l-5 5 5 5`);
  const lens = (plus) => [{ d: 'M13 4a9 9 0 1 0 .01 0z', fill: 'rgba(255,255,255,.35)' }, { d: 'M20 20l8 8', w: 3 }, 'M9 13h8' + (plus ? 'M13 9v8' : '')];
  const cross = 'M12 3v18M3 12h18';
  const defs = {
    razor: [3, 10, 'crosshair', [...cut, ...blade(2)]], razorAll: [3, 10, 'crosshair', [...cut, ...blade(9), ...blade(2)]],
    trackFwd: [16, 16, 'e-resize', trk(1, true)], trackBack: [16, 16, 'w-resize', trk(-1, true)],
    trimL: [16, 16, 'ew-resize', [{ d: 'M21 6h-5v20h5', c: RED, w: 3 }, { d: arrowL, c: RED }]], trimR: [16, 16, 'ew-resize', [{ d: 'M11 6h5v20h-5', c: RED, w: 3 }, { d: arrowR, c: RED }]],
    rippleL: [16, 16, 'ew-resize', [{ d: 'M21 6h-5v20h5', c: YEL, w: 3 }, { d: arrowL, c: YEL }]], rippleR: [16, 16, 'ew-resize', [{ d: 'M11 6h5v20h-5', c: YEL, w: 3 }, { d: arrowR, c: YEL }]],
    ripple: [16, 16, 'ew-resize', ['M12 6h4v20h-4', arrowL, arrowR]],
    roll: [16, 16, 'col-resize', [{ d: 'M9 6h4v20H9M23 6h-4v20h4', c: RED }, 'M8 16H2M5 13l-3 3 3 3M24 16h6M27 13l3 3-3 3']],
    rate: [16, 16, 'ew-resize', ['M9 6H5v20h4M23 6h4v20h-4', 'M9 16h14M12 13l-3 3 3 3M20 13l3 3-3 3']],
    slip: [16, 16, 'ew-resize', ['M4 6v20M28 6v20', 'M8 16h16M12 12l-4 4 4 4M20 12l4 4-4 4']],
    slide: [16, 16, 'ew-resize', [{ d: 'M11 7h10v18H11z', fill: 'rgba(255,255,255,.35)' }, 'M7 12l-4 4 4 4M25 12l4 4-4 4']],
    pen: [4, 4, 'crosshair', [{ d: 'M4 4l14 5 3 9-3 3-9-3z', fill: W }, { d: 'M4 4l8 8', c: '#222', w: 1.5, plain: 1 }, { d: 'M19 22l3-3 5 5-3 3z', fill: W }]],
    penAdd: [4, 4, 'crosshair', [{ d: 'M4 4l14 5 3 9-3 3-9-3z', fill: W }, { d: 'M4 4l8 8', c: '#222', w: 1.5, plain: 1 }, 'M25 21v8M21 25h8']],
    kf: [16, 16, 'pointer', [{ d: 'M16 9l7 7-7 7-7-7z', fill: W }]],
    band: [16, 16, 'ns-resize', ['M7 16h18', 'M16 11V4M13 7l3-3 3 3M16 21v7M13 25l3 3 3-3']],
    hand: [16, 16, 'grab', [{ d: 'M9 17V9a2 2 0 0 1 4 0v6V6a2 2 0 0 1 4 0v9V7a2 2 0 0 1 4 0v9v-5a2 2 0 0 1 4 0v9a9 9 0 0 1-9 9c-4 0-6-2-8-5l-4-7a2 2 0 0 1 3.500-2z', fill: W, k: '#222' }]],
    grab: [16, 16, 'grabbing', [{ d: 'M9 19v-5a2 2 0 0 1 4 0v-1a2 2 0 0 1 4 0a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v6a9 9 0 0 1-9 9c-4 0-7-3-9-7a2 2 0 0 1 2-3z', fill: W, k: '#222' }, { d: 'M13 14v3M17 13v4M21 14v3', c: '#222', w: 1.5, plain: 1 }]],
    zoomIn: [13, 13, 'zoom-in', lens(true)], zoomOut: [13, 13, 'zoom-out', lens(false)],
    rect: [12, 12, 'crosshair', [cross, { d: 'M20 21h9v7h-9z' }]], ellipse: [12, 12, 'crosshair', [cross, { d: 'M25 20a4.500 4.500 0 1 0 .01 0z' }]],
    dropper: [4, 28, 'crosshair', [{ d: 'M4 28l2-6L17 11l4 4L10 26z', fill: W, k: '#222' }, { d: 'M15 9l8 8', w: 3 }, { d: 'M19 13l5-5', w: 5 }]]
  };
  const out = {};
  for (const k in defs) {
    const [x, y, fb, shapes] = defs[k], L0 = shapes.map(s => typeof s === 'string' ? { d: s } : s);
    const under = L0.filter(s => !s.plain).map(s => `<path d="${s.d}" stroke="#111" stroke-width="${(s.w || 2) + 2.4}"/>`).join('');
    const over = L0.map(s => `<path d="${s.d}" stroke="${s.k || s.c || W}" stroke-width="${s.k ? 1.2 : s.w || 2}"${s.fill ? ` fill="${s.fill}"` : ''}/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke-linecap="round" stroke-linejoin="round">${under}${over}</svg>`;
    out[k] = `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}") ${x} ${y}, ${fb}`;
  }
  return out;
})();

const Cursors = {
  last: null, // last mouse move over the timeline or preview, so Shift, Alt and Ctrl change the cursor at once
  // cursor of a tool away from clips
  base(e = {}) {
    const k = Timeline.tool;
    return { razor: e.shiftKey ? CUR.razorAll : CUR.razor, trackFwd: CUR.trackFwd, trackBack: CUR.trackBack, ripple: CUR.ripple, roll: CUR.roll, rate: CUR.rate, slip: CUR.slip, slide: CUR.slide, pen: CUR.pen,
      hand: CUR.hand, zoom: e.altKey ? CUR.zoomOut : CUR.zoomIn, type: 'text', rect: CUR.rect, ellipse: CUR.ellipse }[k] || '';
  },
  // cursor over clip c: edge = 'l' | 'r' | null, band = volume/opacity line under the mouse
  clip(e, c, edge, band) {
    const k = Timeline.tool;
    if (!['hand', 'zoom'].includes(k) && Store.isLocked(c)) return 'not-allowed';
    if (edge && k === 'roll') return CUR.roll;
    if (edge && k === 'rate') return CUR.rate;
    if (edge && (k === 'ripple' || (k === 'select' && e.ctrlKey))) return edge === 'l' ? CUR.rippleL : CUR.rippleR;
    if (edge && k === 'select') return edge === 'l' ? CUR.trimL : CUR.trimR;
    if (band) return band.i !== undefined ? CUR.kf : k === 'pen' || e.ctrlKey ? CUR.penAdd : CUR.band;
    return this.base(e);
  },
  init() {
    const remember = (e) => { this.last = e; };
    Timeline.tracksEl.addEventListener('mousemove', remember); Overlay.cv.addEventListener('mousemove', remember);
    document.addEventListener('mouseover', (e) => { if (this.last && !e.target.closest('#tracks,#previewOverlay')) this.last = null; });
    const key = (e) => {
      const l = this.last; if (!l || !['Shift', 'Alt', 'Control'].includes(e.key) || !l.target.isConnected) return;
      const v = { target: l.target, clientX: l.clientX, clientY: l.clientY, shiftKey: e.shiftKey, altKey: e.altKey, ctrlKey: e.ctrlKey };
      if (l.target.closest('#tracks')) Timeline.onHover(v); else if (!Overlay.drag) Overlay.onHover(v);
    };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key);
    // keep the tool's cursor while dragging outside the clip
    window.addEventListener('mousedown', (e) => {
      if (!Timeline.drag && !Overlay.drag) return;
      const hand = Timeline.tool === 'hand' && e.target.closest('#tracks,#previewOverlay'), cur = hand ? CUR.grab : getComputedStyle(e.target).cursor;
      if (cur === 'default' || cur === 'auto') return;
      document.body.style.setProperty('--drag-cur', cur); document.body.classList.add('drag-cur');
    });
    const end = () => document.body.classList.remove('drag-cur');
    window.addEventListener('mouseup', end); window.addEventListener('blur', end);
  }
};
