// Effects and transitions: one registry describes the UI, the live preview (WebGL) and the FFmpeg export.
// Every colour effect is a plain function rgb -> rgb. It is baked into a 33^3 LUT that both the preview
// shader and FFmpeg's lut3d use, so the exported colours match the preview.
const LUT_N = 33;
const c01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const mat = (m) => (r, g, b) => [c01(m[0] * r + m[1] * g + m[2] * b), c01(m[3] * r + m[4] * g + m[5] * b), c01(m[6] * r + m[7] * g + m[8] * b)];
const chain = (...f) => (r, g, b) => { let c = [r, g, b]; for (const x of f) c = x(c[0], c[1], c[2]); return c; };
const satMat = (s) => mat([0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]);
const hueMat = (deg) => {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return mat([.213 + c * .787 - s * .213, .715 - c * .715 - s * .715, .072 - c * .072 + s * .928, .213 - c * .213 + s * .143, .715 + c * .285 + s * .140, .072 - c * .072 - s * .283, .213 - c * .213 - s * .787, .715 - c * .715 + s * .715, .072 + c * .928 + s * .072]);
};
const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);

// monotone cubic through curve points -> 256 entry table
function curveTable(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]), n = p.length, out = new Float32Array(256);
  const d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] || 0 : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  for (let i = 0; i < n - 1; i++) { if (!d[i]) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; } }
  for (let j = 0; j < 256; j++) {
    const x = j / 255;
    if (x <= p[0][0]) { out[j] = p[0][1]; continue; }
    if (x >= p[n - 1][0]) { out[j] = p[n - 1][1]; continue; }
    let i = 0; while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], u = (x - p[i][0]) / h, u2 = u * u, u3 = u2 * u;
    out[j] = c01((2 * u3 - 3 * u2 + 1) * p[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * p[i + 1][1] + (u3 - u2) * h * m[i + 1]);
  }
  return out;
}
const tab = (T, v) => { const x = c01(v) * 255, i = Math.floor(x), f = x - i; return i >= 255 ? T[255] : T[i] + (T[i + 1] - T[i]) * f; };

// .cube 3D LUT files
function parseCube(txt) {
  let n = 0; const data = []; let lo = [0, 0, 0], hi = [1, 1, 1];
  for (const line of txt.split(/\r?\n/)) {
    const s = line.trim(); if (!s || s[0] === '#') continue;
    const w = s.split(/\s+/);
    if (w[0] === 'LUT_3D_SIZE') n = parseInt(w[1], 10);
    else if (w[0] === 'DOMAIN_MIN') lo = w.slice(1).map(Number);
    else if (w[0] === 'DOMAIN_MAX') hi = w.slice(1).map(Number);
    else if (/^[-\d.]/.test(s) && w.length >= 3) data.push(+w[0], +w[1], +w[2]);
  }
  return n >= 2 && data.length === n * n * n * 3 ? { n, data, lo, hi } : null;
}
const cubeCache = {}; // path -> parsed cube or null
async function loadCube(path) { if (path && !(path in cubeCache)) { try { cubeCache[path] = parseCube(await window.api.readText(path)); } catch { cubeCache[path] = null; } } return path ? cubeCache[path] : null; }
function sampleCube(L3, r, g, b) {
  const N = L3.n, q = [r, g, b].map((v, i) => c01((v - L3.lo[i]) / (L3.hi[i] - L3.lo[i])) * (N - 1));
  const i0 = q.map(v => Math.min(N - 2, Math.floor(v))), f = q.map((v, i) => v - i0[i]), out = [0, 0, 0];
  for (let k = 0; k < 8; k++) {
    const o = [k & 1, (k >> 1) & 1, k >> 2], w = o.reduce((a, x, i) => a * (x ? f[i] : 1 - f[i]), 1);
    if (!w) continue;
    const at = ((i0[2] + o[2]) * N * N + (i0[1] + o[1]) * N + i0[0] + o[0]) * 3;
    for (let c = 0; c < 3; c++) out[c] += w * L3.data[at + c];
  }
  return out;
}

