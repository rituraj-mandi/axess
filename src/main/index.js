const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  shell,
  Notification,
  dialog,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const Store = require('./store');
const SystemMonitor = require('./services/systemMonitor');
const MediaService = require('./services/mediaService');
const ClipboardService = require('./services/clipboardService');
const LauncherService = require('./services/launcherService');
const AxessBridge = require('./services/axessBridge');

const COLLAPSED_W = 54;
const COLLAPSED_H = 206;
const MEDIA_W = 68;
const MEDIA_H = 248;
const EXPANDED_W = 294;
const EXPANDED_H = 540;
const PHONE_W = 450;
const PHONE_H = 580;

let mainWindow = null;
let searchWindow = null;
let mirrorWindow = null;
let tray = null;
let store = null;
let systemMonitor = null;
let mediaService = null;
let clipboardService = null;
let launcherService = null;
let axessBridge = null;
let isExpanded = false;
let isPinned = false;
let expandMode = 'axess';
let reminderTimer = null;
let activeDialogs = 0;
let closedView = 'sys';
let expandGuardUntil = 0;

// 16x16 crisp teal/indigo SVG icon for System Tray
const TRAY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <rect x="2" y="2" width="28" height="28" rx="9" fill="#0f172a" stroke="#38bdf8" stroke-width="2.5"/>
  <rect x="21" y="7" width="5" height="18" rx="2.5" fill="#38bdf8"/>
  <circle cx="12" cy="16" r="4" fill="#a855f7"/>
</svg>`;

function getBoundsForState(expanded, mode = expandMode) {
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const dockYPercent = store.get('settings').dockYPercent ?? 48;

  const targetW = expanded
    ? (mode === 'phone' ? PHONE_W : EXPANDED_W)
    : (closedView === 'media' ? MEDIA_W : COLLAPSED_W);
  const targetH = expanded
    ? Math.min(mode === 'phone' ? PHONE_H : EXPANDED_H, wa.height - 24)
    : (closedView === 'media' ? MEDIA_H : COLLAPSED_H);
  const w = targetW;
  const h = targetH;

  const centerY = wa.y + Math.round((wa.height * dockYPercent) / 100);
  let y = Math.round(centerY - h / 2);
  y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - h - 8, y));

  const x = wa.x + wa.width - w;
  return { x, y, width: w, height: h };
}

let expandAnimTimer = null;

function getAppIcon() {
  const candidates = [
    path.join(__dirname, '../renderer/assets/ax-app-icon.png'),
    path.join(__dirname, '../renderer/assets/ax-logo-4k.png'),
    path.join(__dirname, '../../build/icon.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(TRAY_ICON_SVG).toString('base64')}`
  );
}

function animateBounds(target) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (expandAnimTimer) {
    clearInterval(expandAnimTimer);
    expandAnimTimer = null;
  }
  const start = mainWindow.getBounds();
  if (
    start.x === target.x &&
    start.y === target.y &&
    start.width === target.width &&
    start.height === target.height
  ) {
    return;
  }
  // Single atomic HWND bounds resize avoids Windows DWM/swapchain jitter while CSS drives 60fps GPU slide/fade.
  mainWindow.setBounds(target, false);
}

function setExpanded(expanded, pin = false, mode = expandMode) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  isExpanded = expanded;
  isPinned = expanded ? !!pin : false;
  if (expanded && mode) expandMode = mode;
  if (!expanded) closedView = 'sys';
  const bounds = getBoundsForState(expanded, expandMode);
  animateBounds(bounds);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  if (expanded) {
    expandGuardUntil = Date.now() + 450;
    app.focus({ steal: true });
    mainWindow.focus();
  } else if (mainWindow.isFocused()) {
    mainWindow.blur();
  }
  mainWindow.webContents.send('island:expandState', { expanded: isExpanded, pinned: isPinned, mode: expandMode });
}

function applyAutoStart(enabled) {
  const appFolder = path.resolve(__dirname, '../..');
  try {
    if (app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: enabled });
    } else {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: [appFolder],
      });
    }
  } catch {
    // Fallback to HKCU Run key via reg.exe
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    if (enabled) {
      const cmd = app.isPackaged
        ? `"${process.execPath}"`
        : `"${process.execPath}" "${appFolder}"`;
      execFile('reg.exe', ['add', key, '/v', 'axess', '/t', 'REG_SZ', '/d', cmd, '/f'], { windowsHide: true });
    } else {
      execFile('reg.exe', ['delete', key, '/v', 'axess', '/f'], { windowsHide: true });
    }
  }
}

