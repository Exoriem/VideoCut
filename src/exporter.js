// Builds an FFmpeg filter graph from the timeline and runs the export
const FORMATS = {
  mp4: { ext: 'mp4', label: 'MP4 (H.264)', video: true },
  mov: { ext: 'mov', label: 'MOV (H.264)', video: true },
  mkv: { ext: 'mkv', label: 'MKV (H.264)', video: true },
  webm: { ext: 'webm', label: 'WebM (VP9)', video: true },
  gif: { ext: 'gif', label: 'GIF', video: true, noAudio: true },
  mp3: { ext: 'mp3', label: 'MP3', video: false },
  wav: { ext: 'wav', label: 'WAV', video: false }
};

const n6 = (v) => Number(v).toFixed(6).replace(/\.?0+$/, '') || '0';
const even = (v) => Math.max(2, Math.round(v / 2) * 2);

function atempoChain(s) {
  const parts = [];
  while (s > 2.0001) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.4999) { parts.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 0.0001) parts.push('atempo=' + n6(s));
  return parts;
}
function sepiaMatrix(a) {
  const S = [.393, .769, .189, .349, .686, .168, .272, .534, .131];
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const M = S.map((v, i) => I[i] * (1 - a) + v * a);
  return `colorchannelmixer=rr=${n6(M[0])}:rg=${n6(M[1])}:rb=${n6(M[2])}:gr=${n6(M[3])}:gg=${n6(M[4])}:gb=${n6(M[5])}:br=${n6(M[6])}:bg=${n6(M[7])}:bb=${n6(M[8])}`;
}

