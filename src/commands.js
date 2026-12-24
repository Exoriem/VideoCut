// Every command: [Polish, English, default shortcut(s), action, { chk: checked state, en: enabled }].
// Menus, context menus, shortcuts and the shortcut editor are all built from this table.
const inSource = () => App.focus === 'source' && Monitor.media;
const selN = () => Store.selection.size > 0;
const step = (n) => inSource() ? Monitor.step(n) : Player.step(n);
const CMDS = {
  // ---------- File
  new: ['Projekt…', 'Project…', 'Ctrl+Alt+N', async () => { if (await App.confirmDiscard()) App.loadProjectData(newProject(), null); }],
  newSeq: ['Sekwencja…', 'Sequence…', 'Ctrl+N', () => App.newSequence()],
  newBin: ['Kosz (Bin)', 'Bin', 'Ctrl+B', () => Panels.newBin()],
  newAdjust: ['Warstwa dopasowania', 'Adjustment Layer', '', () => Panels.newSynth('adjust')],
  newMatte: ['Jednolity kolor…', 'Color Matte…', '', () => Panels.newSynth('matte')],
  newBlack: ['Czarne wideo', 'Black Video', '', () => Panels.newSynth('black')],
  open: ['Otwórz projekt…', 'Open Project…', 'Ctrl+O', async () => { if (!(await App.confirmDiscard())) return; const p = await window.api.openProjectDialog(await App.folder('projectDir')); if (p) App.openProject(p, true); }],
  home: ['Ekran startowy', 'Start Screen', '', () => Start.show()],
  save: ['Zapisz', 'Save', 'Ctrl+S', () => App.saveProject(false)],
  saveAs: ['Zapisz jako…', 'Save As…', 'Ctrl+Shift+S', () => App.saveProject(true)],
  saveCopy: ['Zapisz kopię…', 'Save a Copy…', 'Ctrl+Alt+S', () => App.saveCopy()],
  import: ['Importuj…', 'Import…', 'Ctrl+I', async () => { const p = await window.api.importDialog(Start.visible ? App.info.videosDir : undefined); if (p.length) return Start.visible ? Start.importFiles(p) : MediaLib.importFiles(p); }],
  importSrt: ['Importuj napisy (SRT)…', 'Import Captions (SRT)…', '', () => App.importSrt()],
  exportSrt: ['Napisy (SRT)…', 'Captions (SRT)…', '', () => App.exportSrt()],
  export: ['Multimedia…', 'Media…', ['Ctrl+M', 'Ctrl+E'], () => ExportView.open()],
  snapshot: ['Eksportuj klatkę…', 'Export Frame…', 'Ctrl+Shift+E', () => App.snapshot()],
  project: ['Ustawienia sekwencji…', 'Sequence Settings…', '', () => App.showProject()],
  exit: ['Zakończ', 'Exit', 'Ctrl+Q', () => window.api.close()],
  // ---------- Edit
  undo: ['Cofnij', 'Undo', 'Ctrl+Z', () => Store.undo(), { en: () => Store.history.length }],
  redo: ['Ponów', 'Redo', ['Ctrl+Shift+Z', 'Ctrl+Y'], () => Store.redo(), { en: () => Store.future.length }],
  cut: ['Wytnij', 'Cut', 'Ctrl+X', () => { App.copy(); App.del(false); }, { en: selN }],
  copy: ['Kopiuj', 'Copy', 'Ctrl+C', () => App.copy(), { en: selN }],
  paste: ['Wklej', 'Paste', 'Ctrl+V', () => App.paste(false), { en: () => Store.clipboard }],
  pasteInsert: ['Wklej ze wstawieniem', 'Paste Insert', 'Ctrl+Shift+V', () => App.paste(true), { en: () => Store.clipboard }],
  pasteAttr: ['Wklej atrybuty…', 'Paste Attributes…', 'Ctrl+Alt+V', () => App.pasteAttributes(), { en: () => Store.clipboard && selN() }],
  removeAttr: ['Usuń atrybuty', 'Remove Attributes', '', () => App.edit(L('Usuń atrybuty', 'Remove Attributes'), c => { c.effects = []; c.kf = {}; c.transform = DEFAULT_TRANSFORM(); c.volume = 1; c.gain = 0; c.pan = 0; c.blend = 'normal'; c.fadeIn = c.fadeOut = c.audioFadeIn = c.audioFadeOut = 0; }), { en: selN }],
  delete: ['Wyczyść', 'Clear', ['Delete', 'Backspace'], () => App.del(false)],
  ripple: ['Usuń i zamknij lukę', 'Ripple Delete', ['Shift+Delete', 'Alt+Backspace'], () => App.del(true)],
  duplicate: ['Duplikuj', 'Duplicate', 'Ctrl+Shift+/', () => App.duplicate(), { en: selN }],
  selectAll: ['Zaznacz wszystko', 'Select All', 'Ctrl+A', () => Store.select(Store.project.clips.map(x => x.id))],
  deselect: ['Odznacz wszystko', 'Deselect All', ['Ctrl+Shift+A', 'Escape'], () => { Store.clearSelection(); Timeline.setGap(null); }],
  keys: ['Skróty klawiszowe…', 'Keyboard Shortcuts…', 'Ctrl+Alt+K', () => App.showKeys()],
  settings: ['Preferencje…', 'Preferences…', 'Ctrl+,', () => App.showSettings()],
  // ---------- Clip
  rename: ['Zmień nazwę…', 'Rename…', '', () => App.renameClip(), { en: selN }],
  speed: ['Prędkość/Czas trwania…', 'Speed/Duration…', 'Ctrl+R', () => App.showSpeed(), { en: selN }],
  gain: ['Wzmocnienie dźwięku…', 'Audio Gain…', 'G', () => App.showGain(), { en: selN }],
  insert: ['Wstaw', 'Insert', ',', () => Monitor.edit(true), { en: () => Monitor.media }],
  overwrite: ['Nadpisz', 'Overwrite', '.', () => Monitor.edit(false), { en: () => Monitor.media }],
  link: ['Połącz / Rozłącz', 'Link / Unlink', 'Ctrl+L', () => App.link(), { en: selN }],
  group: ['Grupuj', 'Group', 'Ctrl+G', () => { const g = uid('g'); App.edit(L('Grupuj', 'Group'), c => { c.groupId = g; }); }, { en: selN }],
  ungroup: ['Rozgrupuj', 'Ungroup', 'Ctrl+Shift+G', () => App.edit(L('Rozgrupuj', 'Ungroup'), c => { c.groupId = null; }), { en: selN }],
  enable: ['Włączony', 'Enable', 'Shift+E', () => { const v = Store.selectedClips()[0]?.enabled === false; App.edit(L('Włącz/wyłącz klip', 'Enable clip'), c => { c.enabled = v; }); }, { en: selN, chk: () => selN() && Store.selectedClips()[0]?.enabled !== false }],
  freeze: ['Zatrzymaj klatkę do końca klipu', 'Add Frame Hold', '', () => App.freezeFrame(false)],
  freezeInsert: ['Wstaw stop-klatkę (2 s)', 'Insert Frame Hold Segment', '', () => App.freezeFrame(true)],
  fitFrame: ['Dopasuj do rozmiaru kadru', 'Set to Frame Size', '', () => App.edit(L('Dopasuj do kadru', 'Set to Frame Size'), c => { if (!c.transform) return; c.transform.scale = 1; c.transform.x = c.transform.y = 0; for (const k of ['scale', 'x', 'y']) delete c.kf['transform.' + k]; }), { en: selN }],
  fillFrame: ['Wypełnij kadr', 'Fill Frame', '', () => App.edit(L('Wypełnij kadr', 'Fill Frame'), c => { const b = c.kind !== 'audio' && Player.baseSize(c), S = Store.project.settings; if (!b) return; c.transform.scale = round3(Math.max(S.width / b.w, S.height / b.h) + 0.0004); c.transform.x = c.transform.y = 0; for (const k of ['scale', 'x', 'y']) delete c.kf['transform.' + k]; }), { en: selN }],
  replace: ['Zastąp klipem ze źródła', 'Replace With Clip From Source', '', () => App.replaceClip(), { en: () => selN() && Monitor.media }],
  reveal: ['Pokaż plik w folderze', 'Reveal in Explorer', '', () => { const c = Store.selectedClips()[0], m = c && Store.getMedia(c.mediaId); if (m) window.api.showItem(m.path); }],
  nudgeL: ['Przesuń klip o klatkę w lewo', 'Nudge Clip Left One Frame', 'Alt+ArrowLeft', () => App.nudge(-1)],
  nudgeR: ['Przesuń klip o klatkę w prawo', 'Nudge Clip Right One Frame', 'Alt+ArrowRight', () => App.nudge(1)],
  nudgeL5: ['Przesuń klip o 5 klatek w lewo', 'Nudge Clip Left Five Frames', 'Alt+Shift+ArrowLeft', () => App.nudge(-5)],
  nudgeR5: ['Przesuń klip o 5 klatek w prawo', 'Nudge Clip Right Five Frames', 'Alt+Shift+ArrowRight', () => App.nudge(5)],
  nudgeUp: ['Przesuń klip na ścieżkę wyżej', 'Nudge Clip Up', 'Alt+ArrowUp', () => App.nudgeTrack(1)],
  nudgeDown: ['Przesuń klip na ścieżkę niżej', 'Nudge Clip Down', 'Alt+ArrowDown', () => App.nudgeTrack(-1)],
  volUp: ['Głośność klipu +1 dB', 'Increase Clip Volume', ']', () => App.volStep(1)],
  volDown: ['Głośność klipu −1 dB', 'Decrease Clip Volume', '[', () => App.volStep(-1)],
  // ---------- Sequence
  split: ['Dodaj cięcie', 'Add Edit', 'Ctrl+K', () => App.split(false)],
  splitAll: ['Dodaj cięcie na wszystkich ścieżkach', 'Add Edit to All Tracks', 'Ctrl+Shift+K', () => App.split(true)],
  trimPrev: ['Ripple: przytnij początek do głowicy', 'Ripple Trim Previous Edit to Playhead', 'Q', () => App.trimTo('l')],
  trimNext: ['Ripple: przytnij koniec do głowicy', 'Ripple Trim Next Edit to Playhead', 'W', () => App.trimTo('r')],
  extend: ['Rozciągnij krawędź do głowicy', 'Extend Selected Edit to Playhead', 'E', () => App.extendEdit()],
  defBoth: ['Zastosuj domyślne przejścia', 'Apply Default Transitions to Selection', 'Shift+D', () => App.defTrans('both')],
  defVideo: ['Zastosuj przejście wideo', 'Apply Video Transition', 'Ctrl+D', () => App.defTrans('video')],
  defAudio: ['Zastosuj przejście audio', 'Apply Audio Transition', 'Ctrl+Shift+D', () => App.defTrans('audio')],
  lift: ['Podnieś (Lift)', 'Lift', ';', () => App.lift(false)],
  extract: ['Wyodrębnij (Extract)', 'Extract', "'", () => App.lift(true)],
  closeGaps: ['Zamknij luki', 'Close Gap', '', () => App.closeGaps()],
  zoomIn: ['Powiększ', 'Zoom In', '=', () => Timeline.zoomAt(1.4)],
  zoomOut: ['Pomniejsz', 'Zoom Out', '-', () => Timeline.zoomAt(1 / 1.4)],
  zoomFit: ['Dopasuj sekwencję do okna', 'Zoom to Sequence', '\\', () => Timeline.zoomFit()],
  nextEdit: ['Następne cięcie', 'Go to Next Edit Point', 'ArrowDown', () => App.gotoEdit(1)],
  prevEdit: ['Poprzednie cięcie', 'Go to Previous Edit Point', 'ArrowUp', () => App.gotoEdit(-1)],
  snap: ['Przyciąganie na osi czasu', 'Snap in Timeline', 'S', () => { Timeline.snap = !Timeline.snap; App.updateToggles(); }, { chk: () => Timeline.snap }],
  linked: ['Zaznaczanie połączonych', 'Linked Selection', '', () => { Store.linkedSel = !Store.linkedSel; App.updateToggles(); }, { chk: () => Store.linkedSel }],
  addVideoTrack: ['Dodaj ścieżkę wideo', 'Add Video Track', '', () => { Store.checkpoint(L('Dodaj ścieżkę', 'Add track')); Edit.addTrack('video'); Store.changed(); }],
  addAudioTrack: ['Dodaj ścieżkę audio', 'Add Audio Track', '', () => { Store.checkpoint(L('Dodaj ścieżkę', 'Add track')); Edit.addTrack('audio'); Store.changed(); }],
  deleteEmptyTracks: ['Usuń puste ścieżki', 'Delete Empty Tracks', '', () => App.deleteEmptyTracks()],
  expandTracks: ['Rozwiń wszystkie ścieżki', 'Expand All Tracks', 'Shift+=', () => { for (const x of Store.project.tracks) x.h = 90; Timeline.render(); }],
  minTracks: ['Zwiń wszystkie ścieżki', 'Minimize All Tracks', 'Shift+-', () => { for (const x of Store.project.tracks) x.h = 28; Timeline.render(); }],
  // ---------- Markers
  markIn: ['Oznacz wejście (In)', 'Mark In', 'I', () => App.mark('in')],
  markOut: ['Oznacz wyjście (Out)', 'Mark Out', 'O', () => App.mark('out')],
  markClip: ['Oznacz klip', 'Mark Clip', 'X', () => App.markClip(false)],
  markSel: ['Oznacz zaznaczenie', 'Mark Selection', '/', () => App.markClip(true)],
  goIn: ['Idź do wejścia', 'Go to In', 'Shift+I', () => inSource() ? Monitor.seek(Monitor.media.mIn ?? 0) : Player.seek(Store.range().s)],
  goOut: ['Idź do wyjścia', 'Go to Out', 'Shift+O', () => inSource() ? Monitor.seek(Monitor.media.mOut ?? Monitor.dur()) : Player.seek(Store.range().e)],
  clearIn: ['Wyczyść wejście', 'Clear In', 'Ctrl+Shift+I', () => App.mark('in', true)],
  clearOut: ['Wyczyść wyjście', 'Clear Out', 'Ctrl+Shift+O', () => App.mark('out', true)],
  clearInOut: ['Wyczyść wejście i wyjście', 'Clear In and Out', 'Ctrl+Shift+X', () => App.mark('both', true)],
  marker: ['Dodaj znacznik', 'Add Marker', 'M', () => App.addMarker()],
  nextMarker: ['Następny znacznik', 'Go to Next Marker', 'Shift+M', () => App.gotoMarker(1)],
  prevMarker: ['Poprzedni znacznik', 'Go to Previous Marker', 'Ctrl+Shift+M', () => App.gotoMarker(-1)],
  clearMarker: ['Usuń znacznik przy głowicy', 'Clear Selected Marker', 'Ctrl+Alt+M', () => { const P = Store.project, i = P.markers.findIndex(m => Math.abs(m.t - Player.time) < frameDur()); if (i < 0) return; Store.checkpoint(L('Usuń znacznik', 'Clear marker')); P.markers.splice(i, 1); Store.changed(); }],
  clearMarkers: ['Usuń wszystkie znaczniki', 'Clear All Markers', 'Ctrl+Alt+Shift+M', () => { if (!Store.project.markers.length) return; Store.checkpoint(L('Usuń znaczniki', 'Clear markers')); Store.project.markers = []; Store.changed(); }],
  // ---------- Graphics
  newText: ['Tekst', 'Text', 'Ctrl+T', () => App.addText('title')],
  newRect: ['Prostokąt', 'Rectangle', 'Ctrl+Alt+R', () => App.addShape('rect')],
  newEllipse: ['Elipsa', 'Ellipse', 'Ctrl+Alt+E', () => App.addShape('ellipse')],
  alignH: ['Wyśrodkuj w poziomie', 'Align Horizontal Center', '', () => App.edit(L('Wyrównaj', 'Align'), c => { delete c.kf['transform.x']; c.transform.x = 0; }), { en: selN }],
  alignV: ['Wyśrodkuj w pionie', 'Align Vertical Center', '', () => App.edit(L('Wyrównaj', 'Align'), c => { delete c.kf['transform.y']; c.transform.y = 0; }), { en: selN }],
  // ---------- transport
  play: ['Odtwórz / Stop', 'Play-Stop Toggle', 'Space', () => { if (inSource()) return Monitor.toggle(); Player.shuttle = 1; Player.toggle(); }],
  playInOut: ['Odtwórz od wejścia do wyjścia', 'Play In to Out', 'Ctrl+Shift+Space', () => Player.playInOut()],
  playAround: ['Odtwórz wokół głowicy', 'Play Around', 'Shift+K', () => Player.playAround()],
  pause: ['Stop', 'Shuttle Stop', 'K', () => { Monitor.pause(); Player.pause(); }],
  shuttleFwd: ['Szybciej w przód', 'Shuttle Right', 'L', () => { if (inSource()) return Monitor.shuttle(1); if (Player.playing && Player.shuttle > 0) Player.shuttle = Math.min(8, Player.shuttle * 2); else { Player.play(); Player.shuttle = 1; } }],
  shuttleBack: ['Szybciej wstecz', 'Shuttle Left', 'J', () => { if (inSource()) return Monitor.shuttle(-1); if (Player.playing && Player.shuttle < 0) Player.shuttle = Math.max(-8, Player.shuttle * 2); else { Player.play(); Player.shuttle = -1; } }],
  prevFrame: ['Klatka wstecz', 'Step Back 1 Frame', 'ArrowLeft', () => step(-1)],
  nextFrame: ['Klatka w przód', 'Step Forward 1 Frame', 'ArrowRight', () => step(1)],
  back5: ['5 klatek wstecz', 'Step Back 5 Frames', 'Shift+ArrowLeft', () => step(-5)],
  fwd5: ['5 klatek w przód', 'Step Forward 5 Frames', 'Shift+ArrowRight', () => step(5)],
  goStart: ['Początek sekwencji', 'Go to Sequence Start', 'Home', () => { if (inSource()) return Monitor.seek(0); Player.seek(0); Timeline.updatePlayhead(true); }],
  goEnd: ['Koniec sekwencji', 'Go to Sequence End', 'End', () => { if (inSource()) return Monitor.seek(Monitor.dur()); Player.seek(Store.duration()); Timeline.updatePlayhead(true); }],
  matchFrame: ['Dopasuj klatkę w źródle', 'Match Frame', 'F', () => App.matchFrame()],
  loop: ['Pętla', 'Loop', 'Ctrl+Shift+L', () => { Player.loop = !Player.loop; App.updateToggles(); }, { chk: () => Player.loop }],
  // ---------- View / Window
  fullscreen: ['Pełny ekran podglądu', 'Full-Screen Playback', 'Ctrl+`', () => { const w = document.getElementById('previewWrap'); if (document.fullscreenElement) document.exitFullscreen(); else w.requestFullscreen(); }],
  safe: ['Marginesy bezpieczne', 'Safe Margins', '', () => { App.settings.safe = !App.settings.safe; App.saveSettings(); App.updateToggles(); Overlay.draw(); }, { chk: () => App.settings.safe }],
  maximize: ['Maksymalizuj panel', 'Maximize Frame', '`', () => App.maximizePanel()],
  resetWs: ['Przywróć układ', 'Reset to Saved Layout', 'Alt+Shift+0', () => App.resetLayout()],
  help: ['Skróty klawiszowe', 'Keyboard Shortcuts', 'F1', () => App.showKeys()],
  about: ['O programie VideoCut…', 'About VideoCut…', '', () => App.showAbout()]
};
for (const [k, v] of Object.entries(TOOLS)) CMDS['tool_' + k] = [v[1], v[2], v[0], () => App.setTool(k), { chk: () => Timeline.tool === k }];
const PANELS = { project: ['Projekt', 'Project', 'Shift+1'], source: ['Monitor źródła', 'Source Monitor', 'Shift+2'], timeline: ['Oś czasu', 'Timeline', 'Shift+3'], program: ['Monitor programu', 'Program Monitor', 'Shift+4'], controls: ['Kontrola efektów', 'Effect Controls', 'Shift+5'], mixer: ['Mikser ścieżek audio', 'Audio Track Mixer', 'Shift+6'], effects: ['Efekty', 'Effects', 'Shift+7'], scopes: ['Lumetri Scopes', 'Lumetri Scopes', 'Shift+8'], lumetri: ['Lumetri Color', 'Lumetri Color', ''], graphics: ['Właściwości grafiki', 'Essential Graphics', ''], sound: ['Dźwięk podstawowy', 'Essential Sound', ''], markers: ['Znaczniki', 'Markers', ''], history: ['Historia', 'History', ''], info: ['Informacje', 'Info', ''] };
for (const [k, v] of Object.entries(PANELS)) CMDS['panel_' + k] = [v[0], v[1], v[2], () => App.showPanel(k), { chk: () => App.panelVisible(k) }];
const WORKSPACES = { editing: ['Montaż', 'Editing', 'Alt+Shift+1'], color: ['Kolor', 'Color', 'Alt+Shift+2'], effects: ['Efekty', 'Effects', 'Alt+Shift+3'], audio: ['Audio', 'Audio', 'Alt+Shift+4'], graphics: ['Napisy i grafika', 'Captions and Graphics', 'Alt+Shift+5'] };
for (const [k, v] of Object.entries(WORKSPACES)) CMDS['ws_' + k] = [v[0], v[1], v[2], () => App.setWorkspace(k), { chk: () => App.settings.workspace === k }];