function createWindow() {
  const bounds = getBoundsForState(false);
  mainWindow = new BrowserWindow({
    ...bounds,
    title: '',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.showInactive();
  });

  mainWindow.on('blur', () => {
    if (!isExpanded || expandMode === 'phone' || isPinned || activeDialogs > 0 || Date.now() < expandGuardUntil) return;
    setTimeout(() => {
      if (
        mainWindow &&
        !mainWindow.isDestroyed() &&
        !mainWindow.isFocused() &&
        isExpanded &&
        expandMode !== 'phone' &&
        !isPinned &&
        activeDialogs === 0 &&
        Date.now() >= expandGuardUntil
      ) {
        setExpanded(false, false);
      }
    }, 60);
  });
}

function createSearchWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const w = 680;
  const h = 460;
  const x = wa.x + Math.round((wa.width - w) / 2);
  const y = wa.y + Math.round(wa.height * 0.18);

  searchWindow = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    title: '',
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  searchWindow.setAlwaysOnTop(true, 'screen-saver');
  searchWindow.loadFile(path.join(__dirname, '../renderer/search.html'));

  searchWindow.on('blur', () => {
    if (searchWindow && !searchWindow.isDestroyed() && searchWindow.isVisible()) {
      searchWindow.hide();
    }
  });
}

function openMirrorWindow(initInfo = {}) {
  if (mirrorWindow && !mirrorWindow.isDestroyed()) {
    mirrorWindow.show();
    mirrorWindow.focus();
    mirrorWindow.webContents.send('mirror:init', initInfo);
    return;
  }

  mirrorWindow = new BrowserWindow({
    width: 410,
    height: 820,
    minWidth: 320,
    minHeight: 540,
    title: 'Axess · Phone Mirror',
    frame: true,
    resizable: true,
    transparent: false,
    alwaysOnTop: false,
    skipTaskbar: false,
    autoHideMenuBar: true,
    icon: getAppIcon(),
    backgroundColor: '#0f172a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mirrorWindow.loadFile(path.join(__dirname, '../renderer/mirror.html'));

  mirrorWindow.once('ready-to-show', () => {
    mirrorWindow?.show();
    mirrorWindow?.focus();
  });

  mirrorWindow.webContents.once('did-finish-load', () => {
    mirrorWindow?.webContents.send('mirror:init', initInfo);
  });

  mirrorWindow.on('closed', () => {
    mirrorWindow = null;
    axessBridge?.action('mirrorStop', {}).catch(() => {});
  });
}

function toggleSearchWindow(forceOpen = null) {
  if (!searchWindow || searchWindow.isDestroyed()) createSearchWindow();
  const shouldOpen = forceOpen !== null ? forceOpen : !searchWindow.isVisible();
  if (shouldOpen) {
    const wa = screen.getPrimaryDisplay().workArea;
    const w = 680;
    const h = 460;
    searchWindow.setBounds({
      x: wa.x + Math.round((wa.width - w) / 2),
      y: wa.y + Math.round(wa.height * 0.18),
      width: w,
      height: h,
    });
    searchWindow.show();
    searchWindow.focus();
    searchWindow.webContents.send('settings:theme', store.get('settings').axTheme || 'graphite');
    searchWindow.webContents.send('island:openSearch');
  } else {
    searchWindow.hide();
  }
}

function createTray() {
  const icon = getAppIcon();
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('Axess — Right-side Dynamic Island');

  const rebuildMenu = () => {
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open axess Island',
        click: () => setExpanded(true, true),
      },
      {
        label: 'Search (Alt+Space)',
        click: () => toggleSearchWindow(true),
      },
      { type: 'separator' },
      {
        label: 'Refresh Search Index',
        click: () => launcherService.refreshIndex(),
      },
      { type: 'separator' },
      {
        label: 'Quit axess',
        click: () => app.quit(),
      },
    ]);
    tray.setContextMenu(menu);
  };

  rebuildMenu();
  tray.on('click', () => setExpanded(!isExpanded, !isExpanded));
}

