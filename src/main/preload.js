const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('axess', {
  // Window & Island state
  setExpanded: (expanded, pin = false, mode = 'axess') => ipcRenderer.invoke('window:setExpanded', { expanded, pin, mode }),
  setClosedView: (view) => ipcRenderer.invoke('window:setClosedView', view),
  moveDockY: (deltaY) => ipcRenderer.invoke('window:moveDockY', deltaY),
  getInitialState: () => ipcRenderer.invoke('app:getInitialState'),
  openSearchWindow: () => ipcRenderer.invoke('searchWindow:open'),
  closeSearchWindow: () => ipcRenderer.invoke('searchWindow:close'),

  // Launcher + Everything
  search: (query) => ipcRenderer.invoke('launcher:search', query),
  executeSearchItem: (item) => ipcRenderer.invoke('launcher:execute', item),

  // Media (Now Playing & Local Folder Player)
  mediaControl: (action) => ipcRenderer.invoke('media:control', action),
  chooseMusicDir: () => ipcRenderer.invoke('music:chooseDir'),
  listMusicTracks: (dir = '') => ipcRenderer.invoke('music:listTracks', dir),

  // Clipboard
  copyClipboardItem: (id) => ipcRenderer.invoke('clipboard:copy', id),
  togglePinClipboard: (id) => ipcRenderer.invoke('clipboard:togglePin', id),
  removeClipboardItem: (id) => ipcRenderer.invoke('clipboard:remove', id),
  clearUnpinnedClipboard: () => ipcRenderer.invoke('clipboard:clearUnpinned'),

  // File Shelf
  getPathForFile: (file) => webUtils.getPathForFile(file),
  addShelfFiles: (paths) => ipcRenderer.invoke('shelf:add', paths),
  removeShelfFile: (id) => ipcRenderer.invoke('shelf:remove', id),
  openShelfFile: (filePath) => ipcRenderer.invoke('shelf:open', filePath),
  revealShelfFile: (filePath) => ipcRenderer.invoke('shelf:reveal', filePath),
  startDragFile: (filePath) => ipcRenderer.send('shelf:dragStart', filePath),

  // To-Do
  saveTodos: (todos) => ipcRenderer.invoke('todos:save', todos),
  notify: (title, body) => ipcRenderer.invoke('app:notify', { title, body }),

  // Pomodoro
  savePomodoro: (pomodoro) => ipcRenderer.invoke('pomodoro:save', pomodoro),

  // Standalone Axess Phone Bridge
  getQrSvg: (text) => ipcRenderer.invoke('phone:qrSvg', text),
  refreshPairQr: () => ipcRenderer.invoke('phone:refreshPair'),
  connectWirelessAdb: (hostPort) => ipcRenderer.invoke('phone:wirelessAdb', hostPort),
  setPhoneOffline: (offline) => ipcRenderer.invoke('phone:setOffline', offline),
  disconnectPhone: () => ipcRenderer.invoke('phone:disconnect'),
  phoneAction: (name, payload = {}) => ipcRenderer.invoke('phone:action', { name, payload }),
  listPhoneCalls: () => ipcRenderer.invoke('phone:listCalls'),
  listPhoneContacts: (query = '') => ipcRenderer.invoke('phone:listContacts', query),
  listPhonePhotos: () => ipcRenderer.invoke('phone:listPhotos'),
  backupPhonePhoto: (remotePath) => ipcRenderer.invoke('phone:backupPhoto', remotePath),
  preparePhonePhoto: (remotePath, thumb = '', name = '') => ipcRenderer.invoke('phone:preparePhoto', { remotePath, thumb, name }),
  startDragPhonePhoto: (remotePath, thumb = '', name = '') => ipcRenderer.send('phone:dragPhoto', { remotePath, thumb, name }),
  choosePhoneDownloadsDir: () => ipcRenderer.invoke('phone:chooseDownloadsDir'),
  listPhoneFiles: (remotePath = '') => ipcRenderer.invoke('phone:listFiles', remotePath),
  downloadPhoneFile: (remotePath) => ipcRenderer.invoke('phone:downloadFile', remotePath),
  uploadPhoneFile: (remoteDir = '') => ipcRenderer.invoke('phone:uploadFile', remoteDir),
  revealLocalFile: (filePath) => ipcRenderer.invoke('shelf:reveal', filePath),
  capturePhoneScreen: () => ipcRenderer.invoke('phone:captureScreen'),
  tapPhoneScreen: (x, y) => ipcRenderer.invoke('phone:tapScreen', { x, y }),
  onMirrorInit: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('mirror:init', fn);
    return () => ipcRenderer.removeListener('mirror:init', fn);
  },
  onPhoneUpdate: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('phone:update', fn);
    return () => ipcRenderer.removeListener('phone:update', fn);
  },
  onMirrorFrame: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('phone:mirrorFrame', fn);
    return () => ipcRenderer.removeListener('phone:mirrorFrame', fn);
  },

  // Settings
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),

  // Subscriptions
  onSystemStats: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('system:update', fn);
    return () => ipcRenderer.removeListener('system:update', fn);
  },
  onMediaUpdate: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('media:update', fn);
    return () => ipcRenderer.removeListener('media:update', fn);
  },
  onClipboardUpdate: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('clipboard:update', fn);
    return () => ipcRenderer.removeListener('clipboard:update', fn);
  },
  onTodoReminder: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('todo:reminder', fn);
    return () => ipcRenderer.removeListener('todo:reminder', fn);
  },
  onOpenSearch: (cb) => {
    const fn = () => cb();
    ipcRenderer.on('island:openSearch', fn);
    return () => ipcRenderer.removeListener('island:openSearch', fn);
  },
  onExpandState: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on('island:expandState', fn);
    return () => ipcRenderer.removeListener('island:expandState', fn);
  },
  onThemeChange: (cb) => {
    const fn = (_, theme) => cb(theme);
    ipcRenderer.on('settings:theme', fn);
    return () => ipcRenderer.removeListener('settings:theme', fn);
  },
});
