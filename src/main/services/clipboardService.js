const { clipboard, nativeImage } = require('electron');
const { execFile } = require('child_process');
const crypto = require('crypto');
const path = require('path');

class ClipboardService {
  constructor(store) {
    this.store = store;
    this._timer = null;
    this._lastSig = '';
    this._listeners = new Set();
    this._suppressNext = false;
  }

  _hash(val) {
    return crypto.createHash('sha1').update(val).digest('hex');
  }

  _readFileDropList() {
    return new Promise((resolve) => {
      const formats = clipboard.availableFormats();
      if (!formats.some((f) => /filename|uri-list|hdrop/i.test(f))) {
        return resolve([]);
      }
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Format FileDropList | ForEach-Object { $_.FullName }'],
        { windowsHide: true, timeout: 1200 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          const files = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          resolve(files);
        }
      );
    });
  }

  async poll() {
    if (this._suppressNext) {
      this._suppressNext = false;
      return;
    }

    let item = null;
    let sig = '';

    // 1. Check files
    const files = await this._readFileDropList();
    if (files.length > 0) {
      sig = 'files:' + this._hash(files.join('|'));
      if (sig !== this._lastSig) {
        item = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          type: 'files',
          files,
          preview: files.map((f) => path.basename(f)).join(', '),
          pinned: false,
          createdAt: Date.now(),
        };
      }
    }

    // 2. Check image
    if (!item && !sig) {
      const img = clipboard.readImage();
      if (!img.isEmpty()) {
        const png = img.toPNG();
        sig = 'img:' + this._hash(png);
        if (sig !== this._lastSig) {
          const size = img.getSize();
          const thumb = img.resize({ width: Math.min(240, size.width) });
          item = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'image',
            imageDataUrl: thumb.toDataURL(),
            fullDataUrl: `data:image/png;base64,${png.toString('base64')}`,
            preview: `Image (${size.width}x${size.height})`,
            pinned: false,
            createdAt: Date.now(),
          };
        }
      }
    }

    // 3. Check text
    if (!item && !sig) {
      const text = clipboard.readText();
      if (text && text.trim().length > 0) {
        sig = 'text:' + this._hash(text);
        if (sig !== this._lastSig) {
          item = {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            type: 'text',
            text,
            preview: text.trim().slice(0, 140),
            pinned: false,
            createdAt: Date.now(),
          };
        }
      }
    }

    if (sig) this._lastSig = sig;
    if (!item) return;

    const list = this.store.get('clipboard') || [];
    // Deduplicate unpinned identical preview/text
    const filtered = list.filter((x) => {
      if (x.pinned) return true;
      if (item.type === 'text' && x.type === 'text') return x.text !== item.text;
      if (item.type === 'files' && x.type === 'files') return JSON.stringify(x.files) !== JSON.stringify(item.files);
      return true;
    });

    const next = [item, ...filtered].slice(0, 60);
    this.store.update('clipboard', next);
    this._emit(next);
  }

  copyItem(id) {
    const list = this.store.get('clipboard') || [];
    const item = list.find((x) => x.id === id);
    if (!item) return false;
    this._suppressNext = true;

    if (item.type === 'text') {
      clipboard.writeText(item.text);
      this._lastSig = 'text:' + this._hash(item.text);
    } else if (item.type === 'image' && item.fullDataUrl) {
      const b64 = item.fullDataUrl.replace(/^data:image\/png;base64,/, '');
      const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
      clipboard.writeImage(img);
      this._lastSig = 'img:' + this._hash(img.toPNG());
    } else if (item.type === 'files' && item.files?.length) {
      const joined = item.files.map((f) => `'${f.replace(/'/g, "''")}'`).join(',');
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `Set-Clipboard -Path ${joined}`],
        { windowsHide: true }
      );
      this._lastSig = 'files:' + this._hash(item.files.join('|'));
    }
    return true;
  }

  togglePin(id) {
    const list = this.store.get('clipboard') || [];
    const next = list.map((x) => (x.id === id ? { ...x, pinned: !x.pinned } : x));
    // Keep pinned at top
    next.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);
    this.store.update('clipboard', next);
    this._emit(next);
    return next;
  }

  remove(id) {
    const list = this.store.get('clipboard') || [];
    const next = list.filter((x) => x.id !== id);
    this.store.update('clipboard', next);
    this._emit(next);
    return next;
  }

  clearUnpinned() {
    const list = this.store.get('clipboard') || [];
    const next = list.filter((x) => x.pinned);
    this.store.update('clipboard', next);
    this._emit(next);
    return next;
  }

  _emit(list) {
    for (const cb of this._listeners) cb(list);
  }

  onUpdate(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  start(intervalMs = 800) {
    if (this._timer) return;
    this._timer = setInterval(() => this.poll(), intervalMs);
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}

module.exports = ClipboardService;
