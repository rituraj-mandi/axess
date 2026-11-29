const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { shell, clipboard } = require('electron');

const SYSTEM_COMMANDS = [
  { id: 'sys-lock', title: 'Lock PC', subtitle: 'System · Lock Windows session', keywords: 'lock screen', action: 'lock' },
  { id: 'sys-sleep', title: 'Sleep PC', subtitle: 'System · Put computer to sleep', keywords: 'sleep suspend', action: 'sleep' },
  { id: 'sys-restart', title: 'Restart PC', subtitle: 'System · Reboot Windows', keywords: 'restart reboot', action: 'restart' },
  { id: 'sys-shutdown', title: 'Shut Down PC', subtitle: 'System · Power off Windows', keywords: 'shutdown power off', action: 'shutdown' },
  { id: 'sys-settings', title: 'Windows Settings', subtitle: 'Settings · Open Windows Settings', keywords: 'settings config', action: 'ms-settings:' },
  { id: 'sys-display', title: 'Display Settings', subtitle: 'Settings · Resolution & Monitors', keywords: 'display monitor resolution', action: 'ms-settings:display' },
  { id: 'sys-bluetooth', title: 'Bluetooth & Devices', subtitle: 'Settings · Manage Bluetooth', keywords: 'bluetooth devices', action: 'ms-settings:bluetooth' },
  { id: 'sys-network', title: 'Network & Internet', subtitle: 'Settings · Wi-Fi & Ethernet', keywords: 'wifi network internet', action: 'ms-settings:network' },
  { id: 'sys-sound', title: 'Sound Settings', subtitle: 'Settings · Audio devices & volume', keywords: 'sound audio volume', action: 'ms-settings:sound' },
  { id: 'sys-taskmgr', title: 'Task Manager', subtitle: 'System · Open Windows Task Manager', keywords: 'task manager processes', action: 'taskmgr' },
  { id: 'sys-recycle', title: 'Empty Recycle Bin', subtitle: 'System · Clear deleted files', keywords: 'recycle bin trash empty', action: 'empty-recycle' },
];

class LauncherService {
  constructor(store) {
    this.store = store;
    this.apps = [];
    this.bookmarks = [];
    this.localFiles = [];
    this.esPath = this._findEverythingCli();
    this._indexing = false;
  }

  _findEverythingCli() {
    const custom = this.store?.get('settings')?.everythingCliPath;
    const candidates = [
      custom,
      'es.exe',
      'C:\\Program Files\\Everything\\es.exe',
      'C:\\Program Files (x86)\\Everything\\es.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Everything', 'es.exe'),
    ].filter(Boolean);

    for (const c of candidates) {
      if (c === 'es.exe') continue;
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  async refreshIndex() {
    if (this._indexing) return;
    this._indexing = true;
    try {
      const menuApps = this._scanStartMenuApps();
      this.apps = menuApps;
      this.bookmarks = this._scanBrowserBookmarks();
      this.localFiles = this._scanUserFiles();
      const startApps = await this._scanWindowsStartApps();
      if (startApps.length) {
        const seen = new Set(menuApps.map((a) => a.title.toLowerCase()));
        const merged = [...menuApps];
        for (const a of startApps) {
          const key = a.title.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(a);
          }
        }
        this.apps = merged;
      }
    } finally {
      this._indexing = false;
    }
  }