// color looks (Creative section)
const LOOKS = {
  none: ['Brak', 'None'], tealOrange: ['Teal & Orange', 'Teal & Orange'], cinema: ['Kinowy', 'Cinematic'], warmFilm: ['Ciepły film', 'Warm Film'], coldBlue: ['Zimny błękit', 'Cold Blue'],
  bleach: ['Bleach bypass', 'Bleach Bypass'], matte: ['Matowy', 'Matte'], mono: ['Monochromatyczny', 'Monochrome'], vintage: ['Vintage', 'Vintage'], night: ['Noc', 'Day for Night']
};
const LOOK_FN = {
  tealOrange: (r, g, b) => { const l = lum(r, g, b), s = 1 - l; return [r + 0.10 * l - 0.06 * s, g + 0.02 * l + 0.02 * s, b - 0.10 * l + 0.09 * s]; },
  cinema: (r, g, b) => { const S = v => v * v * (3 - 2 * v) * 0.55 + v * 0.45; const c = satMat(0.85)(S(r), S(g), S(b)); return [c[0] + 0.02, c[1], c[2] + 0.02 * (1 - lum(r, g, b))]; },
  warmFilm: (r, g, b) => [0.03 + r * 1.02, 0.02 + g * 0.96, 0.03 + b * 0.82],
  coldBlue: (r, g, b) => [r * 0.86, g * 0.98, 0.03 + b * 1.08],
  bleach: (r, g, b) => { const l = lum(r, g, b), o = v => l < 0.5 ? 2 * l * v : 1 - 2 * (1 - l) * (1 - v); return [r, g, b].map(v => v * 0.35 + (o(v) * 0.7 + l * 0.3) * 0.65); },
  matte: (r, g, b) => satMat(0.85)(0.09 + r * 0.84, 0.09 + g * 0.84, 0.1 + b * 0.84),
  mono: (r, g, b) => { const l = lum(r, g, b), v = l * l * (3 - 2 * l) * 0.5 + l * 0.5; return [v, v, v]; },
  vintage: (r, g, b) => { const c = satMat(0.7)(r, g, b); return [0.08 + c[0] * 0.92, 0.05 + c[1] * 0.88, 0.1 + c[2] * 0.7]; },
  night: (r, g, b) => { const c = satMat(0.45)(r * 0.5, g * 0.55, b * 0.75); return [c[0], c[1], c[2] + 0.03]; }
};
const FLAT_CURVE = () => [[0, 0], [1, 1]];

function gradeFn(p) {
  const ex = Math.pow(2, p.exposure), tp = p.temp / 100, ti = p.tint / 100, con = p.contrast >= 0 ? 1 + p.contrast / 100 : 1 + p.contrast / 140;
  const hl = p.highlights / 100, sh = p.shadows / 100, wh = p.whites / 100, bl = p.blacks / 100, sat = p.sat / 100, vib = p.vibrance / 100, fade = p.faded / 100, csat = p.csat / 100;
  const T = {}; for (const k of ['m', 'r', 'g', 'b']) { const c = p.curves[k]; T[k] = c.length === 2 && c[0][0] === 0 && c[0][1] === 0 && c[1][0] === 1 && c[1][1] === 1 ? null : curveTable(c); }
  const wheel = (w) => { const [x, y, l] = w; return [x * 0.5 + l * 0.35, -x * 0.25 + y * 0.433 + l * 0.35, -x * 0.25 - y * 0.433 + l * 0.35]; };
  const wS = wheel(p.wShadow), wM = wheel(p.wMid), wH = wheel(p.wHigh), hasW = [...p.wShadow, ...p.wMid, ...p.wHigh].some(v => v);
  const inL = p.lut && cubeCache[p.lut], look = LOOK_FN[p.look], la = p.lookAmt / 100;
  return (r, g, b) => {
    let c = inL ? sampleCube(inL, r, g, b) : [r, g, b];
    c = [c[0] * (1 + 0.3 * tp + 0.1 * ti), c[1] * (1 - 0.2 * ti), c[2] * (1 - 0.3 * tp + 0.1 * ti)].map(v => v * ex);
    c = c.map(v => (v - 0.5) * con + 0.5);
    const l = c01(lum(c[0], c[1], c[2])), s2 = (1 - l) * (1 - l);
    const add = hl * 0.45 * l * l * (1 - l) * 2.2 + sh * 0.45 * s2 * l * 2.2;
    c = c.map(v => v + add + wh * 0.3 * v * v * v + bl * 0.25 * Math.pow(Math.max(0, 1 - v), 3));
    if (sat !== 1 || csat !== 1) { const k = sat * csat, y = lum(...c); c = c.map(v => y + (v - y) * k); }
    if (vib) { const mx = Math.max(...c), mn = Math.min(...c), k = 1 + vib * (1 - c01(mx - mn)), y = lum(...c); c = c.map(v => y + (v - y) * k); }
    c = c.map(c01);
    if (look && la) { const q = look(c[0], c[1], c[2]); c = c.map((v, i) => c01(v + (q[i] - v) * la)); }
    if (fade) c = c.map(v => v * (1 - 0.16 * fade) + 0.1 * fade);
    if (T.m) c = c.map(v => tab(T.m, v));
    if (T.r) c[0] = tab(T.r, c[0]); if (T.g) c[1] = tab(T.g, c[1]); if (T.b) c[2] = tab(T.b, c[2]);
    if (hasW) { const y = c01(lum(...c)), a = (1 - y) * (1 - y), d = y * y, m = 2 * y * (1 - y); c = c.map((v, i) => v + wS[i] * a * 0.6 + wM[i] * m * 0.9 + wH[i] * d * 0.6); }
    return c.map(c01);
  };
}