function registerIpc() {
  ipcMain.handle('window:setExpanded', (_, { expanded, pin, mode }) => {
    setExpanded(expanded, pin, mode || expandMode);
    return { expanded: isExpanded, pinned: isPinned, mode: expandMode };
  });

  ipcMain.handle('window:setClosedView', (_, view) => {
    closedView = view === 'media' ? 'media' : 'sys';
    if (!isExpanded && mainWindow && !mainWindow.isDestroyed()) {
      animateBounds(getBoundsForState(false));
    }
    return closedView;
  });

  ipcMain.handle('searchWindow:open', () => {
    toggleSearchWindow(true);
    return true;
  });

  ipcMain.handle('searchWindow:close', () => {
    toggleSearchWindow(false);
    return true;
  });

  ipcMain.handle('window:moveDockY', (_, deltaY) => {
    const wa = screen.getPrimaryDisplay().workArea;
    const cur = store.get('settings').dockYPercent ?? 48;
    const next = Math.max(12, Math.min(88, cur + (deltaY / wa.height) * 100));
    store.update('settings', { ...store.get('settings'), dockYPercent: next });
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBounds(getBoundsForState(isExpanded), false);
    }
    return next;
  });

  ipcMain.handle('app:getInitialState', () => ({
    settings: store.get('settings'),
    todos: store.get('todos'),
    clipboard: store.get('clipboard'),
    shelf: store.get('shelf'),
    pomodoro: store.get('pomodoro'),
    system: systemMonitor.latest,
    media: mediaService.latest,
    phone: axessBridge.getState(),
    everythingActive: !!launcherService.esPath,
  }));

  ipcMain.handle('launcher:search', (_, query) => launcherService.search(query));
  ipcMain.handle('launcher:execute', (_, item) => launcherService.execute(item));

  ipcMain.handle('media:control', (_, action) => {
    mediaService.control(action);
    return true;
  });
  ipcMain.handle('music:chooseDir', async () => {
    const cur = store.get('settings').musicDir || app.getPath('music');
    activeDialogs += 1;
    let res;
    try {
      res = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose music folder for Axess player',
        defaultPath: cur,
        properties: ['openDirectory'],
      });
    } finally {
      activeDialogs = Math.max(0, activeDialogs - 1);
    }
    if (res.canceled || !res.filePaths.length) return { ok: false };
    const chosen = res.filePaths[0];
    const next = { ...store.get('settings'), musicDir: chosen };
    store.update('settings', next);
    const tracks = mediaService.listLocalTracks(chosen);
    return { ok: true, musicDir: chosen, tracks };
  });
  ipcMain.handle('music:listTracks', (_, dir) => {
    const targetDir = dir || store.get('settings').musicDir || '';
    const tracks = mediaService.listLocalTracks(targetDir);
    return { ok: true, musicDir: targetDir, tracks };
  });

  ipcMain.handle('clipboard:copy', (_, id) => clipboardService.copyItem(id));
  ipcMain.handle('clipboard:togglePin', (_, id) => clipboardService.togglePin(id));
  ipcMain.handle('clipboard:remove', (_, id) => clipboardService.remove(id));
  ipcMain.handle('clipboard:clearUnpinned', () => clipboardService.clearUnpinned());

  ipcMain.handle('shelf:add', (_, paths) => {
    const current = store.get('shelf') || [];
    const existing = new Set(current.map((s) => s.path));
    const added = [];
    for (const p of paths) {
      if (!p || existing.has(p) || !fs.existsSync(p)) continue;
      const st = fs.statSync(p);
      added.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: path.basename(p),
        path: p,
        size: st.isDirectory() ? 0 : st.size,
        isDir: st.isDirectory(),
        addedAt: Date.now(),
      });
    }
    const next = [...added, ...current].slice(0, 40);
    store.update('shelf', next);
    return next;
  });

  ipcMain.handle('shelf:remove', (_, id) => {
    const next = (store.get('shelf') || []).filter((s) => s.id !== id);
    store.update('shelf', next);
    return next;
  });

  ipcMain.handle('shelf:open', (_, filePath) => shell.openPath(filePath));
  ipcMain.handle('shelf:reveal', (_, filePath) => shell.showItemInFolder(filePath));

  ipcMain.on('shelf:dragStart', async (event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const icon = await app.getFileIcon(filePath, { size: 'normal' });
      event.sender.startDrag({ file: filePath, icon });
    } catch {
      const fallbackIcon = nativeImage.createFromDataURL(
        `data:image/svg+xml;base64,${Buffer.from(TRAY_ICON_SVG).toString('base64')}`
      );
      event.sender.startDrag({ file: filePath, icon: fallbackIcon });
    }
  });

  ipcMain.handle('todos:save', (_, todos) => store.update('todos', todos));
  ipcMain.handle('pomodoro:save', (_, pomodoro) => store.update('pomodoro', pomodoro));

  ipcMain.handle('app:notify', (_, { title, body }) => {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
    return true;
  });

  ipcMain.handle('phone:qrSvg', async (_, text) => {
    try {
      const QRCode = require('qrcode');
      return await QRCode.toString(text, {
        type: 'svg',
        margin: 3,
        errorCorrectionLevel: 'M',
        color: { dark: '#000000', light: '#ffffff' },
      });
    } catch {
      return '';
    }
  });
  ipcMain.handle('phone:refreshPair', () => {
    axessBridge.startPairSession();
    return axessBridge.getState();
  });
  ipcMain.handle('phone:wirelessAdb', (_, hostPort) => axessBridge.connectWirelessAdb(hostPort));
  ipcMain.handle('phone:setOffline', (_, offline) => axessBridge.setOffline(offline));
  ipcMain.handle('phone:disconnect', () => axessBridge.disconnect());
  ipcMain.handle('phone:action', async (_, { name, payload }) => {
    if (name === 'sendFiles') {
      activeDialogs += 1;
      let res;
      try {
        res = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'] });
      } finally {
        activeDialogs = Math.max(0, activeDialogs - 1);
      }
      if (res.canceled || !res.filePaths.length) return { ok: false };
      return axessBridge.sendFiles(res.filePaths);
    }
    const res = await axessBridge.action(name, payload);
    if (name === 'mirror' && res && res.openMirrorWindow) {
      openMirrorWindow({ mode: res.mode });
    }
    return res;
  });
  ipcMain.handle('phone:listCalls', () => axessBridge.listCallHistory());
  ipcMain.handle('phone:listContacts', (_, query) => axessBridge.listContacts(query));
  ipcMain.handle('phone:listPhotos', () => axessBridge.listPhotos());
  ipcMain.handle('phone:backupPhoto', (_, remotePath) => axessBridge.backupPhoto(remotePath));
  ipcMain.handle('phone:preparePhoto', (_, { remotePath, thumb, name }) => axessBridge.downloadPhotoToCache(remotePath, thumb, name));
  ipcMain.on('phone:dragPhoto', async (event, { remotePath, thumb, name }) => {
    const filePath = axessBridge.getStagedPhotoPath(remotePath, thumb, name);
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const img = nativeImage.createFromPath(filePath);
      const icon = !img.isEmpty() ? img.resize({ width: 64, height: 64 }) : await app.getFileIcon(filePath, { size: 'normal' });
      event.sender.startDrag({ file: filePath, icon });
    } catch {
      const fallbackIcon = nativeImage.createFromDataURL(
        `data:image/svg+xml;base64,${Buffer.from(TRAY_ICON_SVG).toString('base64')}`
      );
      event.sender.startDrag({ file: filePath, icon: fallbackIcon });
    }
  });
  ipcMain.handle('phone:chooseDownloadsDir', async () => {
    activeDialogs += 1;
    let res;
    try {
      res = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose download folder for phone files',
        defaultPath: axessBridge.downloadsDir,
        properties: ['openDirectory', 'createDirectory'],
      });
    } finally {
      activeDialogs = Math.max(0, activeDialogs - 1);
    }
    if (res.canceled || !res.filePaths.length) return { ok: false };
    const chosen = res.filePaths[0];
    const next = { ...store.get('settings'), downloadsDir: chosen };
    store.update('settings', next);
    axessBridge.setDownloadsDir(chosen);
    return { ok: true, downloadsDir: chosen, state: axessBridge.getState() };
  });
  ipcMain.handle('phone:listFiles', (_, remotePath) => axessBridge.listFiles(remotePath));
  ipcMain.handle('phone:downloadFile', (_, remotePath) => axessBridge.downloadFile(remotePath));
  ipcMain.handle('phone:uploadFile', async (_, remoteDir) => {
    activeDialogs += 1;
    let res;
    try {
      res = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'] });
    } finally {
      activeDialogs = Math.max(0, activeDialogs - 1);
    }
    if (res.canceled || !res.filePaths.length) return { ok: false };
    let last = { ok: false };
    for (const f of res.filePaths) {
      last = await axessBridge.uploadFile(f, remoteDir || '');
    }
    return last;
  });
  ipcMain.handle('phone:captureScreen', () => axessBridge.captureScreen());
  ipcMain.handle('phone:tapScreen', (_, { x, y }) => axessBridge.tapScreen(x, y));

  ipcMain.handle('settings:update', (_, partial) => {
    const next = { ...store.get('settings'), ...partial, autoStart: true };
    store.update('settings', next);
    applyAutoStart(true);
    if ('everythingCliPath' in partial) launcherService.esPath = launcherService._findEverythingCli();
    if ('axTheme' in partial && searchWindow && !searchWindow.isDestroyed()) {
      searchWindow.webContents.send('settings:theme', next.axTheme || 'graphite');
    }
    return next;
  });
}

