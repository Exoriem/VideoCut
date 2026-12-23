# VideoCut

Szybki edytor wideo na Windowsa (Electron + FFmpeg).

## Uruchamianie

- **Ze źródeł:** `npm install`, potem `npm start` (albo dwuklik na `VideoCut.bat`).
- **Budowanie exe:** `npm install`, potem `npm run dist`. W folderze `dist` powstanie instalator (`VideoCut Setup x.y.z.exe`) i wersja przenośna (`VideoCut x.y.z.exe`).

## Funkcje

- Import wideo / audio / obrazów (przycisk, przeciąganie plików, Ctrl+I). Nieobsługiwane kodeki (AVI, WMV, HEVC…) dostają automatycznie proxy do podglądu.
- Podgląd na żywo z efektami, pętla, poklatkowe przewijanie, J/K/L, pełny ekran, zapis klatki do PNG.
- Oś czasu: wiele ścieżek wideo i audio, przeciąganie klipów (także między ścieżkami), przycinanie krawędzi, nożyk, dzielenie (S), usuwanie z zamykaniem luki, duplikowanie, kopiuj/wklej, zaznaczanie ramką, przyciąganie, znaczniki, zoom.
- Wklejanie na klikniętą (podświetloną) ścieżkę; zablokowanej ścieżki nie da się edytować.
- Odłączanie dźwięku od wideo – dźwięk staje się osobnym klipem, który przesuwasz niezależnie.
- Prędkość 0.1×–8× (z zachowaniem wysokości dźwięku lub bez), odtwarzanie od tyłu, stop-klatka.
- Dźwięk: głośność do 300%, wyciszanie, pojawianie się/zanikanie, basy i soprany, wyciszanie ścieżek.
- Obraz: skala, pozycja (też przeciąganie w podglądzie i kółko myszy), obrót, krycie, odbicia, przejścia fade.
- Efekty: jasność, kontrast, nasycenie, odcień, rozmycie, skala szarości, sepia, winieta, pikseloza, negatyw + 15 gotowych filtrów.
- Napisy: gotowe style, dowolna czcionka, kolor, obrys, cień, tło.
- Projekt: rozdzielczość (16:9, 9:16 TikTok, 1:1, 4:5, 4K…), FPS, kolor tła; zapis/odczyt `.vcut`, autozapis, cofnij/ponów.
- Eksport: MP4, MOV, MKV, WebM, GIF, MP3, WAV; wybór rozdzielczości, FPS, jakości, zakresu między znacznikami; pasek postępu.
- Ustawienia: polski / English, motyw ciemny / północ (OLED) / jasny, kolor akcentu, jakość podglądu, informacje o twórcy.

Skróty klawiszowe: przycisk z klawiaturą na górnym pasku.

Twórca: [Exoriem](https://github.com/Exoriem)