// parameter helper: key, [pl,en], min, max, default, unit, extra
const PR = (k, name, min, max, def, unit = '', x = {}) => ({ k, name, min, max, def, unit, step: (max - min) > 20 ? 1 : 0.1, ...x });
const EFFECTS = {
  // ---------- colour
  grade: {
    cat: 'color', name: ['Korektor koloru', 'Color Corrector'], panel: true,
    params: [
      PR('temp', ['Temperatura', 'Temperature'], -100, 100, 0), PR('tint', ['Zabarwienie', 'Tint'], -100, 100, 0), PR('sat', ['Nasycenie', 'Saturation'], 0, 200, 100),
      PR('exposure', ['Ekspozycja', 'Exposure'], -5, 5, 0), PR('contrast', ['Kontrast', 'Contrast'], -100, 100, 0), PR('highlights', ['Jasne partie', 'Highlights'], -100, 100, 0),
      PR('shadows', ['Cienie', 'Shadows'], -100, 100, 0), PR('whites', ['Biele', 'Whites'], -100, 100, 0), PR('blacks', ['Czernie', 'Blacks'], -100, 100, 0),
      PR('lookAmt', ['Intensywność', 'Intensity'], 0, 100, 100), PR('faded', ['Wyblakły film', 'Faded Film'], 0, 100, 0), PR('sharpen', ['Wyostrzenie', 'Sharpen'], 0, 100, 0),
      PR('vibrance', ['Jaskrawość', 'Vibrance'], -100, 100, 0), PR('csat', ['Nasycenie', 'Saturation'], 0, 200, 100), PR('vignette', ['Winieta', 'Vignette'], 0, 100, 0)
    ],
    extra: () => ({ look: 'none', lut: '', curves: { m: FLAT_CURVE(), r: FLAT_CURVE(), g: FLAT_CURVE(), b: FLAT_CURVE() }, wShadow: [0, 0, 0], wMid: [0, 0, 0], wHigh: [0, 0, 0] }),
    steps: (p) => [{ s: 'lut', fn: gradeFn(p), key: 'lu' + JSON.stringify(p) + !!cubeCache[p.lut] }, p.sharpen && { s: 'sharpen', a: p.sharpen / 50 }, p.vignette && { s: 'vignette', angle: p.vignette / 100 * 1.25 }]
  },
  basic: {
    cat: 'color', name: ['Korekcja szybka', 'Quick Correction'],
    params: [PR('brightness', ['Jasność', 'Brightness'], -100, 100, 0, '%'), PR('contrast', ['Kontrast', 'Contrast'], 0, 300, 100, '%'), PR('saturation', ['Nasycenie', 'Saturation'], 0, 300, 100, '%'), PR('hue', ['Odcień', 'Hue'], -180, 180, 0, '°'), PR('grayscale', ['Skala szarości', 'Grayscale'], 0, 100, 0, '%'), PR('sepia', ['Sepia', 'Sepia'], 0, 100, 0, '%')],
    lut: (p) => {
      const f = [], b = 1 + p.brightness / 100, c = p.contrast / 100, S = p.sepia / 100;
      f.push((r, g, x) => [r, g, x].map(v => c01((c01(v * b) - 0.5) * c + 0.5)));
      if (p.saturation !== 100) f.push(satMat(p.saturation / 100));
      if (p.hue) f.push(hueMat(p.hue));
      if (p.grayscale) f.push(satMat(1 - p.grayscale / 100));
      if (S) f.push(mat([.393, .769, .189, .349, .686, .168, .272, .534, .131].map((v, i) => v * S + (i % 4 === 0 ? 1 - S : 0))));
      return chain(...f);
    }
  },
  brightness: { cat: 'color', name: ['Jasność i kontrast', 'Brightness & Contrast'], params: [PR('b', ['Jasność', 'Brightness'], -100, 100, 0), PR('c', ['Kontrast', 'Contrast'], -100, 100, 0)], lut: (p) => { const k = p.c >= 0 ? 1 + p.c / 50 : 1 + p.c / 100; return (r, g, b) => [r, g, b].map(v => c01((v - 0.5) * k + 0.5 + p.b / 200)); } },
  hls: { cat: 'color', name: ['Balans kolorów (HLS)', 'Color Balance (HLS)'], params: [PR('h', ['Odcień', 'Hue'], -180, 180, 0, '°'), PR('l', ['Jasność', 'Lightness'], -100, 100, 0), PR('s', ['Nasycenie', 'Saturation'], -100, 100, 0)], lut: (p) => { const s = satMat(1 + p.s / 100), h = hueMat(p.h), l = p.l / 100; return (r, g, b) => { let c = h(r, g, b); c = s(...c); return c.map(v => l >= 0 ? v + (1 - v) * l : v * (1 + l)); }; } },
  rgb: { cat: 'color', name: ['Balans kolorów (RGB)', 'Color Balance (RGB)'], params: [PR('r', ['Czerwony', 'Red'], 0, 200, 100), PR('g', ['Zielony', 'Green'], 0, 200, 100), PR('b', ['Niebieski', 'Blue'], 0, 200, 100)], lut: (p) => (r, g, b) => [c01(r * p.r / 100), c01(g * p.g / 100), c01(b * p.b / 100)] },
  gamma: { cat: 'color', name: ['Korekcja gamma', 'Gamma Correction'], params: [PR('g', ['Gamma', 'Gamma'], 0.2, 4, 1)], lut: (p) => (r, g, b) => [r, g, b].map(v => Math.pow(v, 1 / p.g)) },
  bw: { cat: 'color', name: ['Czarno-biały', 'Black & White'], params: [], lut: () => satMat(0) },
  tint: { cat: 'color', name: ['Tint (dwa kolory)', 'Tint'], params: [{ k: 'black', name: ['Mapuj czerń na', 'Map Black To'], type: 'color', def: '#000000' }, { k: 'white', name: ['Mapuj biel na', 'Map White To'], type: 'color', def: '#ffffff' }, PR('amt', ['Ilość', 'Amount to Tint'], 0, 100, 100, '%')], lut: (p) => { const A = hexRgb(p.black), B = hexRgb(p.white), k = p.amt / 100; return (r, g, b) => { const l = lum(r, g, b); return [r, g, b].map((v, i) => v + (A[i] + (B[i] - A[i]) * l - v) * k); }; } },
  invert: { cat: 'color', name: ['Negatyw', 'Invert'], params: [], lut: () => (r, g, b) => [1 - r, 1 - g, 1 - b] },
  // ---------- blur, stylize, geometry, keying
  blur: { cat: 'blur', name: ['Rozmycie gaussowskie', 'Gaussian Blur'], params: [PR('sigma', ['Siła rozmycia', 'Blurriness'], 0, 100, 10, ' px', { anim: true })], steps: (p) => [{ s: 'blur', sigma: p.sigma }] },
  sharpen: { cat: 'blur', name: ['Wyostrzanie', 'Sharpen'], params: [PR('a', ['Ilość', 'Sharpen Amount'], 0, 100, 40)], steps: (p) => [{ s: 'sharpen', a: p.a / 50 }] },
  mosaic: { cat: 'stylize', name: ['Mozaika (piksele)', 'Mosaic'], params: [PR('size', ['Rozmiar bloku', 'Block Size'], 2, 200, 24, ' px', { anim: true })], steps: (p) => [{ s: 'mosaic', size: p.size }] },
  vignette: { cat: 'stylize', name: ['Winieta', 'Vignette'], params: [PR('a', ['Ilość', 'Amount'], 0, 100, 60, '', { anim: true })], steps: (p) => [{ s: 'vignette', angle: p.a / 100 * 1.25 }] },
  noise: { cat: 'stylize', name: ['Szum', 'Noise'], params: [PR('a', ['Ilość szumu', 'Amount of Noise'], 0, 100, 20, '%')], steps: (p) => [{ s: 'noise', a: p.a }] },
  crop: { cat: 'transform', name: ['Kadrowanie', 'Crop'], params: [PR('l', ['Lewo', 'Left'], 0, 100, 0, '%'), PR('t', ['Góra', 'Top'], 0, 100, 0, '%'), PR('r', ['Prawo', 'Right'], 0, 100, 0, '%'), PR('b', ['Dół', 'Bottom'], 0, 100, 0, '%')], steps: (p) => [{ s: 'crop', l: p.l / 100, t: p.t / 100, r: p.r / 100, b: p.b / 100 }] },
  flipH: { cat: 'transform', name: ['Odbicie poziome', 'Horizontal Flip'], params: [], steps: () => [{ s: 'flip', x: 1, y: 0 }] },
  flipV: { cat: 'transform', name: ['Odbicie pionowe', 'Vertical Flip'], params: [], steps: () => [{ s: 'flip', x: 0, y: 1 }] },
  key: {
    cat: 'keying', name: ['Kluczowanie koloru (green screen)', 'Color Key (green screen)'],
    params: [{ k: 'color', name: ['Kolor kluczowy', 'Key Color'], type: 'color', def: '#00d000', pick: true }, PR('sim', ['Tolerancja', 'Tolerance'], 1, 60, 14, '%'), PR('soft', ['Miękkość krawędzi', 'Soften'], 0, 50, 6, '%'), PR('spill', ['Usuwanie poświaty', 'Spill Suppression'], 0, 100, 50, '%')],
    steps: (p) => { const c = hexRgb(p.color), green = c[1] >= c[2], k = p.spill / 100; return [{ s: 'key', color: p.color, sim: p.sim / 100, soft: Math.max(0.001, p.soft / 100) }, k && { s: 'lut', key: 'spill' + green + k, fn: green ? (r, g, b) => [r, g > (r + b) / 2 ? g + ((r + b) / 2 - g) * k : g, b] : (r, g, b) => [r, g, b > (r + g) / 2 ? b + ((r + g) / 2 - b) * k : b] }]; }
  },
  // ---------- audio
  bass: { audio: true, cat: 'aeq', name: ['Basy', 'Bass'], params: [PR('g', ['Wzmocnienie', 'Boost'], -24, 24, 6, ' dB')], ff: (p) => [`bass=g=${n6(p.g)}:f=120`], node: (ac) => [bq(ac, 'lowshelf')], set: (n, p) => { n[0].frequency.value = 120; n[0].gain.value = p.g; } },
  treble: { audio: true, cat: 'aeq', name: ['Soprany', 'Treble'], params: [PR('g', ['Wzmocnienie', 'Boost'], -24, 24, 6, ' dB')], ff: (p) => [`treble=g=${n6(p.g)}:f=3500`], node: (ac) => [bq(ac, 'highshelf')], set: (n, p) => { n[0].frequency.value = 3500; n[0].gain.value = p.g; } },
  eq: { audio: true, cat: 'aeq', name: ['Korektor parametryczny', 'Parametric Equalizer'], params: [PR('f', ['Częstotliwość', 'Center'], 20, 16000, 1000, ' Hz'), PR('q', ['Q', 'Q'], 0.1, 10, 1), PR('g', ['Wzmocnienie', 'Boost'], -24, 24, 6, ' dB')], ff: (p) => [`equalizer=f=${n6(p.f)}:t=q:w=${n6(p.q)}:g=${n6(p.g)}`], node: (ac) => [bq(ac, 'peaking')], set: (n, p) => { n[0].frequency.value = p.f; n[0].Q.value = p.q; n[0].gain.value = p.g; } },
  highpass: { audio: true, cat: 'aeq', name: ['Filtr górnoprzepustowy', 'Highpass'], params: [PR('f', ['Odcięcie', 'Cutoff'], 20, 4000, 100, ' Hz')], ff: (p) => [`highpass=f=${n6(p.f)}`], node: (ac) => [bq(ac, 'highpass')], set: (n, p) => { n[0].frequency.value = p.f; n[0].Q.value = -3; } },
  lowpass: { audio: true, cat: 'aeq', name: ['Filtr dolnoprzepustowy', 'Lowpass'], params: [PR('f', ['Odcięcie', 'Cutoff'], 200, 20000, 4000, ' Hz')], ff: (p) => [`lowpass=f=${n6(p.f)}`], node: (ac) => [bq(ac, 'lowpass')], set: (n, p) => { n[0].frequency.value = p.f; n[0].Q.value = -3; } },
  compressor: {
    audio: true, cat: 'adyn', name: ['Kompresor', 'Dynamics (Compressor)'], params: [PR('th', ['Próg', 'Threshold'], -50, 0, -20, ' dB'), PR('ratio', ['Stopień', 'Ratio'], 1, 20, 4), PR('mk', ['Wyrównanie', 'MakeUp'], 0, 24, 4, ' dB')],
    ff: (p) => [`acompressor=threshold=${n6(Math.pow(10, p.th / 20))}:ratio=${n6(p.ratio)}:attack=5:release=150`, `volume=${n6(p.mk)}dB`], node: (ac) => [ac.createDynamicsCompressor(), ac.createGain()],
    // the browser adds its own make-up gain, so it is cancelled here
    set: (n, p) => { const c = n[0]; c.threshold.value = p.th; c.ratio.value = p.ratio; c.knee.value = 0; c.attack.value = 0.005; c.release.value = 0.15; const full = p.th - p.th / p.ratio; n[1].gain.value = Math.pow(10, (p.mk + 0.6 * full) / 20); }
  },
  delay: {
    audio: true, cat: 'adyn', name: ['Opóźnienie (echo)', 'Delay'], params: [PR('ms', ['Opóźnienie', 'Delay'], 20, 2000, 350, ' ms'), PR('mix', ['Miks', 'Mix'], 0, 90, 40, '%')], ff: (p) => [`aecho=1:1:${n6(p.ms)}:${n6(Math.max(0.01, p.mix / 100))}`],
    node: (ac) => { const i = ac.createGain(), d = ac.createDelay(3), g = ac.createGain(), o = ac.createGain(); i.connect(o); i.connect(d); d.connect(g); g.connect(o); return { in: i, out: o, d, g }; }, set: (n, p) => { n.d.delayTime.value = p.ms / 1000; n.g.gain.value = p.mix / 100; }
  },
  denoise: { audio: true, cat: 'adyn', name: ['DeNoise – redukcja szumu', 'DeNoise'], note: ['Słychać dopiero w wyeksportowanym pliku.', 'Audible only in the exported file.'], params: [PR('nr', ['Ilość', 'Amount'], 1, 60, 15, ' dB')], ff: (p) => [`afftdn=nr=${n6(p.nr)}:nf=-35`] }
};
const bq = (ac, type) => { const f = ac.createBiquadFilter(); f.type = type; return f; };
const FX_CATS = {
  color: ['Korekcja koloru', 'Color Correction'], blur: ['Rozmycie i wyostrzanie', 'Blur & Sharpen'], keying: ['Kluczowanie', 'Keying'], stylize: ['Stylizacja', 'Stylize'], transform: ['Transformacja', 'Transform'],
  aeq: ['Filtry i korektory', 'Filter and EQ'], adyn: ['Dynamika i czas', 'Amplitude, Delay, Noise']
};
const fxName = (type) => L(...EFFECTS[type].name);
function makeEffect(type, p = {}) {
  const d = EFFECTS[type], q = {};
  for (const x of d.params) q[x.k] = x.def;
  return { id: uid('e'), type, on: true, p: Object.assign(q, d.extra ? d.extra() : {}, p) };
}
// 1.x fixed effect set -> effect list
function legacyFx(fx) {
  const o = [], d = (k, v) => fx[k] !== undefined && fx[k] !== v;
  if (d('brightness', 0) || d('contrast', 1) || d('saturation', 1) || d('hue', 0) || d('grayscale', 0) || d('sepia', 0)) o.push(makeEffect('basic', { brightness: (fx.brightness || 0) * 100, contrast: (fx.contrast ?? 1) * 100, saturation: (fx.saturation ?? 1) * 100, hue: fx.hue || 0, grayscale: (fx.grayscale || 0) * 100, sepia: (fx.sepia || 0) * 100 }));
  if (fx.invert) o.push(makeEffect('invert'));
  if (fx.pixelate) o.push(makeEffect('mosaic', { size: Math.max(2, fx.pixelate) }));
  if (fx.blur) o.push(makeEffect('blur', { sigma: fx.blur }));
  if (fx.vignette) o.push(makeEffect('vignette', { a: fx.vignette * 100 }));
  return o;
}
// Effects > Presets
const FX_PRESETS = {
  bw: { grayscale: 1, contrast: 1.1 }, sepia: { sepia: 0.85, contrast: 1.05 }, vintage: { sepia: 0.35, contrast: 0.9, saturation: 0.75, brightness: 0.04, vignette: 0.45 }, cold: { hue: -12, saturation: 0.85, brightness: 0.02, contrast: 1.05 },
  warm: { hue: 10, saturation: 1.25, sepia: 0.15 }, vivid: { saturation: 1.7, contrast: 1.15 }, dramatic: { contrast: 1.5, saturation: 0.8, brightness: -0.06, vignette: 0.55 }, fade: { contrast: 0.75, saturation: 0.65, brightness: 0.08 },
  negative: { invert: true }, blur: { blur: 8 }, pixel: { pixelate: 24 }, vignette: { vignette: 0.7 }, noir: { grayscale: 1, contrast: 1.6, brightness: -0.08, vignette: 0.6 }, dream: { blur: 2, brightness: 0.1, saturation: 1.3, contrast: 0.9, hue: -8 }
};

