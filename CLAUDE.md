# VideoCut – notatki dla osoby (lub Claude'a) wznawiającej pracę

Edytor wideo na Windowsa: Electron + FFmpeg, bez bundlera i frameworków. Z autorem rozmawiamy po polsku.

## Odtworzenie na nowym komputerze

1. Zainstaluj Git i Node.js.
2. `git clone https://github.com/Exoriem/VideoCut.git`, wejdź do folderu, `npm install`.
3. `npm start` uruchamia program, `npm run dist` buduje instalator i wersję przenośną do `dist/` (kilka minut).

W repozytorium nie ma projektów `.vcut`, filmów, `node_modules` ani `dist`.

## Pliki

- `main.js` – okna, ekran ładowania, lokalny serwer mediów (127.0.0.1, token), ustawienia, FFmpeg. `preload.js` – `window.api`.
- `src/` – zwykłe skrypty ze wspólnymi globalami, ładowane w kolejności z `index.html`:
  `i18n.js` (PL/EN), `state.js` (Store, cofanie), `media.js` (import, proxy, miniatury), `player.js` (podgląd), `overlay.js` (ramka zaznaczenia, przyciąganie), `timeline.js`, `inspector.js`, `exporter.js` (filtry FFmpeg), `app.js` (komendy, okna, skróty).
- `build/portable.nsi` – okno ładowania wersji przenośnej. `tools/use-portable-template.js` podmienia nim szablon electron-buildera przed budowaniem.
- `tools/make-icon.js` – tworzy `build/icon.png` z `icon.svg`.

## Zasady, o których łatwo zapomnieć

- `Store.checkpoint()` wywołuj PRZED zmianą. Cofanie podmienia obiekty klipów i ścieżek, więc po nim pobierz je od nowa (`Store.getClip`, `Store.getTrack`).
- Zablokowanej ścieżki nie może zmienić żadna komenda (`isLocked(c)`).
- Shift wyłącza przyciąganie na osi czasu i na podglądzie.
- Nowe napisy dodawaj w obu językach.
- Program działa w jednej instancji na folder danych. Wersja przenośna czeka z oknem ładowania na plik z `VC_READY_FILE`.
- Test: `VC_TEST_SCRIPT=<plik.js>` wykonuje skrypt w oknie, wypisuje wynik i zamyka program. Używaj osobnego `--user-data-dir` oraz osobnych `TEMP`/`TMP`, żeby nie ruszyć ustawień i autozapisu użytkownika.

## Nowa wersja

1. Podnieś `version` w `package.json`, zbuduj i sprawdź gotowy plik exe.
2. Zostaw w `dist/` tylko najnowszy instalator i wersję przenośną, resztę usuń. Popraw skrót na pulpicie, jeśli istnieje.
3. Pliki exe są za duże na zwykły commit (limit 100 MB), dodawaj je jako GitHub Release `vX.Y.Z`.

## Jeszcze niesprawdzone

Eksport MOV/MKV/WAV, proxy dla AVI/WMV/HEVC oraz przebieg instalacji z instalatora.
