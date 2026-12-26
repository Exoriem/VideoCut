# VideoCut

Szybki edytor wideo na Windowsa (Electron + FFmpeg).

## Uruchamianie

- **Ekran startowy**: nowy projekt, otwieranie, import, przeciąganie plików i lista ostatnich projektów.
- **Ze źródeł:** `npm install`, potem `npm start` (albo dwuklik na `VideoCut.bat`).
- **Budowanie exe:** `npm install`, potem `npm run dist`. W folderze `dist` powstanie instalator (`VideoCut Setup x.y.z.exe`) i wersja przenośna (`VideoCut x.y.z.exe`).

## Funkcje

Układ, menu, narzędzia i skróty odpowiadają Adobe Premiere Pro.

- **Panele:** Monitor źródła, Program, Kontrola efektów, Mikser ścieżek, Lumetri Scopes, Projekt (kosze, widok listy i ikon), Efekty, Znaczniki, Historia, Informacje, Lumetri Color, Właściwości grafiki, Dźwięk podstawowy. Przestrzenie robocze: Montaż, Kolor, Efekty, Audio, Napisy i grafika.
- **Montaż:** montaż trzypunktowy (I/O, Wstaw, Nadpisz), Lift/Extract, narzędzia V, A, B, N, R, C, Y, U, P, H, Z, T, Ripple Delete, Q/W, połączone klipy, ścieżki docelowe, Sync Lock, M/S, nagrywanie głosu, wiele sekwencji, znaczniki, stop-klatka, prędkość i odtwarzanie od tyłu.
- **Klatki kluczowe:** ruch, krycie, głośność i wiele efektów, z interpolacją liniową, Ease i Hold.
- **Efekty i przejścia:** korekcja koloru z krzywymi, kołami i LUT (.cube), Ultra Key, rozmycie, wyostrzanie, kadrowanie, tryby mieszania, warstwy dopasowania, przejścia wideo i audio, efekty dźwięku, automatyczne ściszanie muzyki pod dialogiem.
- **Grafika i napisy:** tekst, prostokąt, elipsa, gotowe style, import i eksport SRT.
- **Eksport:** H.264, HEVC, ProRes, MOV, MKV, WebM, GIF, MP3, AAC, WAV; kodowanie sprzętowe NVIDIA / Intel / AMD, jeśli karta je obsługuje.
- **Ustawienia:** polski / English, motywy (jak w Windows, ciemny, czarny, jasny), kolor akcentu, własne skróty klawiszowe (Edycja → Skróty klawiszowe). Projekty z wersji 1.x otwierają się i są zamieniane na nowy format.

Shift przytrzymany podczas przeciągania wyłącza przyciąganie. Zablokowanej ścieżki nie da się edytować.

## Czego nie ma względem Premiere Pro

Zagnieżdżone sekwencje, maski i śledzenie, multicam, osobna skala w poziomie i pionie, punkt zakotwiczenia, zmienna prędkość w jednym klipie, automatyczna transkrypcja, wtyczki, praca zespołowa i Dynamic Link.

Twórca: [Exoriem](https://github.com/Exoriem)
