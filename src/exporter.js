// Builds an FFmpeg filter graph from the open sequence
const FORMATS = {
  mp4: { ext: 'mp4', label: 'H.264 (MP4)', video: true },
  hevc: { ext: 'mp4', label: 'HEVC / H.265 (MP4)', video: true },
  mov: { ext: 'mov', label: 'QuickTime H.264 (MOV)', video: true },
  prores: { ext: 'mov', label: 'Apple ProRes 422 HQ (MOV)', video: true },
  mkv: { ext: 'mkv', label: 'H.264 (MKV)', video: true },
  webm: { ext: 'webm', label: 'WebM (VP9)', video: true },
  gif: { ext: 'gif', label: 'GIF', video: true, noAudio: true },
  mp3: { ext: 'mp3', label: 'MP3', video: false },
  aac: { ext: 'm4a', label: 'AAC (M4A)', video: false },
  wav: { ext: 'wav', label: 'WAV', video: false }
};

const n6 = (v) => Number(v).toFixed(6).replace(/\.?0+$/, '').replace(/^-0$/, '0') || '0';
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
const ffPath = (p) => "'" + p.replace(/\\/g, '/').replace(/'/g, "'\\\\\\''").replace(/:/g, '\\:') + "'"; // inside a filter graph

function atempoChain(s) {
  const parts = [];
  while (s > 2.0001) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.4999) { parts.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 0.0001) parts.push('atempo=' + n6(s));
  return parts;
}
// keyframes -> FFmpeg expression of T (seconds from clip start); f converts the stored value
function kfExpr(c, path, T, f = (v) => v) {
  if (!hasKf(c, path)) return n6(f(getProp(c, path)));
  const k = c.kf[path], V = (x) => n6(f(x.v));
  let e = V(k[k.length - 1]);
  for (let i = k.length - 2; i >= 0; i--) {
    const a = k[i], b = k[i + 1], d = n6(b.t - a.t), p = `(${T}-${n6(a.t)})/${d}`;
    const seg = a.e === 'hold' || a.v === b.v ? V(a) : a.e === 'ease' ? `${V(a)}+(${n6(f(b.v) - f(a.v))})*pow(${p},2)*(3-2*${p})` : `${V(a)}+(${n6(f(b.v) - f(a.v))})*${p}`;
    e = `if(lt(${T},${n6(b.t)}),${seg},${e})`;
  }
  return `if(lt(${T},${n6(k[0].t)}),${V(k[0])},${e})`;
}

// Times in a project are rounded to 5 decimals, so a cut can sit a hair before or after its frame. The export counts in whole
// frames: a clip is visible from the first frame at or after its start (the same as in the preview).
const frameAt = (sec, fps) => Math.ceil(sec * fps - 0.01) + 0;