  _scanWindowsStartApps() {
    if (process.platform !== 'win32') return Promise.resolve([]);
    const ps = [
      "$items = @()",
      "try { Get-StartApps | ForEach-Object { $items += @{ Name = $_.Name; AppID = $_.AppID; Path = '' } } } catch {}",
      "foreach ($rk in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*')) {",
      "  try { Get-ItemProperty $rk -ErrorAction SilentlyContinue | ForEach-Object { $p = $_.'(default)'; if ($p -and (Test-Path $p)) { $n = [System.IO.Path]::GetFileNameWithoutExtension($_.PSChildName); $items += @{ Name = $n; AppID = ''; Path = $p } } } } catch {}",
      "}",
      "$items | ConvertTo-Json -Compress",
    ].join('; ');
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        { windowsHide: true, timeout: 6000, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          try {
            const raw = JSON.parse(stdout.trim());
            const list = Array.isArray(raw) ? raw : [raw];
            const out = list
              .filter((a) => a && a.Name && (a.AppID || a.Path) && !/uninstall|readme|help/i.test(a.Name))
              .map((a, idx) => ({
                id: `uwp-${idx}-${String(a.Name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                kind: 'app',
                title: String(a.Name).trim(),
                subtitle: a.Path ? `App · ${a.Path}` : 'App · Windows Application',
                appId: a.AppID ? String(a.AppID).trim() : '',
                path: a.Path ? String(a.Path).trim() : '',
              }));
            resolve(out);
          } catch {
            resolve([]);
          }
        }
      );
    });
  }

  _scanStartMenuApps() {
    const dirs = [
      path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.PROGRAMDATA || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs'),
      path.join(os.homedir(), 'Desktop'),
    ];
    const results = [];
    const seen = new Set();

    const walk = (dir, depth) => {
      if (depth > 3 || !fs.existsSync(dir)) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full, depth + 1);
        } else if (/\.(lnk|exe|url|appref-ms)$/i.test(ent.name)) {
          const title = ent.name.replace(/\.(lnk|exe|url|appref-ms)$/i, '');
          const key = title.toLowerCase();
          if (!seen.has(key) && !/uninstall|readme|help/i.test(title)) {
            seen.add(key);
            results.push({
              id: `app-${key}`,
              kind: 'app',
              title,
              subtitle: `App · ${full}`,
              path: full,
            });
          }
        }
      }
    };

    for (const d of dirs) walk(d, 0);
    return results;
  }

  _scanBrowserBookmarks() {
    const localApp = process.env.LOCALAPPDATA || '';
    const bookmarkFiles = [
      { browser: 'Chrome', file: path.join(localApp, 'Google', 'Chrome', 'User Data', 'Default', 'Bookmarks') },
      { browser: 'Edge', file: path.join(localApp, 'Microsoft', 'Edge', 'User Data', 'Default', 'Bookmarks') },
      { browser: 'Brave', file: path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Bookmarks') },
    ];
    const results = [];

    const extract = (node, browser) => {
      if (!node) return;
      if (node.type === 'url' && node.url && node.name) {
        results.push({
          id: `bm-${browser}-${results.length}`,
          kind: 'url',
          title: node.name,
          subtitle: `${browser} Bookmark · ${node.url}`,
          url: node.url,
        });
      }
      if (Array.isArray(node.children)) {
        for (const ch of node.children) extract(ch, browser);
      }
    };

    for (const bf of bookmarkFiles) {
      try {
        if (fs.existsSync(bf.file)) {
          const json = JSON.parse(fs.readFileSync(bf.file, 'utf8'));
          if (json.roots) {
            for (const root of Object.values(json.roots)) extract(root, bf.browser);
          }
        }
      } catch {
        // Ignore locked/malformed bookmark files
      }
    }
    return results.slice(0, 600);
  }

  _getMountedDrives() {
    if (process.platform !== 'win32') return [];
    const drives = [];
    for (let code = 67; code <= 90; code++) { // C: through Z:
      const root = `${String.fromCharCode(code)}:\\`;
      try {
        if (fs.existsSync(root)) drives.push(root);
      } catch {
        // Skip inaccessible drive letters
      }
    }
    return drives;
  }

  _scanUserFiles() {
    const home = os.homedir();
    const userRoots = [
      path.join(home, 'Desktop'),
      path.join(home, 'Documents'),
      path.join(home, 'Downloads'),
      path.join(home, 'Pictures'),
      path.join(home, 'Music'),
      path.join(home, 'Videos'),
    ];
    const extraDrives = this._getMountedDrives().filter((d) => !d.toUpperCase().startsWith('C:'));
    const results = [];
    const seen = new Set();
    const skip = new Set([
      'node_modules',
      '.git',
      'dist',
      'build',
      'target',
      '__pycache__',
      '$RECYCLE.BIN',
      'System Volume Information',
      'Recovery',
      'Windows',
      'ProgramData',
      'Program Files',
      'Program Files (x86)',
    ]);

    const walk = (dir, depth, maxDepth) => {
      if (depth > maxDepth || results.length >= 6000 || !fs.existsSync(dir)) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of entries) {
        if (ent.name.startsWith('.') || ent.name.startsWith('$')) continue;
        const full = path.join(dir, ent.name);
        if (seen.has(full)) continue;
        seen.add(full);
        if (ent.isDirectory()) {
          if (!skip.has(ent.name)) {
            results.push({
              id: `file-${results.length}`,
              kind: 'folder',
              title: ent.name,
              subtitle: `Folder · ${full}`,
              path: full,
            });
            walk(full, depth + 1, maxDepth);
          }
        } else {
          results.push({
            id: `file-${results.length}`,
            kind: 'file',
            title: ent.name,
            subtitle: `File · ${full}`,
            path: full,
          });
        }
        if (results.length >= 6000) break;
      }
    };

    for (const r of userRoots) walk(r, 0, 3);
    for (const d of extraDrives) walk(d, 0, 2);
    return results;
  }

  _evalMath(expr) {
    const clean = expr.trim().replace(/^=/, '').trim();
    if (!clean || !/^[0-9+\-*/().,%\s^a-zA-Z]+$/.test(clean)) return null;
    if (!/[0-9]/.test(clean) || !/[+\-*/^%()]/.test(clean)) return null;
    try {
      const safeExpr = clean
        .replace(/\^/g, '**')
        .replace(/\bpi\b/gi, 'Math.PI')
        .replace(/\be\b/gi, 'Math.E')
        .replace(/\b(sqrt|sin|cos|tan|abs|round|floor|ceil|log|pow|min|max)\b/gi, (_, fn) => `Math.${fn.toLowerCase()}`);
      // Reject any remaining identifiers
      const stripped = safeExpr.replace(/Math\.[a-zA-Z]+/g, '');
      if (/[a-zA-Z_$]/.test(stripped)) return null;
      const val = Function(`"use strict"; return (${safeExpr});`)();
      if (typeof val === 'number' && Number.isFinite(val)) {
        return Number.isInteger(val) ? String(val) : String(+val.toFixed(8));
      }
    } catch {
      return null;
    }
    return null;
  }

  _searchEverything(query) {
    return new Promise((resolve) => {
      if (!this.esPath) return resolve(null);
      execFile(
        this.esPath,
        ['-n', '18', query],
        { windowsHide: true, timeout: 1200 },
        (err, stdout) => {
          if (err || !stdout) return resolve(null);
          const lines = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
          resolve(
            lines.map((full, i) => ({
              id: `es-${i}`,
              kind: fs.existsSync(full) && fs.statSync(full).isDirectory() ? 'folder' : 'file',
              title: path.basename(full),
              subtitle: `Everything · ${full}`,
              path: full,
            }))
          );
        }
      );
    });
  }

  _listProcesses(filterText) {
    return new Promise((resolve) => {
      execFile(
        'tasklist',
        ['/FO', 'CSV', '/NH'],
        { windowsHide: true, timeout: 1500 },
        (err, stdout) => {
          if (err || !stdout) return resolve([]);
          const q = filterText.toLowerCase();
          const out = [];
          for (const line of stdout.split(/\r?\n/)) {
            const cols = line.match(/"([^"]*)"/g);
            if (!cols || cols.length < 5) continue;
            const name = cols[0].replace(/"/g, '');
            const pid = cols[1].replace(/"/g, '');
            const mem = cols[4].replace(/"/g, '');
            if (!q || name.toLowerCase().includes(q)) {
              out.push({
                id: `proc-${pid}`,
                kind: 'process',
                title: `Kill ${name}`,
                subtitle: `PID ${pid} · Memory ${mem} · Click to terminate`,
                pid: Number(pid),
                processName: name,
              });
            }
            if (out.length >= 12) break;
          }
          resolve(out);
        }
      );
    });
  }

  async search(rawQuery) {
    const q = (rawQuery || '').trim();
    if (!q) {
      return this.apps.slice(0, 8);
    }

    // 1. Shell command (> cmd)
    if (q.startsWith('>')) {
      const cmd = q.slice(1).trim();
      return [
        {
          id: 'shell-run',
          kind: 'shell',
          title: cmd ? `Run: ${cmd}` : 'Type a PowerShell/CMD command...',
          subtitle: 'Shell · Execute in PowerShell & copy output',
          command: cmd,
        },
      ];
    }

    // 2. Process killer (kill <name>)
    if (/^kill(\s+.*)?$/i.test(q)) {
      const filter = q.replace(/^kill\s*/i, '');
      return await this._listProcesses(filter);
    }

    // 3. Web search (? query, g query, yt query, gh query, or direct URL)
    if (/^https?:\/\//i.test(q) || /^[a-z0-9-]+\.[a-z]{2,}(\/.*)?$/i.test(q)) {
      const url = /^https?:\/\//i.test(q) ? q : `https://${q}`;
      return [
        {
          id: 'url-direct',
          kind: 'url',
          title: `Open ${url}`,
          subtitle: 'Browser · Open URL in default browser',
          url,
        },
      ];
    }
    const baseSearchUrl = this.store?.get('settings')?.webSearchUrl || 'https://www.bing.com/search?q=';
    if (/^(\?|g|b|yt|gh)\s+(.+)$/i.test(q)) {
      const [, prefix, term] = q.match(/^(\?|g|b|yt|gh)\s+(.+)$/i);
      const p = prefix.toLowerCase();
      const urls = {
        '?': `${baseSearchUrl}${encodeURIComponent(term)}`,
        g: `${baseSearchUrl}${encodeURIComponent(term)}`,
        b: `https://www.bing.com/search?q=${encodeURIComponent(term)}`,
        yt: `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`,
        gh: `https://github.com/search?q=${encodeURIComponent(term)}`,
      };
      return [
        {
          id: 'web-search',
          kind: 'url',
          title: `Search "${term}"`,
          subtitle: `Web Search · ${urls[p]}`,
          url: urls[p],
        },
      ];
    }

    const results = [];

    // 4. Calculator
    const calc = this._evalMath(q);
    if (calc !== null) {
      results.push({
        id: 'calc-result',
        kind: 'calc',
        title: `= ${calc}`,
        subtitle: `Calculator · Click to copy "${calc}"`,
        value: calc,
      });
    }

    const ql = q.toLowerCase();

    // Explicit app search (`app`, `apps`, or `app <name>`)
    if (/^apps?(?:\s+(.*))?$/i.test(q)) {
      const appQuery = (q.match(/^apps?(?:\s+(.*))?$/i)[1] || '').trim().toLowerCase();
      return this.apps
        .filter((a) => !appQuery || a.title.toLowerCase().includes(appQuery))
        .sort((a, b) => Number(b.title.toLowerCase().startsWith(appQuery)) - Number(a.title.toLowerCase().startsWith(appQuery)))
        .slice(0, 14);
    }

    // 5. Apps
    const appMatches = this.apps
      .filter((a) => a.title.toLowerCase().includes(ql))
      .sort((a, b) => Number(b.title.toLowerCase().startsWith(ql)) - Number(a.title.toLowerCase().startsWith(ql)))
      .slice(0, 8);
    results.push(...appMatches);

    // 6. System commands
    const sysMatches = SYSTEM_COMMANDS.filter(
      (s) => s.title.toLowerCase().includes(ql) || s.keywords.includes(ql)
    )
      .slice(0, 4)
      .map((s) => ({ ...s, kind: 'system' }));
    results.push(...sysMatches);

    // 7. Everything CLI or local file index
    const esResults = await this._searchEverything(q);
    if (esResults && esResults.length > 0) {
      results.push(...esResults.slice(0, 10));
    } else {
      const fileMatches = this.localFiles
        .filter((f) => f.title.toLowerCase().includes(ql))
        .slice(0, 8);
      results.push(...fileMatches);
    }

    // 8. Browser bookmarks
    const bmMatches = this.bookmarks
      .filter((b) => b.title.toLowerCase().includes(ql) || b.url.toLowerCase().includes(ql))
      .slice(0, 4);
    results.push(...bmMatches);

    // 9. Fallback web search option
    results.push({
      id: 'fallback-web',
      kind: 'url',
      title: `Search Web for "${q}"`,
      subtitle: 'Web Search · Open in default browser',
      url: `${baseSearchUrl}${encodeURIComponent(q)}`,
    });

    return results.slice(0, 18);
  }

  execute(item) {
    if (!item) return { ok: false };
    switch (item.kind) {
      case 'calc':
        clipboard.writeText(item.value);
        return { ok: true, message: `Copied ${item.value}` };
      case 'url':
        shell.openExternal(item.url);
        return { ok: true };
      case 'app':
        if (item.appId) {
          spawn('explorer.exe', [`shell:AppsFolder\\${item.appId}`], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
        } else if (item.path) {
          shell.openPath(item.path);
        }
        return { ok: true };
      case 'file':
      case 'folder':
        shell.openPath(item.path);
        return { ok: true };
      case 'process':
        execFile('taskkill', ['/PID', String(item.pid), '/F'], { windowsHide: true });
        return { ok: true, message: `Terminated ${item.processName}` };
      case 'shell':
        if (item.command) {
          spawn('powershell.exe', ['-NoExit', '-Command', item.command], { detached: true, stdio: 'ignore' }).unref();
        }
        return { ok: true };
      case 'system':
        return this._runSystemAction(item.action);
      default:
        return { ok: false };
    }
  }

  _runSystemAction(action) {
    if (action.startsWith('ms-settings:')) {
      shell.openExternal(action);
      return { ok: true };
    }
    const cmds = {
      lock: ['rundll32.exe', ['user32.dll,LockWorkStation']],
      sleep: ['rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']],
      restart: ['shutdown', ['/r', '/t', '0']],
      shutdown: ['shutdown', ['/s', '/t', '0']],
      taskmgr: ['taskmgr.exe', []],
      'empty-recycle': ['powershell.exe', ['-NoProfile', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue']],
    };
    const entry = cmds[action];
    if (entry) {
      spawn(entry[0], entry[1], { windowsHide: true, detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    }
    return { ok: false };
  }
}

module.exports = LauncherService;