const cmdName = (id) => L(CMDS[id][0], CMDS[id][1]).replace(/…$/, '');
const cmdKeys = (id) => { const o = App.settings.keys && App.settings.keys[id]; const k = o !== undefined ? o : CMDS[id][2]; return Array.isArray(k) ? k : k ? [k] : []; };
const KEY_NAMES = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: ['Spacja', 'Space'], Escape: 'Esc', Delete: 'Del' };
const keyLabel = (k) => k.split(/\+(?=.)/).map(p => { const n = KEY_NAMES[p]; return Array.isArray(n) ? L(...n) : n || p; }).join('+');
// keyboard event -> "Ctrl+Shift+K". Letters follow the layout, the rest uses physical keys so Shift+1 stays "1"
function keyOf(e) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return null;
  const C = { Comma: ',', Period: '.', Semicolon: ';', Quote: "'", Slash: '/', Backslash: '\\', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', NumpadAdd: '=', NumpadSubtract: '-', Space: 'Space' };
  let k = e.key.toUpperCase();
  if (!/^[A-Z]$/.test(k)) k = C[e.code] || (/^Key[A-Z]$/.test(e.code) ? e.code[3] : /^Digit\d$/.test(e.code) ? e.code[5] : e.key);
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + k;
}

const Menus = {
  def: () => [
    [L('Plik', 'File'), [{ label: L('Nowy', 'New'), sub: ['new', 'newSeq', 'newBin', '-', 'newAdjust', 'newMatte', 'newBlack'] }, 'open', { label: L('Otwórz ostatnie', 'Open Recent'), sub: Start.menu() }, 'home', '-', 'save', 'saveAs', 'saveCopy', '-', 'import', 'importSrt', '-', { label: L('Eksportuj', 'Export'), sub: ['export', 'snapshot', 'exportSrt'] }, '-', 'project', '-', 'exit']],
    [L('Edycja', 'Edit'), ['undo', 'redo', '-', 'cut', 'copy', 'paste', 'pasteInsert', 'pasteAttr', 'removeAttr', 'delete', 'ripple', '-', 'duplicate', 'selectAll', 'deselect', '-', 'keys', 'settings']],
    [L('Klip', 'Clip'), ['rename', { label: L('Etykieta', 'Label'), sub: App.labelMenu() }, '-', 'speed', 'gain', '-', 'freeze', 'freezeInsert', 'fitFrame', 'fillFrame', '-', 'insert', 'overwrite', 'replace', '-', 'enable', 'link', 'group', 'ungroup', '-', { label: L('Przesuwanie', 'Nudge'), sub: ['nudgeL', 'nudgeR', 'nudgeL5', 'nudgeR5', 'nudgeUp', 'nudgeDown'] }]],
    [L('Sekwencja', 'Sequence'), ['newSeq', 'project', '-', 'matchFrame', 'split', 'splitAll', 'trimPrev', 'trimNext', 'extend', '-', 'defVideo', 'defAudio', 'defBoth', '-', 'lift', 'extract', 'closeGaps', '-', 'zoomIn', 'zoomOut', 'zoomFit', '-', 'nextEdit', 'prevEdit', '-', 'snap', 'linked', '-', 'addVideoTrack', 'addAudioTrack', 'deleteEmptyTracks']],
    [L('Znaczniki', 'Markers'), ['markIn', 'markOut', 'markClip', 'markSel', '-', 'goIn', 'goOut', '-', 'clearIn', 'clearOut', 'clearInOut', '-', 'marker', 'nextMarker', 'prevMarker', 'clearMarker', 'clearMarkers']],
    [L('Grafika', 'Graphics'), [{ label: L('Nowa warstwa', 'New Layer'), sub: ['newText', 'newRect', 'newEllipse'] }, '-', 'alignH', 'alignV']],
    [L('Widok', 'View'), [{ label: L('Rozdzielczość odtwarzania', 'Playback Resolution'), sub: App.qualityMenu() }, { label: L('Powiększenie', 'Magnification'), sub: App.zoomMenu() }, '-', 'safe', 'loop', 'expandTracks', 'minTracks', '-', 'playInOut', 'playAround', 'fullscreen']],
    [L('Okno', 'Window'), [{ label: L('Przestrzenie robocze', 'Workspaces'), sub: [...Object.keys(WORKSPACES).map(k => 'ws_' + k), '-', 'resetWs'] }, 'maximize', '-', ...Object.keys(PANELS).map(k => 'panel_' + k)]],
    [L('Pomoc', 'Help'), ['help', 'about']]
  ],
  // command ids -> menu items; objects pass through
  ctx(list) {
    return list.map(x => {
      if (x === '-') return x;
      if (typeof x !== 'string') return x.sub ? { ...x, sub: this.ctx(x.sub) } : x;
      const [, , , , o = {}] = CMDS[x];
      return { label: L(CMDS[x][0], CMDS[x][1]), k: cmdKeys(x).slice(0, 1).map(keyLabel)[0], chk: o.chk && o.chk(), dis: o.en && !o.en(), fn: () => App.cmd(x) };
    });
  },
  bar() {
    const bar = document.getElementById('menubar'); bar.innerHTML = '';
    let open = -1;
    this.def().forEach(([name], i) => {
      const b = document.createElement('button'); b.textContent = name;
      const show = () => { bar.querySelectorAll('button').forEach(x => x.classList.toggle('open', x === b)); const r = b.getBoundingClientRect(); App.showCtx(r.left, r.bottom, this.ctx(this.def()[i][1])); open = i; App.onCtxHide = () => { b.classList.remove('open'); open = -1; }; };
      b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); if (open === i) App.hideCtx(); else show(); });
      b.addEventListener('mouseenter', () => { if (open >= 0 && open !== i) show(); });
      bar.appendChild(b);
    });
  }
};