// ordered render steps of a clip's video effects at local time lt
function fxSteps(c, lt) {
  const out = [];
  for (const e of c.effects || []) {
    const d = EFFECTS[e.type];
    if (!e.on || !d || d.audio) continue;
    let p = e.p;
    for (const x of d.params) if (x.anim && hasKf(c, `fx:${e.id}:${x.k}`)) { if (p === e.p) p = { ...e.p }; p[x.k] = valAt(c, `fx:${e.id}:${x.k}`, lt); }
    const st = d.lut ? [{ s: 'lut', fn: d.lut(p), key: e.type + JSON.stringify(p) }] : d.steps(p).filter(Boolean);
    for (const s of st) { s.eid = e.id; s.type = e.type; out.push(s); }
  }
  return out;
}
const lutCache = new Map();
function lutData(step) {
  let d = lutCache.get(step.key);
  if (d) { lutCache.delete(step.key); lutCache.set(step.key, d); return d; }
  d = new Float32Array(LUT_N ** 3 * 4); let i = 0; const m = LUT_N - 1;
  for (let b = 0; b < LUT_N; b++) for (let g = 0; g < LUT_N; g++) for (let r = 0; r < LUT_N; r++) { const c = step.fn(r / m, g / m, b / m); d[i++] = c01(c[0]); d[i++] = c01(c[1]); d[i++] = c01(c[2]); d[i++] = 1; }
  lutCache.set(step.key, d);
  if (lutCache.size > 40) lutCache.delete(lutCache.keys().next().value);
  return d;
}
function lutCube(step) {
  const d = lutData(step), o = [`LUT_3D_SIZE ${LUT_N}`];
  for (let i = 0; i < d.length; i += 4) o.push(d[i].toFixed(5) + ' ' + d[i + 1].toFixed(5) + ' ' + d[i + 2].toFixed(5));
  return o.join('\n') + '\n';
}

