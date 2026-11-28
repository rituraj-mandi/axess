# Axess

A right-side Windows Dynamic Island unifying **Flow.Launcher + Everything**, **WindyLand** productivity utilities, and standalone **Axess Phone** integration in a single Electron desktop app.

## Features

- **Right-Side Living Notch**: Docked to the right edge of your primary monitor and vertically draggable. Displays live **CPU %**, **RAM %**, **Network throughput**, and a compact **Now Playing** mini-strip.
- **Flow.Launcher + Everything Search (`Alt+Space`)**:
  - Apps & Start Menu programs, browser bookmarks, Everything (`es.exe`) + local file search
  - Inline calculator (`= 12 * (3 + 4)`), shell commands (`> command`), process killer (`kill <name>`), web search (`?`, `g`, `yt`, `gh`), and Windows system actions (`lock`, `sleep`, `restart`, `shutdown`, `taskmgr`, `recycle`)
- **Productivity & Media**:
  - **Now Playing**: Windows GSMTC media metadata, album art, play/pause, previous/next
  - **Timer, Stopwatch & Pomodoro**: Presets, lap timing, focus/break cycles, and completion chimes
  - **To-Do**: Tasks with optional scheduled reminders and Windows notifications
  - **File Shelf**: Drag & drop files onto the notch or shelf and drag items out to any app
  - **Clipboard History**: Text, images, and file lists with pin-to-keep
- **Axess Phone (`axess-core` + `adb` + `scrcpy`)**:
  - **Pairing & Connection**: QR pairing over `iroh` QUIC and USB/Wireless ADB, with Home **Disconnect / Reconnect** (offline toggle without unpairing), live **Active / Unactive** status pill, and live phone battery readout
  - **Phone Controls**: Quick **DND** and **Torch** toggles, **Phone as speaker** (Windows WASAPI loopback audio streamed to phone), **Send files**, **Send clipboard**, and **Find phone**
  - **Mirror Screen**: Opens in a dedicated **Axess · Phone Mirror** window (`scrcpy` over ADB or live H.264 stream over Wi-Fi)
  - **Calls**: Auto-loaded Recent call history and Contacts, search filter, keypad dialer, and green quick-call buttons that place calls directly on the phone
  - **Photos**: Auto-loaded square thumbnail previews with one-click backup
  - **Files**: Auto-loaded phone storage browser supporting folder navigation, file download, and file upload
  - **Windows Notifications**: Native Windows toast alerts for phone notifications and received files
  - **Themes & Settings**: Glass and Graphite themes alongside General, Devices, Audio, Files & Sync, Shortcuts, Storage, and Connection Doctor settings

## Setup & Commands

```powershell
npm install
npm start
npm test
npm run dist
```

- `npm start` — Run Axess in Electron development mode
- `npm test` — Run smoke tests (`tests/smoke.test.js`)
- `npm run dist` — Build the Windows NSIS installer (`dist/Axess Setup 1.0.0.exe`)
