# VideoCut

A fast video editor for Windows. Use it to cut and join clips, build a film on several tracks, add titles, transitions and effects, correct color, mix sound and export the result to a ready file.

Everything runs on your computer: no account, no upload and no watermark.

## Download and run

Get one of the files from the [latest release](https://github.com/Exoriem/VideoCut/releases/latest):

- **`VideoCut.Setup.….exe`**: the installer. It adds VideoCut to the Start menu and the desktop.
- **`VideoCut.….exe`**: the portable version. Just run it, nothing is installed. The first start takes a little longer because the program unpacks itself.

Requires 64-bit Windows 10 or 11. Everything needed for editing and export is included. The program is not digitally signed, so Windows may show a warning on the first start. Choose **More info → Run anyway**.

## First steps

1. **Start a project** on the start screen, or drop video files onto the window.
2. **Import media** with **Ctrl+I** and drag the files from the Project panel to the timeline.
3. **Cut**: the razor (**C**) splits a clip, the selection tool (**V**) moves clips and trims their edges, and **Shift+Delete** removes a clip and closes the gap.
4. **Add effects and transitions** by dragging them from the Effects panel onto clips.
5. **Export** with **Ctrl+M**. Choose a format and quality, and follow the progress and remaining time.

**Space** plays and stops, **Ctrl+S** saves the project as a `.vcut` file, and holding **Shift** while dragging turns snapping off. Press **F1** for all shortcuts; you can also set your own.

## Features

- **Editing**: many video and audio tracks, in and out points, insert and overwrite, ripple, roll, slip and slide tools, linked clips, markers, freeze frames, speed change and reverse playback, several sequences in one project
- **Keyframes**: animate position, scale, rotation, opacity, volume and many effects
- **Color**: basic corrections, curves, color wheels, color lookup tables (`.cube`) and video scopes
- **Effects**: green-screen keying, blur, sharpen, crop, blend modes, adjustment layers, video and audio transitions
- **Titles and captions**: text, shapes, ready-made styles, import and export of SRT captions
- **Sound**: track mixer, audio effects, voice recording, and music that gets quieter under speech by itself
- **Export**: H.264, HEVC, ProRes, MOV, MKV, WebM, GIF, MP3, AAC and WAV, with hardware encoding when the graphics card supports it
- **Your way**: workspaces for editing, color, effects, audio and titles, light and dark themes, accent color, English or Polish interface

## Good to know

- Clips on a locked track cannot be changed.
- Projects from version 1.x open normally and are converted to the new format.
- Not included: nested sequences, masks and tracking, multi-camera editing, separate horizontal and vertical scale, variable speed inside one clip, automatic transcription and plug-ins.

## Build from source

Requires Node.js.

```powershell
npm install
npm start
npm run dist
```

`npm start` runs the program and `npm run dist` creates the installer and the portable version in `dist`.

---

Made by [Exoriem](https://github.com/Exoriem)