function startTodoReminderLoop() {
  reminderTimer = setInterval(() => {
    const todos = store.get('todos') || [];
    const now = Date.now();
    let changed = false;
    const updated = todos.map((t) => {
      if (!t.done && t.dueAt && !t.reminded && t.dueAt <= now) {
        changed = true;
        if (Notification.isSupported()) {
          new Notification({ title: 'axess To-Do Reminder', body: t.text }).show();
        }
        mainWindow?.webContents.send('todo:reminder', t);
        return { ...t, reminded: true };
      }
      return t;
    });
    if (changed) {
      store.update('todos', updated);
    }
  }, 5000);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    setExpanded(true, true);
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.axess.dynamicisland');
    store = new Store(app.getPath('userData'));
    store.update('settings', { ...store.get('settings'), autoStart: true });
    applyAutoStart(true);

    systemMonitor = new SystemMonitor();
    mediaService = new MediaService();
    clipboardService = new ClipboardService(store);
    launcherService = new LauncherService(store);
    axessBridge = new AxessBridge(app.getPath('userData'), store.get('settings').downloadsDir || '');

    registerIpc();
    createWindow();
    createSearchWindow();
    createTray();

    systemMonitor.onUpdate((data) => mainWindow?.webContents.send('system:update', data));
    mediaService.onUpdate((data) => mainWindow?.webContents.send('media:update', data));
    clipboardService.onUpdate((data) => mainWindow?.webContents.send('clipboard:update', data));
    axessBridge.onUpdate((data) => {
      mainWindow?.webContents.send('phone:update', data);
      if (mirrorWindow && !mirrorWindow.isDestroyed()) {
        mirrorWindow.webContents.send('phone:update', data);
      }
    });
    axessBridge.onMirrorFrame((frame) => {
      if (mirrorWindow && !mirrorWindow.isDestroyed()) {
        mirrorWindow.webContents.send('phone:mirrorFrame', frame);
      }
    });
    axessBridge.onPhoneNotification(({ device, app: appName, title, text }) => {
      if (!Notification.isSupported()) return;
      const head = appName || device || 'Phone Notification';
      const body = [title, text].filter(Boolean).join(' — ') || 'New notification';
      new Notification({ title: head, body }).show();
    });
    axessBridge.onFileReceived(({ device, path: filePath, name, recording }) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({
        title: recording ? 'Voice recording received' : 'File received from phone',
        body: `${name || path.basename(filePath || 'File')} from ${device || 'Phone'}`,
      });
      n.on('click', () => {
        if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
        else shell.openPath(axessBridge.downloadsDir);
      });
      n.show();
    });

    systemMonitor.start(1500);
    mediaService.start();
    clipboardService.start(800);
    axessBridge.start(6000);
    launcherService.refreshIndex();
    startTodoReminderLoop();

    const hotkey = store.get('settings').hotkey || 'Alt+Space';
    globalShortcut.register(hotkey, () => {
      toggleSearchWindow();
    });
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    clearInterval(reminderTimer);
    systemMonitor?.stop();
    mediaService?.stop();
    clipboardService?.stop();
    axessBridge?.stop();
  });
}