// ---------------------------------------------------------------- WebGL pipeline used by the preview
const GLFX = {
  cv: null, gl: null, progs: {}, luts: new Map(), W: 0, H: 0,
  FS: {
    copy: 'o=texture(t,v);',
    lut: 'vec4 c=texture(t,v);float n=33.;o=vec4(texture(lut,clamp(c.rgb,0.,1.)*(n-1.)/n+.5/n).rgb,c.a);',
    key: 'vec4 c=texture(t,v);vec2 k=vec2(-.168736*kc.r-.331264*kc.g+.5*kc.b,.5*kc.r-.418688*kc.g-.081312*kc.b);vec2 q=vec2(-.168736*c.r-.331264*c.g+.5*c.b,.5*c.r-.418688*c.g-.081312*c.b);float d=length((k-q)*.8784)/1.41421;o=vec4(c.rgb,c.a*clamp((d-a)/b,0.,1.));',
    blur: 'vec4 s=vec4(0.);float w=0.;float st=max(1.,a*3./20.);for(int i=-20;i<=20;i++){float x=float(i)*st;if(abs(x)>a*3.)continue;float g=exp(-x*x/(2.*a*a));vec4 c=texture(t,v+px*dir*x);s+=vec4(c.rgb*c.a,c.a)*g;w+=g;}o=s.a>0.?vec4(s.rgb/s.a,s.a/w):vec4(0.);',
    sharpen: 'vec4 c=texture(t,v);vec3 s=vec3(0.);float w=0.;for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){float g=(x==0?6.:abs(float(x))==1.?4.:1.)*(y==0?6.:abs(float(y))==1.?4.:1.);s+=texture(t,v+px*vec2(x,y)).rgb*g;w+=g;}float d=dot(c.rgb-s/w,vec3(.2126,.7152,.0722));o=vec4(clamp(c.rgb+d*a,0.,1.),c.a);',
    mosaic: 'vec2 z=a*px;vec2 p=vec2(v.x,1.-v.y);vec2 b0=floor(p/z)*z;vec4 s=vec4(0.);float n=0.;for(int y=0;y<6;y++)for(int x=0;x<6;x++){vec2 q=b0+z*(vec2(x,y)+.5)/6.;if(q.x>1.||q.y>1.)continue;s+=texture(t,vec2(q.x,1.-q.y));n+=1.;}o=s/max(n,1.);',
    vignette: 'vec4 c=texture(t,v);vec2 d=(v-.5)/px;float r=length(d)/length(.5/px);float k=cos(a*r);k*=k;k*=k;o=vec4(c.rgb*k,c.a);',
    noise: 'vec4 c=texture(t,v);vec2 q=floor(v/px)+b;float n=fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453)-.5;o=vec4(clamp(c.rgb+n*a,0.,1.),c.a);',
    crop: 'vec4 c=texture(t,v);vec2 p=vec2(v.x,1.-v.y);if(p.x<kr.x||p.y<kr.y||p.x>1.-kr.z||p.y>1.-kr.w)c=vec4(0.);o=c;',
    flip: 'o=texture(t,vec2(kr.x>.5?1.-v.x:v.x,kr.y>.5?1.-v.y:v.y));',
    out: 'vec4 c=texture(t,v);o=vec4(c.rgb*c.a,c.a);'
  },
  init() {
    this.cv = document.createElement('canvas');
    const gl = this.gl = this.cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return false;
    this.cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; this.progs = {}; this.luts.clear(); this.fb = null; });
    gl.getExtension('EXT_color_buffer_float'); gl.getExtension('OES_texture_float_linear');
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.src = this.tex(); this.fb = null; this.W = this.H = 0;
    return true;
  },
  tex(filter) { const gl = this.gl, x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return x; },
  prog(name) {
    if (this.progs[name]) return this.progs[name];
    const gl = this.gl, sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(name + ': ' + gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nlayout(location=0) in vec2 p;out vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}'));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;precision highp sampler3D;in vec2 v;out vec4 o;uniform sampler2D t;uniform sampler3D lut;uniform vec2 px,dir;uniform float a,b;uniform vec3 kc;uniform vec4 kr;void main(){${this.FS[name]}}`));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    const u = {}; for (const k of ['t', 'lut', 'px', 'dir', 'a', 'b', 'kc', 'kr']) u[k] = gl.getUniformLocation(p, k);
    return (this.progs[name] = { p, u });
  },
  lutTex(step) {
    let x = this.luts.get(step.key); if (x) return x;
    const gl = this.gl; x = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, x);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, LUT_N, LUT_N, LUT_N, 0, gl.RGBA, gl.FLOAT, lutData(step));
    this.luts.set(step.key, x);
    if (this.luts.size > 24) { const k = this.luts.keys().next().value; gl.deleteTexture(this.luts.get(k)); this.luts.delete(k); }
    return x;
  },
  size(w, h) {
    if (this.fb && this.W === w && this.H === h) return;
    const gl = this.gl; this.W = this.cv.width = w; this.H = this.cv.height = h;
    if (this.fb) for (const f of this.fb) { gl.deleteFramebuffer(f.f); gl.deleteTexture(f.x); }
    this.fb = [0, 1].map(() => { const x = this.tex(), f = gl.createFramebuffer(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0); return { f, x }; });
  },
  // scale: working pixels per project pixel
  run(src, w, h, steps, scale) {
    if (!this.gl && !this.init()) return src;
    w = clamp(Math.round(w), 2, 4096); h = clamp(Math.round(h), 2, 4096);
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0); this.size(w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    let cur = this.src, n = 0;
    const pass = (name, set) => {
      const q = this.prog(name), last = name === 'out', dst = last ? null : this.fb[n++ % 2];
      gl.bindFramebuffer(gl.FRAMEBUFFER, last ? null : dst.f); gl.viewport(0, 0, w, h); gl.useProgram(q.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, cur); gl.uniform1i(q.u.t, 0); gl.uniform1i(q.u.lut, 1); gl.uniform2f(q.u.px, 1 / w, 1 / h);
      if (set) set(q.u);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!last) cur = dst.x;
    };
    pass('copy');
    for (const s of steps) {
      if (s.s === 'lut') { const x = this.lutTex(s); pass('lut', () => { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, x); }); }
      else if (s.s === 'blur') { const sg = s.sigma * scale; if (sg > 0.2) { pass('blur', u => { gl.uniform1f(u.a, sg); gl.uniform2f(u.dir, 1, 0); }); pass('blur', u => { gl.uniform1f(u.a, sg); gl.uniform2f(u.dir, 0, 1); }); } }
      else if (s.s === 'sharpen') pass('sharpen', u => gl.uniform1f(u.a, s.a));
      else if (s.s === 'mosaic') pass('mosaic', u => gl.uniform1f(u.a, Math.max(2, s.size * scale)));
      else if (s.s === 'vignette') pass('vignette', u => gl.uniform1f(u.a, s.angle));
      else if (s.s === 'noise') pass('noise', u => { gl.uniform1f(u.a, s.a / 100); gl.uniform1f(u.b, Math.floor(Player.time * 30) % 997); });
      else if (s.s === 'crop') pass('crop', u => gl.uniform4f(u.kr, s.l, s.t, s.r, s.b));
      else if (s.s === 'flip') pass('flip', u => gl.uniform4f(u.kr, s.x, s.y, 0, 0));
      else if (s.s === 'key') { const k = hexRgb(s.color); pass('key', u => { gl.uniform3f(u.kc, ...k); gl.uniform1f(u.a, s.sim); gl.uniform1f(u.b, s.soft); }); }
    }
    pass('out');
    return this.cv;
  }
};