const Exporter = {
  // A short sequence is one FFmpeg process. A longer one is rendered in parts: every process opens only a few clips,
  // the raw pictures go one after another into a single encoder, and the sound is mixed in groups of clips beforehand.
  // This keeps memory flat, avoids the Windows limit on command length and is faster than one graph with all the clips.
  MAX_V: 12, MAX_A: 32,
  async export(opts, id) {
    const P = Store.project, fmt = FORMATS[opts.format], rs = opts.rangeStart || 0, re = opts.rangeEnd || Store.duration(), ext = extMap(), FPS = opts.fps || P.settings.fps;
    const inR = (c) => { const x = ext[c.id] || NO_EXT; return c.enabled !== false && c.start - x.l < re && clipEnd(c) + x.r > rs; };
    const vt = new Set(P.tracks.filter(x => x.type === 'video' && !x.hidden).map(x => x.id));
    const V = fmt.video ? P.clips.filter(c => vt.has(c.trackId) && inR(c)) : [], A = fmt.noAudio ? [] : P.clips.filter(c => c.kind === 'audio' && !c.muted && Store.audible(Store.getTrack(c.trackId)) && inR(c));
    if (V.length <= this.MAX_V && A.length <= this.MAX_A) { const j = await this.build(opts); return window.api.runFfmpeg({ id, args: j.args, duration: j.duration, output: opts.output }); }

    // sound: groups of clips next to each other in time, each a temporary file placed at its start
    A.sort((a, b) => a.start - b.start);
    const audio = [], files = [];
    for (let i = 0; i < A.length; i += this.MAX_A) {
      const g = A.slice(i, i + this.MAX_A), a = Math.max(rs, Math.min(...g.map(c => c.start - (ext[c.id] || NO_EXT).l))), b = Math.min(re, Math.max(...g.map(c => clipEnd(c) + (ext[c.id] || NO_EXT).r)));
      if (b - a < 0.005) continue;
      const out = await window.api.tempPath('exp', 'mka');
      audio.push({ args: (await this.build({ ...opts, stage: 'audio', clips: new Set(g.map(c => c.id)), rangeStart: a, rangeEnd: b, output: out })).args }); files.push({ file: out, at: a - rs });
    }
    // picture: cut at clip edges, on whole frames
    const video = [], total = Math.max(1, frameAt(re - rs, FPS));
    if (fmt.video) {
      const spans = V.map(c => { const x = ext[c.id] || NO_EXT; return [Math.floor((c.start - x.l - rs) * FPS + 1e-3), Math.ceil((clipEnd(c) + x.r - rs) * FPS - 1e-3)]; });
      const edges = [...new Set(V.flatMap(c => [c.start, clipEnd(c)]).map(x => frameAt(x - rs, FPS)).filter(f => f > 0 && f < total)), total].sort((a, b) => a - b);
      let from = 0;
      for (let i = 0; i < edges.length; i++) {
        const nx = edges[i + 1];
        if (nx !== undefined && spans.filter(([a, b]) => a < nx && b > from).length <= this.MAX_V) continue;
        const job = await this.build({ ...opts, stage: 'video', frames: edges[i] - from, rangeStart: rs + from / FPS, rangeEnd: rs + edges[i] / FPS });
        video.push({ args: job.args }); from = edges[i];
      }
    }
    const fin = await this.build({ ...opts, stage: 'final', rangeStart: rs, rangeEnd: re, files });
    return window.api.runParts({ id, audio, video, args: fin.args, duration: fin.duration, temp: files.map(f => f.file), output: opts.output });
  },

  async build(opts) {
    const P = Store.project, fmt = FORMATS[opts.format], stage = opts.stage || null, pix = opts.format === 'prores' ? 'yuv422p10le' : 'yuv420p';
    const PW = P.settings.width, PH = P.settings.height;
    let EW = even(PW), EH = even(PH);
    if (opts.height && opts.height !== PH) { EH = even(opts.height); EW = even(PW * opts.height / PH); }
    const FPS = opts.fps || P.settings.fps, k = EW / PW;
    const rs = opts.rangeStart || 0, re = opts.rangeEnd || Store.duration();
    const outDur = re - rs, F = (x) => frameAt(x - rs, FPS), at = (f) => rs + f / FPS, outFrames = Math.max(1, opts.frames || frameAt(outDur, FPS));
    if (outDur <= 0) throw new Error('empty range');
    const inputs = [], graph = [], ext = extMap();
    let nl = 0; const lab = (p) => `[${p}${nl++}]`;
    const addIn = (a) => { inputs.push(a); return inputs.length - 1; };
    const tmp = async (ext2, txt) => { const p = await window.api.tempPath('exp', ext2); await window.api.writeText(p, txt); return p; };
    const cubes = {};
    const cubeFile = async (s) => cubes[s.key] || (cubes[s.key] = await tmp('cube', lutCube(s)));
    const YUV = 'scale=out_color_matrix=bt709:out_range=tv', layerFmt = 'yuva420p';

    // FFmpeg filters for a list of effect steps; pixels are RGBA, u = pixels per sequence pixel
    const stepFilters = async (c, u, w, h, dur, off, en = '', alpha = true) => {
      const f = [], E = en ? `:enable='${en}'` : '';
      const noAlpha = (x) => { // these filters would drop the alpha plane
        if (!alpha) { f.push(x); return; }
        const a = lab('p'), b = lab('p'), d = lab('p'), m = lab('p');
        f.push(`split${a}${b};${a}alphaextract${m};${b}format=gbrp,${x},format=gbrp${d};${d}${m}alphamerge,format=rgba`);
      };
      for (const s of fxSteps(c, 0)) {
        const anim = (key) => hasKf(c, `fx:${s.eid}:${key}`) && !en;
        const cmd = async (target, name, val) => { // per-frame values for filters without expressions
          const lines = []; for (let i = 0; i <= Math.ceil(dur * FPS); i++) { const v = val(i / FPS + off); lines.push(`${n6(i / FPS)} ${v.map(([n, x]) => `${target} ${n} ${x}`).join(', ')};`); }
          f.push(`sendcmd=f=${ffPath(await tmp('cmd', lines.join('\n')))}`); f.push(name);
        };
        if (s.s === 'lut') f.push(`lut3d=file=${ffPath(await cubeFile(s))}:interp=trilinear${E}`);
        else if (s.s === 'blur') {
          if (anim('sigma')) { const id = 'gblur@b' + nl++; await cmd(id, `${id}=sigma=0`, (T) => [['sigma', n6(valAt(c, `fx:${s.eid}:sigma`, T) * u)]]); }
          else if (s.sigma > 0) f.push(`gblur=sigma=${n6(s.sigma * u)}:steps=2${E}`);
        } else if (s.s === 'sharpen') noAlpha(`unsharp=5:5:${n6(Math.min(5, s.a))}:5:5:0${E}`);
        else if (s.s === 'vignette') { const ang = anim('a') ? `'${kfExpr(c, `fx:${s.eid}:a`, `(t+${n6(off)})`, v => v / 100 * 1.25)}':eval=frame` : n6(s.angle); noAlpha(`vignette=angle=${ang}:dither=0${E}`); }
        else if (s.s === 'noise') noAlpha(`noise=alls=${Math.round(s.a * 0.6)}:allf=t${E}`);
        else if (s.s === 'mosaic') {
          const sz = (v) => Math.max(2, Math.round(v * u));
          if (anim('size')) { const id = 'pixelize@b' + nl++; await cmd(id, `${id}=w=16:h=16`, (T) => { const v = sz(valAt(c, `fx:${s.eid}:size`, T)); return [['w', v], ['h', v]]; }); }
          else f.push(`pixelize=w=${sz(s.size)}:h=${sz(s.size)}${E}`);
        } else if (s.s === 'flip') { if (!en) f.push(s.x ? 'hflip' : 'vflip'); }
        else if (s.s === 'crop' && !en) {
          const x = Math.round(w * s.l), y = Math.round(h * s.t), cw = Math.round(w * (1 - s.l - s.r)), ch = Math.round(h * (1 - s.t - s.b));
          if (cw < 1 || ch < 1) f.push('colorchannelmixer=aa=0'); else f.push(`crop=${cw}:${ch}:${x}:${y}`, `pad=${w}:${h}:${x}:${y}:color=black@0`);
        } else if (s.s === 'key' && !en) f.push('scale=out_color_matrix=bt601:out_range=tv', 'format=yuva444p', `chromakey=color=${s.color.replace('#', '0x')}:similarity=${n6(s.sim)}:blend=${n6(s.soft)}`, 'scale=in_color_matrix=bt601:in_range=tv', 'format=rgba');
      }
      return f;
    };

    // one clip between timeline times t0..t1 as a stream starting at 0; returns its label and position expressions
    const clipStream = async (c, t0, t1, rgb = false) => {
      const dur = t1 - t0, frames = Math.round(dur * FPS), off = t0 - c.start, T = `(t+${n6(off)})`, f = [];
      let W0, H0, src, natural, hasAlpha = false, matrix = null;
      const scaleKfd = hasKf(c, 'transform.scale'), maxS = scaleKfd ? Math.max(...c.kf['transform.scale'].map(x => x.v)) : c.transform.scale;
      const still = () => { f.push(`trim=end_frame=${frames}`, 'setpts=PTS-STARTPTS'); };
      if (isGraphic(c)) {
        const g = graphicSize(c), cv = renderGraphic(c, k * maxS);
        const png = await window.api.tempPath('txt', 'png');
        await window.api.writeDataUrl(png, cv.toDataURL('image/png'));
        src = addIn(['-loop', '1', '-framerate', String(FPS), '-t', n6(dur + 0.1), '-i', png]); still();
        W0 = g.w; H0 = g.h; hasAlpha = true;
      } else {
        const m = Store.getMedia(c.mediaId); if (!m) return null;
        const mc = MediaLib.cache[m.id], sw = m.width || (mc && mc.img && mc.img.naturalWidth) || 1920, sh = m.height || (mc && mc.img && mc.img.naturalHeight) || 1080;
        const b = Math.min(PW / sw, PH / sh); W0 = sw * b; H0 = sh * b; natural = 1 / (b * k);
        if (c.kind === 'image') { src = addIn(['-loop', '1', '-framerate', String(FPS), '-t', n6(dur + 0.1), '-i', m.path]); still(); hasAlpha = true; }
        else {
          matrix = m.colorSpace && !/unknown|rgb|gbr/.test(m.colorSpace) ? null : sh >= 720 ? 'bt709' : 'bt601';
          let a = Player.srcTime(c, t0), z = Player.srcTime(c, t1); if (a > z) [a, z] = [z, a];
          const ca = clamp(a, 0, m.duration), cz = clamp(z, 0, m.duration), head = (ca - a) / c.speed, tail = (z - cz) / c.speed;
          if (cz - ca < 0.001) return null;
          // read a little earlier: the frame visible at the cut may have started before it
          const lead = c.reverse ? 0 : Math.min(ca, 0.5);
          src = addIn(['-ss', n6(ca - lead), '-t', n6(cz - ca + lead + 0.05), '-i', m.path]);
          if (c.reverse) { f.push(`trim=duration=${n6(cz - ca)}`, 'setpts=PTS-STARTPTS', 'reverse', 'setpts=PTS-STARTPTS'); if (c.speed !== 1) f.push(`setpts=PTS/${n6(c.speed)}`); f.push(`fps=${FPS}:start_time=0`); }
          else f.push(`setpts=(PTS-${n6(lead + 0.002)}/TB)/${n6(c.speed)}`, `fps=${FPS}:start_time=0:round=up`); // each frame shows from its own time on, as in the preview; 2 ms absorb rounding
          const s0 = c.reverse ? tail : head;
          // a transition longer than the spare footage repeats the edge frame; one spare frame hides rounding gaps
          f.push(`tpad=start_mode=clone:start_duration=${n6(s0)}:stop_mode=clone:stop_duration=${n6((c.reverse ? head : tail) + 2 / FPS)}`, `trim=end_frame=${frames}`, 'setpts=PTS-STARTPTS');
          hasAlpha = /alpha|yuva|rgba/.test(m.pixFmt || '');
        }
      }
      const fxOn = fxSteps(c, 0).length > 0, opKf = hasKf(c, 'transform.opacity'), op = c.transform.opacity;
      const needRgb = rgb || hasAlpha || fxOn || opKf || op < 1 || c.fadeIn > 0 || c.fadeOut > 0;
      const S = scaleKfd ? clamp(maxS, 0.05, Math.max(1, natural || 1)) : c.transform.scale; // working size
      const w = even(W0 * k * S), h = even(H0 * k * S);
      f.push(`scale=${w}:${h}:flags=bicubic${matrix ? ':in_color_matrix=' + matrix : ''}${needRgb ? '' : ':out_color_matrix=bt709:out_range=tv'}`, 'setsar=1');
      if (needRgb) {
        f.push('format=rgba');
        f.push(...await stepFilters(c, k * S, w, h, dur, off));
        const fades = (T2) => (c.fadeIn > 0 ? clamp(T2 / c.fadeIn, 0, 1) : 1) * (c.fadeOut > 0 ? clamp((clipDur(c) - T2) / c.fadeOut, 0, 1) : 1);
        if (opKf || c.fadeIn > 0 || c.fadeOut > 0) {
          const id = 'colorchannelmixer@o' + nl++, lines = [];
          for (let i = 0; i <= Math.ceil(dur * FPS); i++) lines.push(`${n6(i / FPS)} ${id} aa ${n6(clamp(valAt(c, 'transform.opacity', i / FPS + off) * fades(i / FPS + off), 0, 1))};`);
          f.push(`sendcmd=f=${ffPath(await tmp('cmd', lines.join('\n')))}`, `${id}=aa=1`);
        } else if (op < 1) f.push(`colorchannelmixer=aa=${n6(op)}`);
      }
      if (c.transform.flipH) f.push('hflip');
      if (c.transform.flipV) f.push('vflip');
      if (scaleKfd) { const e = kfExpr(c, 'transform.scale', T); f.push(`scale=w='max(2,${n6(W0 * k)}*(${e}))':h='max(2,${n6(H0 * k)}*(${e}))':eval=frame:flags=bicubic`); }
      if (hasKf(c, 'transform.rotation') || c.transform.rotation) {
        if (!needRgb) f.push('format=yuva420p');
        const rk = hasKf(c, 'transform.rotation'), a = kfExpr(c, 'transform.rotation', T, v => v * Math.PI / 180);
        const box = rk || scaleKfd ? `ow='ceil(hypot(iw,ih)/2)*2':oh=ow` : `ow='ceil(rotw(${a})/2)*2':oh='ceil(roth(${a})/2)*2'`;
        if (scaleKfd) { const mx = even(Math.hypot(W0, H0) * k * maxS); f.push(`pad=w=${mx}:h=${mx}:x='(ow-iw)/2':y='(oh-ih)/2':color=black@0:eval=frame`, `rotate=a='${a}':c=none`); }
        else f.push(`rotate=a='${a}':${box}:c=none`);
      }
      if (!rgb) f.push(needRgb ? `${YUV},format=${layerFmt}` : 'format=yuva420p');
      const out = lab('c');
      graph.push(`[${src}:v]${f.join(',')}${out}`);
      const pos = (toff) => ({
        x: `${n6(EW / 2)}+${n6(EW)}*(${kfExpr(c, 'transform.x', `(t+${n6(toff)})`)})-overlay_w/2`,
        y: `${n6(EH / 2)}+${n6(EH)}*(${kfExpr(c, 'transform.y', `(t+${n6(toff)})`)})-overlay_h/2`
      });
      return { out, pos };
    };
    // the same clip placed on a full transparent (or solid) frame
    const fullFrame = async (c, t0, t1, bg = 'black@0') => {
      const s = c && c.enabled !== false && c.kind !== 'adjust' ? await clipStream(c, t0, t1, true) : null, o = lab('f'), b = lab('g');
      const base = `color=c=${bg}:s=${EW}x${EH}:r=${FPS}:d=${n6(t1 - t0)},format=rgba`;
      if (!s) { graph.push(`${base}${o}`); return o; }
      const p = s.pos(t0 - c.start);
      graph.push(`${base}${b}`, `${b}${s.out}overlay=x='${p.x}':y='${p.y}':format=rgb:eof_action=repeat,format=rgba${o}`);
      return o;
    };

    // ---------- video
    let vOut = null;
    const gif = (src, o) => graph.push(`${src}trim=duration=${n6(outDur)},fps=${Math.min(15, FPS)},scale=${Math.min(EW, 720)}:-2:flags=lanczos,split[g1][g2];[g1]palettegen=stats_mode=diff[pal];[g2][pal]paletteuse=dither=bayer:bayer_scale=4${o}`);
    if (stage === 'final' && fmt.video) { // the finished pictures arrive through a pipe
      addIn(['-thread_queue_size', '64', '-f', 'rawvideo', '-pix_fmt', pix, '-video_size', `${EW}x${EH}`, '-framerate', String(FPS), '-color_range', 'tv', '-colorspace', 'bt709', '-i', 'pipe:0']);
      if (opts.format === 'gif') { vOut = lab('v'); gif('[0:v]', vOut); } else vOut = '0:v';
    } else if (fmt.video && stage !== 'audio') {
      let base = lab('b');
      graph.push(`color=c=${P.settings.bg.replace('#', '0x')}:s=${EW}x${EH}:r=${FPS}:d=${n6(outDur + 0.05)},${YUV},format=yuv420p${base}`);
      const shift = (f) => `setpts='round(PTS-STARTPTS+${n6(f / FPS)}/TB)'`, on = (fa, fb) => `gte(t,${n6((fa - 0.5) / FPS)})*lt(t,${n6((fb - 0.5) / FPS)})`; // layer placed at frame fa, visible in frames fa..fb-1
      const put = (layer, x, y, fa, fb) => { const o = lab('b'); graph.push(`${layer}${shift(fa)}[s${nl}]`, `${base}[s${nl}]overlay=x='${x}':y='${y}':eof_action=repeat:enable='${on(fa, fb)}'${o}`); nl++; base = o; };
      for (const tr of [...P.tracks].reverse()) {
        if (tr.type !== 'video' || tr.hidden) continue;
        const wins = P.transitions.filter(tx => tx.trackId === tr.id).map(tx => ({ tx, w: transWindow(tx) })).filter(o => o.w);
        for (const c of P.clips.filter(x => x.trackId === tr.id && x.enabled !== false).sort((a, b) => a.start - b.start)) {
          // the part outside transitions
          let a = c.start, b = clipEnd(c);
          for (const { w } of wins) { if (w.b === c) a = Math.max(a, w.e); if (w.a === c) b = Math.min(b, w.s); }
          a = Math.max(a, rs); b = Math.min(b, re);
          const fa = F(a), fb = Math.min(F(b), outFrames);
          if (fb <= fa) continue;
          a = at(fa); b = at(fb);
          if (c.kind === 'adjust') {
            const f = await stepFilters(c, k, EW, EH, 0, 0, on(fa, fb), false);
            if (f.length) { const o = lab('b'); graph.push(`${base}scale=in_color_matrix=bt709:in_range=tv,format=gbrp,${f.join(',')},${YUV},format=yuv420p${o}`); base = o; }
            continue;
          }
          if (c.blend && c.blend !== 'normal') {
            const bm = BLEND[c.blend], l = await fullFrame(c, a, b, bm[3]), x = lab('x'), y = lab('x'), o = lab('b');
            graph.push(`${l}format=gbrp,${shift(fa)}${x}`, `${base}scale=in_color_matrix=bt709:in_range=tv,format=gbrp${y}`, `${y}${x}blend=all_mode=${bm[2]}:enable='${on(fa, fb)}',${YUV},format=yuv420p${o}`);
            base = o; continue;
          }
          const s = await clipStream(c, a, b);
          if (s) { const p = s.pos(rs - c.start); put(s.out, p.x, p.y, fa, fb); }
        }
        for (const { tx, w } of wins) {
          if (w.e <= rs || w.s >= re) continue;
          const f0 = F(w.s), f1 = F(w.e), t0 = at(f0), t1 = at(f1), d = t1 - t0; if (f1 <= f0) continue;
          const A = await fullFrame(w.a, t0, t1), B = await fullFrame(w.b, t0, t1), o = lab('t');
          graph.push(`${A}settb=AVTB,fps=${FPS}[xa${nl}]`, `${B}settb=AVTB,fps=${FPS}[xb${nl}]`, `[xa${nl}][xb${nl}]xfade=transition=${TRANS[tx.type].xf}:duration=${n6(d)}:offset=0,${f0 < 0 ? `trim=start_frame=${-f0},setpts=PTS-STARTPTS,` : ''}${YUV},format=yuva420p${o}`);
          nl++;
          put(o, '0', '0', Math.max(f0, 0), Math.min(f1, outFrames));
        }
      }
      vOut = lab('v');
      if (stage === 'video') graph.push(`${base}trim=end_frame=${outFrames},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1,format=${pix}${vOut}`); // always enough frames for the exact count below
      else if (opts.format === 'gif') gif(base, vOut);
      else graph.push(`${base}trim=end_frame=${outFrames},setpts=PTS-STARTPTS,format=${pix}${vOut}`);
    }

    // ---------- audio
    let aOut = null;
    if (!fmt.noAudio && stage !== 'video') {
      const parts = [];
      const bal = (p) => { const [l, r] = balance(p); return `pan=stereo|c0=${n6(l)}*c0|c1=${n6(r)}*c1`; };
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${n6(outDur + 0.05)}[asil]`);
      for (const g of opts.files || []) { const i = addIn(['-i', g.file]), o = lab('a'), ms = Math.round(g.at * 48000); graph.push(`[${i}:a:0]aformat=sample_fmts=fltp:channel_layouts=stereo${ms > 0 ? `,adelay=${ms}S:all=1` : ''}${o}`); parts.push(o); }
      for (const c of stage === 'final' ? [] : P.clips) {
        if (c.kind !== 'audio' || c.muted || c.enabled === false || (opts.clips && !opts.clips.has(c.id))) continue;
        const tr = Store.getTrack(c.trackId), m = Store.getMedia(c.mediaId);
        if (!Store.audible(tr) || !m || !m.hasAudio) continue;
        const x = ext[c.id] || { l: 0, r: 0 };
        const a = Math.max(rs, c.start - x.l), b = Math.min(re, clipEnd(c) + x.r);
        if (b - a < 0.005) continue;
        let s = Player.srcTime(c, a), z = Player.srcTime(c, b); if (s > z) [s, z] = [z, s];
        const cs = clamp(s, 0, m.duration), cz = clamp(z, 0, m.duration), lead = (c.reverse ? z - cz : cs - s) / c.speed;
        if (cz - cs < 0.005) continue;
        const i = addIn(['-ss', n6(cs), '-t', n6(cz - cs + 0.05), '-i', m.path]);
        const f = [`atrim=duration=${n6(cz - cs)}`, 'asetpts=PTS-STARTPTS', 'aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
        if (c.reverse) f.push('areverse', 'asetpts=PTS-STARTPTS');
        if (c.speed !== 1) { if (c.preservePitch === false) f.push(`asetrate=${Math.round(48000 * c.speed)}`, 'aresample=48000'); else f.push(...atempoChain(c.speed)); }
        for (const e of c.effects) if (e.on && EFFECTS[e.type].audio) f.push(...EFFECTS[e.type].ff(e.p));
        const off = a + lead - c.start, dur = clipDur(c); // stream time 0 in clip time
        const T = `(t+${n6(off)})`, g = Math.pow(10, (c.gain || 0) / 20) * (tr.volume ?? 1) * (P.master ?? 1);
        const mul = [];
        if (hasKf(c, 'volume')) mul.push(`(${kfExpr(c, 'volume', T)})`); else if (c.volume !== 1) mul.push(n6(c.volume));
        if (g !== 1) mul.push(n6(g));
        if (c.audioFadeIn > 0) mul.push(`clip(${T}/${n6(c.audioFadeIn)},0,1)`);
        if (c.audioFadeOut > 0) mul.push(`clip((${n6(dur)}-${T})/${n6(c.audioFadeOut)},0,1)`);
        for (const tx of P.transitions) {
          if (tx.a !== c.id && tx.b !== c.id) continue;
          const w = transWindow(tx); if (!w) continue;
          const inc = tx.b === c.id, p = inc ? `clip((${T}-${n6(w.s - c.start)})/${n6(tx.dur)},0,1)` : `clip((${n6(w.e - c.start)}-${T})/${n6(tx.dur)},0,1)`;
          mul.push(tx.type === 'constPower' ? `sin(${p}*PI/2)` : tx.type === 'expFade' ? `pow(${p},2)` : p);
        }
        if (mul.length) f.push(mul.some(q => q.includes('t+')) ? `asetnsamples=n=256:p=0,volume='${mul.join('*')}':eval=frame` : `volume=${n6(mul.reduce((q, v) => q * parseFloat(v), 1))}`);
        if (c.pan) f.push(bal(c.pan));
        if (tr.pan) f.push(bal(tr.pan));
        const ms = Math.round((a + lead - rs) * 1000);
        if (ms > 0) f.push(`adelay=${ms}:all=1`);
        const o = lab('a'); graph.push(`[${i}:a:0]${f.join(',')}${o}`); parts.push(o);
      }
      aOut = lab('m');
      graph.push(`[asil]${parts.join('')}amix=inputs=${parts.length + 1}:duration=first:dropout_transition=0:normalize=0,atrim=duration=${n6(outDur)},asetpts=PTS-STARTPTS${aOut}`);
    }

    // the graph can be longer than a Windows command line, so it goes through a file
    const args = [];
    for (const i of inputs) args.push(...i);
    if (graph.length) args.push('-filter_complex_script', await tmp('txt', graph.join(';\n')));
    if (vOut) args.push('-map', vOut);
    if (aOut) args.push('-map', aOut);
    if (stage === 'video') { args.push('-frames:v', String(opts.frames), '-f', 'rawvideo', '-pix_fmt', pix, 'pipe:1'); return { args, duration: outDur }; }
    if (stage === 'audio') { args.push('-c:a', 'pcm_f32le', opts.output); return { args, duration: outDur }; }

    const preset = { fast: 'veryfast', balanced: 'medium', best: 'slow' }[opts.speed] || 'medium';
    const crf = { high: 18, medium: 23, low: 28 }[opts.quality] || 23;
    const aac = ['-c:a', 'aac', '-b:a', '256k'];
    const tags = ['-r', String(FPS), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
    const hw = opts.hw && { mp4: 'h264', mov: 'h264', mkv: 'h264', hevc: 'hevc' }[opts.format];
    switch (opts.format) {
      case 'mp4': case 'mov': case 'mkv': case 'hevc': {
        const hv = opts.format === 'hevc';
        if (hw) {
          args.push('-c:v', hw + '_' + opts.hw);
          if (opts.hw === 'nvenc') args.push('-rc', 'vbr', '-cq', String(crf + 1), '-b:v', '0', '-preset', opts.speed === 'fast' ? 'p2' : opts.speed === 'best' ? 'p7' : 'p5');
          else if (opts.hw === 'qsv') args.push('-global_quality', String(crf + 1));
          else args.push('-rc', 'cqp', '-qp_i', String(crf + 1), '-qp_p', String(crf + 3));
        } else args.push('-c:v', hv ? 'libx265' : 'libx264', '-preset', preset, '-crf', String(hv ? crf + 3 : crf));
        args.push('-pix_fmt', opts.hw === 'qsv' && hw ? 'nv12' : 'yuv420p', ...tags, ...aac);
        if (hv) args.push('-tag:v', 'hvc1');
        if (opts.format !== 'mkv') args.push('-movflags', '+faststart');
        break;
      }
      case 'prores': args.push('-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', ...tags, '-c:a', 'pcm_s16le'); break;
      case 'webm': args.push('-c:v', 'libvpx-vp9', '-crf', String(crf + 10), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', opts.speed === 'best' ? '1' : opts.speed === 'fast' ? '5' : '3', ...tags, '-c:a', 'libopus', '-b:a', '160k'); break;
      case 'gif': args.push('-loop', '0'); break;
      case 'mp3': args.push('-c:a', 'libmp3lame', '-q:a', opts.quality === 'low' ? '6' : opts.quality === 'medium' ? '4' : '1'); break;
      case 'aac': args.push(...aac); break;
      case 'wav': args.push('-c:a', 'pcm_s16le'); break;
    }
    args.push('-t', n6(outDur), opts.output);
    return { args, duration: outDur };
  }
};
