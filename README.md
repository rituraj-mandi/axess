# Axess

A right-side Windows Dynamic Island unifying **Flow.Launcher + Everything**, **WindyLand** productivity utilities, and **Axess Phone** integration (based on **NectarLink 1.5**) in a single Electron desktop app.

![Axess Preview](docs/ss.png)

## Credits & Original Work

Axess builds upon and combines ideas, architecture, and companion functionality from the following open-source projects:

- **[thtbee/nectarlink](https://github.com/thtbee/nectarlink)** *(based on **NectarLink 1.5**)* — *Your Android phone and your PC, working as one. Windows and Linux. Local-first, end-to-end encrypted, no account.*
- **[Flow-Launcher/Flow.Launcher](https://github.com/Flow-Launcher/Flow.Launcher)** — *Quick file search & app launcher for Windows with community-made plugins.*
- **[shabab239/WindyLand](https://github.com/shabab239/WindyLand)** — *Open-source Dynamic Island-style notch for Windows: music, timers, reminders, clipboard, file shelf and much more. Written in Rust. Not affiliated with Apple.*

## Features

- **Right-Side Living Notch**: Docked to the right edge of your primary monitor. Displays live **CPU %**, **RAM %**, and **Network throughput**, smoothly switching on hover to a compact **Music Player** mini-strip with an interactive vertical grab timeline, track artwork thumbnail, and transport controls (`Previous`, `Play/Pause`, `Next`). Clicking the music strip opens the **AXESS** panel.
- **Flow.Launcher + Everything Search (`Alt+Space`)**:
  - Windows Start Menu, `App Paths`, and `Get-StartApps` app launcher, browser bookmarks, and multi-drive local / Everything (`es.exe`) file search with typed icons (App, Folder, PDF, Image, Media, Globe, etc.)
  - Inline calculator (`= 12 * (3 + 4)`), shell commands (`> command`), process killer (`kill <name>`), web search (`?`, `g`, `b` defaulting to Bing, configurable in Settings, plus `yt`, `gh`), and Windows system actions (`lock`, `sleep`, `restart`, `shutdown`, `taskmgr`, `recycle`)
  - Theme synced automatically between **Glass** (Light) and **Graphite** (Dark)
- **Productivity & Media**:
  - **Local Music Folder & GSMTC Media**: Choose a local music folder in Settings or control Windows GSMTC playback with track artwork and vertical timeline scrubbing
  - **To-Do**: Tasks with date/time reminders, quick `+15m`/`+1h` chips, and Windows notifications
  - **File Shelf**: Drag & drop files onto the notch or dropzone and drag items out to any app
  - **Clipboard History**: Text (`Tt`), image, and file entries with quick filter and one-click `Copy`
  - **Pin Open**: Pin button in the header keeps AXESS open when clicking outside; unpinned panels return to Home on blur
- **Axess Phone (`axess-core` + `adb` + `scrcpy`)**:
  - **Pairing & Connection**: QR pairing over `iroh` QUIC and USB/Wireless ADB, with Home **Disconnect / Reconnect** (offline toggle without unpairing), live **Active / Unactive** status pill, and live phone battery readout
  - **Phone Controls**: Quick **DND** and **Torch** toggles, **Send files**, **Send clipboard**, and **Find phone**
  - **Mirror Screen**: Opens in a dedicated **Axess · Phone Mirror** window (`scrcpy` over ADB or live H.264 stream over Wi-Fi)
  - **Calls**: Auto-loaded Recent call history and Contacts, search filter, keypad dialer, and quick-call buttons that place calls directly on the phone
  - **Photos**: Auto-loaded square recent-photo previews showing the full image with drag-and-drop export and one-click backup
  - **Files**: Auto-loaded phone storage browser supporting folder navigation, file download, and file upload
  - **Windows Notifications**: Native Windows toast alerts for phone notifications and received files
  - **Themes & Settings**: Glass (Light) and Graphite (Dark) themes alongside Appearance, Devices, Files & Downloads folder picker, and Connection Doctor settings (stays open when clicking outside)

## Setup & Commands

```powershell
npm install
npm start
npm test
npm run dist
```

- `npm start` — Run Axess in Electron development mode
- `npm test` — Run smoke tests (`tests/smoke.test.js`)
- `npm run dist` — Build Windows NSIS installers for `x64`, `ia32` (`x32`), and `arm64` (`dist/Axess Setup 1.0.0.exe`, `-x64.exe`, `-ia32.exe`, `-arm64.exe`)
- `npm run dist:x64` / `npm run dist:x32` / `npm run dist:arm` — Build a single architecture installer