// ---------------------------------------------------------------- transitions
const TRANS = {
  dissolve: { cat: 'tdis', name: ['Przenikanie', 'Cross Dissolve'], xf: 'fade' },
  dipBlack: { cat: 'tdis', name: ['Przez czerń', 'Dip to Black'], xf: 'fadeblack' },
  dipWhite: { cat: 'tdis', name: ['Przez biel', 'Dip to White'], xf: 'fadewhite' },
  wipe: { cat: 'twipe', name: ['Zasłona →', 'Wipe'], xf: 'wiperight' },
  wipeDown: { cat: 'twipe', name: ['Zasłona ↓', 'Wipe Down'], xf: 'wipedown' },
  barn: { cat: 'twipe', name: ['Drzwi', 'Barn Doors'], xf: 'vertopen' },
  iris: { cat: 'twipe', name: ['Iris (koło)', 'Iris Round'], xf: 'circleopen' },
  push: { cat: 'tslide', name: ['Wypychanie ←', 'Push'], xf: 'slideleft' },
  pushUp: { cat: 'tslide', name: ['Wypychanie ↑', 'Push Up'], xf: 'slideup' },
  constPower: { audio: true, cat: 'tcross', name: ['Stała moc', 'Constant Power'], curve: 'qsin' },
  constGain: { audio: true, cat: 'tcross', name: ['Stałe wzmocnienie', 'Constant Gain'], curve: 'tri' },
  expFade: { audio: true, cat: 'tcross', name: ['Wykładnicze', 'Exponential Fade'], curve: 'qua' }
};
const TRANS_CATS = { tdis: ['Przenikanie', 'Dissolve'], twipe: ['Zasłony i iris', 'Wipe & Iris'], tslide: ['Przesunięcia', 'Slide'], tcross: ['Crossfade', 'Crossfade'] };
const transName = (type) => L(...TRANS[type].name);
const fadeCurve = (type, p) => type === 'constPower' ? Math.sin(p * Math.PI / 2) : type === 'expFade' ? p * p : p; // same shapes as FFmpeg's afade

const BLEND = {
  normal: ['Normalny', 'Normal'], darken: ['Ciemniej', 'Darken', 'darken', '0xFFFFFF'], multiply: ['Mnożenie', 'Multiply', 'multiply', '0xFFFFFF'], lighten: ['Jaśniej', 'Lighten', 'lighten', '0x000000'],
  screen: ['Ekran', 'Screen', 'screen', '0x000000'], add: ['Dodawanie liniowe', 'Linear Dodge (Add)', 'addition', '0x000000', 'lighter'], overlay: ['Nakładka', 'Overlay', 'overlay', '0x808080'], difference: ['Różnica', 'Difference', 'difference', '0x000000']
};