const Exporter = {
  async build(opts) {
    const P = Store.project;
    const fmt = FORMATS[opts.format];
    const PW = P.settings.width, PH = P.settings.height;
    let EW = PW, EH = PH;
    if (opts.height && opts.height !== PH) { EH = even(opts.height); EW = even(PW * opts.height / PH); }
    const FPS = opts.fps || P.settings.fps;
    const k = EW / PW;
    const rs = opts.rangeStart || 0;
    const re = opts.rangeEnd || Store.duration();
    const total = Store.duration();
    const outDur = re - rs;

    const args = [];
    const inputs = []; // { key, args }
    const fileIndex = {};
    const temp = [];
    const addFile = (path) => {
      if (fileIndex[path] !== undefined) return fileIndex[path];
      inputs.push(['-i', path]);
      return (fileIndex[path] = inputs.length - 1);
    };
    // every clip gets its own fast-seeked input: no huge decode-from-start, no frame buffering between branches
    const clipInput = {};
    const addClip = (c, path) => {
      if (clipInput[c.id] !== undefined) return clipInput[c.id];
      inputs.push(['-ss', n6(c.in), '-t', n6(c.out - c.in + 0.05), '-i', path]);
      return (clipInput[c.id] = inputs.length - 1);
    };
    const addLoop = (path, dur) => { inputs.push(['-loop', '1', '-framerate', String(FPS), '-t', n6(dur + 0.1), '-i', path]); return inputs.length - 1; };

    const graph = [];
    let vOut = null;

    // ---------- video
    if (fmt.video) {
      graph.push(`color=c=${P.settings.bg.replace('#', '0x')}:s=${EW}x${EH}:r=${FPS}:d=${n6(total + 0.05)},format=yuv420p[b0]`);
      let bi = 0, ci = 0;
      const vTracks = P.tracks.filter(tr => tr.type === 'video').reverse();
      for (const tr of vTracks) {
        if (tr.hidden) continue;
        const clips = P.clips.filter(c => c.trackId === tr.id).sort((a, b) => a.start - b.start);
        for (const c of clips) {
          const dur = clipDur(c);
          if (dur <= 0.001) continue;
          if (clipEnd(c) <= rs || c.start >= re) continue;
          const f = [];
          let src;
          let ox, oy;
          if (c.kind === 'text') {
            const cv = renderTextCanvas(c, EW, EH, PW);
            const png = await window.api.tempPath('txt', 'png');
            await window.api.writeDataUrl(png, cv.toDataURL('image/png'));
            temp.push(png);
            const idx = addLoop(png, dur);
            src = `[${idx}:v]`;
            f.push('format=yuva420p', `trim=duration=${n6(dur)}`, 'setpts=PTS-STARTPTS');
            ox = '0'; oy = '0';
          } else {
            const m = Store.getMedia(c.mediaId);
            if (!m) continue;
            const sw = m.width || 1920, sh = m.height || 1080;
            if (c.kind === 'image') {
              const idx = addLoop(m.path, dur);
              src = `[${idx}:v]`;
              f.push(`trim=duration=${n6(dur)}`, 'setpts=PTS-STARTPTS', `fps=${FPS}`);
            } else {
              const idx = addClip(c, m.path);
              src = `[${idx}:v]`;
              f.push(`trim=duration=${n6(c.out - c.in)}`, 'setpts=PTS-STARTPTS');
              if (c.reverse) f.push('reverse');
              if (c.speed !== 1) f.push(`setpts=PTS/${n6(c.speed)}`);
              f.push(`fps=${FPS}`);
            }
            const tf = c.transform, fx = c.fx;
            const base = Math.min(EW / sw, EH / sh);
            const dw = even(sw * base * tf.scale), dh = even(sh * base * tf.scale);
            f.push(`scale=${dw}:${dh}:flags=bicubic`, 'setsar=1');
            if (fx.pixelate > 0) {
              const b = Math.max(2, fx.pixelate * k);
              f.push(`scale=${Math.max(1, Math.round(dw / b))}:${Math.max(1, Math.round(dh / b))}:flags=area`, `scale=${dw}:${dh}:flags=neighbor`);
            }
            if (fx.brightness || fx.contrast !== 1 || fx.saturation !== 1) f.push(`eq=brightness=${n6(fx.brightness * 0.5)}:contrast=${n6(fx.contrast)}:saturation=${n6(fx.saturation)}`);
            if (fx.hue || fx.grayscale) f.push(`hue=h=${n6(fx.hue)}:s=${n6(1 - fx.grayscale)}`);
            if (fx.sepia > 0) f.push(sepiaMatrix(fx.sepia));
            if (fx.invert) f.push('negate');
            if (fx.blur > 0) f.push(`gblur=sigma=${n6(fx.blur * k)}`);
            if (fx.vignette > 0) f.push(`vignette=angle=${n6(0.15 + fx.vignette * 1.0)}`);
            if (tf.flipH) f.push('hflip');
            if (tf.flipV) f.push('vflip');
            f.push('format=yuva420p');
            if (tf.rotation) {
              const a = `${n6(tf.rotation)}*PI/180`;
              f.push(`rotate=a=${a}:ow='ceil(rotw(${a})/2)*2':oh='ceil(roth(${a})/2)*2':c=none`);
            }
            const cx = EW / 2 + tf.x * EW, cy = EH / 2 + tf.y * EH;
            ox = `${n6(cx)}-overlay_w/2`; oy = `${n6(cy)}-overlay_h/2`;
          }
          if (c.transform.opacity < 1) f.push(`colorchannelmixer=aa=${n6(c.transform.opacity)}`);
          if (c.fadeIn > 0) f.push(`fade=t=in:st=0:d=${n6(Math.min(c.fadeIn, dur))}:alpha=1`);
          if (c.fadeOut > 0) f.push(`fade=t=out:st=${n6(Math.max(0, dur - c.fadeOut))}:d=${n6(Math.min(c.fadeOut, dur))}:alpha=1`);
          f.push(`setpts=PTS+${n6(c.start)}/TB`);
          graph.push(`${src}${f.join(',')}[c${ci}]`);
          graph.push(`[b${bi}][c${ci}]overlay=x='${ox}':y='${oy}':eof_action=pass:enable='between(t,${n6(c.start)},${n6(clipEnd(c))})'[b${bi + 1}]`);
          bi++; ci++;
        }
      }
      let last = `[b${bi}]`;
      graph.push(`${last}trim=start=${n6(rs)}:end=${n6(re)},setpts=PTS-STARTPTS[vtrim]`);
      vOut = '[vtrim]';
      if (opts.format === 'gif') {
        const gw = Math.min(EW, 720);
        graph.push(`[vtrim]fps=${Math.min(15, FPS)},scale=${gw}:-2:flags=lanczos,split[g1][g2];[g1]palettegen=stats_mode=diff[pal];[g2][pal]paletteuse=dither=bayer:bayer_scale=4[vgif]`);
        vOut = '[vgif]';
      } else {
        graph.push(`[vtrim]format=yuv420p[vfinal]`);
        vOut = '[vfinal]';
      }
    }

    // ---------- audio
    let aOut = null;
    if (!fmt.noAudio) {
      const parts = [];
      let ai = 0;
      graph.push(`anullsrc=r=48000:cl=stereo,atrim=0:${n6(total + 0.05)}[asil]`);
      for (const c of P.clips) {
        const tr = Store.getTrack(c.trackId);
        if (!tr || tr.muted || c.muted || c.volume <= 0) continue;
        if (c.kind !== 'audio' && c.kind !== 'video') continue;
        const m = Store.getMedia(c.mediaId);
        if (!m || !m.hasAudio) continue;
        if (c.kind === 'video' && c.audioDetached) continue;
        if (clipEnd(c) <= rs || c.start >= re) continue;
        const dur = clipDur(c);
        const idx = addClip(c, m.path);
        const f = [`atrim=duration=${n6(c.out - c.in)}`, 'asetpts=PTS-STARTPTS', 'aresample=48000'];
        if (c.reverse) f.push('areverse');
        if (c.speed !== 1) {
          if (c.preservePitch === false) f.push(`asetrate=${Math.round(48000 * c.speed)}`, 'aresample=48000');
          else f.push(...atempoChain(c.speed));
        }
        if (c.volume !== 1) f.push(`volume=${n6(c.volume)}`);
        if (c.bass) f.push(`bass=g=${n6(c.bass)}:f=120`);
        if (c.treble) f.push(`treble=g=${n6(c.treble)}:f=3500`);
        if (c.audioFadeIn > 0) f.push(`afade=t=in:st=0:d=${n6(Math.min(c.audioFadeIn, dur))}`);
        if (c.audioFadeOut > 0) f.push(`afade=t=out:st=${n6(Math.max(0, dur - c.audioFadeOut))}:d=${n6(Math.min(c.audioFadeOut, dur))}`);
        f.push('aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo');
        const ms = Math.round(c.start * 1000);
        if (ms > 0) f.push(`adelay=${ms}:all=1`);
        graph.push(`[${idx}:a]${f.join(',')}[a${ai}]`);
        parts.push(`[a${ai}]`);
        ai++;
      }
      graph.push(`[asil]${parts.join('')}amix=inputs=${parts.length + 1}:duration=first:dropout_transition=0:normalize=0,atrim=start=${n6(rs)}:end=${n6(re)},asetpts=PTS-STARTPTS[afinal]`);
      aOut = '[afinal]';
    }

    for (const i of inputs) args.push(...i);
    args.push('-filter_complex', graph.join(';\n'));
    if (vOut) args.push('-map', vOut);
    if (aOut) args.push('-map', aOut);

    const preset = { fast: 'veryfast', balanced: 'medium', best: 'slow' }[opts.speed] || 'medium';
    const crf = { high: 18, medium: 23, low: 28 }[opts.quality] || 23;
    switch (opts.format) {
      case 'mp4': case 'mov': case 'mkv':
        args.push('-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k');
        if (opts.format !== 'mkv') args.push('-movflags', '+faststart');
        break;
      case 'webm':
        args.push('-c:v', 'libvpx-vp9', '-crf', String(crf + 10), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', opts.speed === 'best' ? '1' : opts.speed === 'fast' ? '5' : '3', '-r', String(FPS), '-c:a', 'libopus', '-b:a', '160k');
        break;
      case 'gif':
        args.push('-loop', '0');
        break;
      case 'mp3':
        args.push('-c:a', 'libmp3lame', '-q:a', opts.quality === 'low' ? '6' : opts.quality === 'medium' ? '4' : '1');
        break;
      case 'wav':
        args.push('-c:a', 'pcm_s16le');
        break;
    }
    args.push('-t', n6(outDur), opts.output);
    return { args, duration: outDur, temp };
  }
};
