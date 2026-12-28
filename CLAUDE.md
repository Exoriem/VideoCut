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
  `icons.js`, `i18n.js` (PL/EN, `L('pl','en')`), `effects.js` (rejestr efektów, przejść i LUT dla podglądu i eksportu), `state.js` (Store, cofanie, klatki kluczowe, format projektu), `edit.js` (operacje montażowe), `media.js` (import, proxy, miniatury), `player.js` (podgląd i dźwięk), `overlay.js` (ramka w podglądzie), `timeline.js`, `cursors.js` (kursory narzędzi), `commands.js` (tabela komend: menu i skróty), `monitor.js` (Monitor źródła), `panels.js` (Projekt, Efekty, Historia, mikser, mierniki, wykresy koloru), `inspector.js` (Kontrola efektów, Panel koloru, Właściwości grafiki, Dźwięk podstawowy), `exporter.js` (filtry FFmpeg), `exportview.js` (strona eksportu), `start.js` (ekran startowy, ostatnie projekty), `app.js` (okna, układ, projekt).
- `build/portable.nsi` – okno ładowania wersji przenośnej. `tools/use-portable-template.js` podmienia nim szablon electron-buildera przed budowaniem.
- Ikona: `build/icon.svg` i `build/icon-small.svg` (do 24 px), gotowe pliki `build/icon.ico` i `build/icon.png`. Wspólne źródła ikon wszystkich programów i generator są w `MediaTools/ikony`.

## Zasady, o których łatwo zapomnieć

- `Store.checkpoint()` wywołuj PRZED zmianą. Cofanie podmienia obiekty klipów i ścieżek, więc po nim pobierz je od nowa (`Store.getClip`, `Store.getTrack`).
- Zablokowanej ścieżki nie może zmienić żadna komenda (`isLocked(c)`).
- Shift wyłącza przyciąganie na osi czasu i na podglądzie.
- Układ i skróty mają być takie, do jakich przywykli montażyści. Nie używaj nazw, ikon ani znaków innych programów i firm: ani w programie, ani w opisach.
- Nową komendę dopisz do `CMDS` w `commands.js`, efekt do `EFFECTS`, przejście do `TRANS`. Efekt musi wyglądać tak samo w podglądzie i w eksporcie.
- Uwaga: napisy mają metodę `sub` (`'-'.sub`), więc typ elementu menu sprawdzaj przed `x.sub`.
- Nowe napisy dodawaj w obu językach.
- Oś czasu trzyma w stronie tylko klipy w pobliżu widocznego fragmentu. `Timeline.clipEls[id]` może nie istnieć, więc położenie licz z danych klipu, a nie z elementu.
- `Timeline.drawVisuals` rysuje klip ponownie tylko przy zmianie klucza. Nową rzecz widoczną na klipie dopisz do `key`.
- Eksport uruchamiaj przez `Exporter.export`. Powyżej `MAX_V` klipów obrazu lub `MAX_A` dźwięku dzieli on pracę na części (`ffmpeg:parts`), bo jedno polecenie przekracza limit długości w Windowsie.
- W czasie eksportu okno `#exDlg` (`dialog.showModal`) blokuje cały program. Komunikaty pokazuj wtedy przez `ExportView.note`, bo `toast` jest pod spodem.
- Przy przycinaniu krawędzi podgląd pokazuje `Player.peek` zamiast `Player.time`. Wskaźnik czasu się nie rusza.
- Czasy w projekcie są zaokrąglone do 5 miejsc, więc w eksporcie licz w klatkach (`frameAt`), a nie w sekundach. FFmpeg ucina ułamki klatek i na cięciach robią się czarne klatki.
- Serwer mediów działa na 12 portach, bo Chromium dopuszcza 6 połączeń na port. Adres pliku bierz z `MediaLib.url`.
- Zadania dla mediów (analiza, proxy, miniatury, fale dźwięku) idą przez kolejki `LIMIT` w `media.js`. Fale są zapisywane w `userData/peaks`.
- Program działa w jednej instancji na folder danych. Wersja przenośna czeka z oknem ładowania na plik z `VC_READY_FILE`.
- Test: `VC_TEST_SCRIPT=<plik.js>` wykonuje skrypt w oknie, wypisuje wynik i zamyka program. Używaj osobnego `--user-data-dir` oraz osobnych `TEMP`/`TMP`, żeby nie ruszyć ustawień i autozapisu użytkownika. Przy kilku oknach naraz dodaj `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`, bo Chromium usypia zasłonięte okna.

## Wspólny wygląd z innymi programami

- `src/brand.css` i `src/brand.js` (globalny `Brand`: motywy, akcenty, ikony, ekran startowy, okno Ustawień, strona O programie) to kopie. Źródło jest w `MediaTools/wspolne`, po zmianie uruchom tam `node kopiuj.js`. Nie poprawiaj kopii.
- Kolory bierz ze zmiennych `--b-*`. Okno nazywa się „Ustawienia”, otwiera je Ctrl+, a Anuluj cofa podgląd zmian.

## Nowa wersja

1. Podnieś `version` w `package.json`, zbuduj i sprawdź gotowy plik exe.
2. Zostaw w `dist/` tylko najnowszy instalator i wersję przenośną, resztę usuń. Popraw skrót na pulpicie, jeśli istnieje.
3. Pliki exe są za duże na zwykły commit (limit 100 MB), dodawaj je jako GitHub Release `vX.Y.Z`.

## Jeszcze niesprawdzone

Przebieg instalacji z instalatora, nagrywanie głosu z prawdziwego mikrofonu, kodowanie sprzętowe Intel i AMD.

## Pomysły na dalej

Zagnieżdżone sekwencje, maski, punkt zakotwiczenia i osobna skala X/Y, zmienna prędkość w klipie, multicam.
