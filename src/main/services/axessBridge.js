const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, spawn } = require('child_process');
const { clipboard } = require('electron');

function resolveAdbBin() {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'adb.exe'),
    path.join(__dirname, '..', '..', '..', 'bin', 'adb.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return 'adb';
}

function resolveCoreBin() {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'axess-core.exe'),
    path.join(__dirname, '..', '..', '..', 'bin', 'axess-core.exe'),
    path.join(process.resourcesPath || '', 'bin', 'nectarlink-cli.exe'),
    path.join(__dirname, '..', '..', '..', 'bin', 'nectarlink-cli.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function resolveScrcpyBin() {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'scrcpy.exe'),
    path.join(__dirname, '..', '..', '..', 'bin', 'scrcpy.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return 'scrcpy';
}

class AxessBridge {
  constructor(dataDir = path.join(os.tmpdir(), 'axess-bridge'), customDownloadsDir = '') {
    this.dataDir = path.join(dataDir, 'axess-data');
    const legacyDir = path.join(dataDir, 'nectarlink-data');
    try {
      if (!fs.existsSync(this.dataDir) && fs.existsSync(legacyDir)) {
        fs.cpSync(legacyDir, this.dataDir, { recursive: true });
      }
    } catch {}
    const cleanedDl = String(customDownloadsDir || '').trim();
    this.downloadsDir = cleanedDl || path.join(os.homedir(), 'Downloads', 'axess-received');
    this.cliBin = resolveCoreBin();
    this.notifications = [];
    this.calls = [];
    this.contacts = [];
    this.timeline = [];
    this.adbDevices = [];
    this.pairedDevices = [];
    this.battery = null;
    this.charging = false;
    this.speakerOn = false;
    this.pairUri = '';
    this.pairingStatus = 'Starting Axess engine...';
    this.offline = false;
    this._pairProc = null;
    this._runProc = null;
    this._pendingWatch = new Map();
    this._watchSeq = 1;
    this._frameListeners = new Set();
    this._notifListeners = new Set();
    this._fileListeners = new Set();
    this._timer = null;
    this._listeners = new Set();
  }

  _cliArgs(extra) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.downloadsDir, { recursive: true });
    return ['--data-dir', this.dataDir, '--downloads-dir', this.downloadsDir, '--name', os.hostname(), ...extra];
  }

  _execCli(extra, timeout = 15000, pauseRun = false) {
    return new Promise((resolve) => {
      if (!this.cliBin) return resolve({ ok: false, stdout: '', stderr: 'axess-core.exe not found' });
      const wasRunning = pauseRun && !!this._runProc;
      if (wasRunning) {
        try { this._runProc.kill(); } catch {}
        this._runProc = null;
      }
      execFile(this.cliBin, this._cliArgs(extra), { windowsHide: true, timeout }, (err, stdout, stderr) => {
        const rawErr = (stderr || '').trim();
        const errLines = rawErr
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l && !/^\d{4}-\d{2}-\d{2}T.*WARN\b/.test(l));
        const cleanError = errLines.join(' ') || (err?.killed ? 'Timed out waiting for phone' : err?.message || 'Command failed');
        if (wasRunning && this.pairedDevices.length > 0 && !this.offline) {
          this._ensureRunDaemon();
        }
        resolve({ ok: !err, stdout: stdout || '', stderr: rawErr, error: cleanError });
      });
    });
  }

  _execAdb(args, timeout = 3000) {
    return new Promise((resolve) => {
      execFile(resolveAdbBin(), args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
        resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '', error: err?.message });
      });
    });
  }

  _pushTimeline(title, detail) {
    this.timeline.unshift({ id: `${Date.now()}`, title, detail, ts: Date.now() });
    this.timeline = this.timeline.slice(0, 60);
  }

  _emit() {
    const state = this.getState();
    for (const cb of this._listeners) cb(state);
  }

  async refreshDevices() {
    if (!this.cliBin) return;
    const res = await this._execCli(['devices', '--wait', '2'], 6000);
    const devs = [];
    if (res.stdout) {
      for (const line of res.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(.+?)\s+(?:Phone|Desktop|Laptop|Tablet|Unknown)\s+(online|connecting|offline).*?\s+([a-z0-9]{32,})(?:\s+\[wake\])?$/i);
        if (m) {
          devs.push({ id: m[3], name: m[1].trim(), online: m[2].toLowerCase() === 'online' });
        }
      }
    }
    this.pairedDevices = devs;
    if (devs.length > 0) {
      if (!this.offline) this._ensureRunDaemon();
    } else if (!this._pairProc) {
      this.startPairSession();
    }
    this._emit();
  }

  startPairSession() {
    if (!this.cliBin) {
      this.pairingStatus = 'axess-core.exe missing';
      this._emit();
      return;
    }
    if (this._pairProc) {
      this._pairProc.kill();
      this._pairProc = null;
    }
    this.pairUri = '';
    this.pairingStatus = 'Generating pairing QR...';
    this._emit();

    const proc = spawn(this.cliBin, this._cliArgs(['pair']), {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this._pairProc = proc;

    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const uriMatch = buf.match(/nectarlink:\/\/pair\?[^\s"']+/);
      if (uriMatch && uriMatch[0] !== this.pairUri) {
        this.pairUri = uriMatch[0];
        this.pairingStatus = 'Scan with the Axess Companion app on your phone';
        this._emit();
      }
      const pairedMatch = buf.match(/Paired with ([^\r\n.]+)/);
      if (pairedMatch) {
        const devName = pairedMatch[1].trim();
        this.pairingStatus = `Paired with ${devName}`;
        this.pairedDevices = [{ id: 'paired', name: devName, online: true }];
        this._pushTimeline('Paired phone', devName);
        this._pairProc = null;
        this._emit();
        this.refreshDevices();
      }
    });

    proc.on('exit', () => {
      if (this._pairProc === proc) {
        this._pairProc = null;
      }
    });
  }

  _ensureRunDaemon() {
    if (!this.cliBin || this._runProc || this.offline) return;
    const proc = spawn(this.cliBin, this._cliArgs(['run']), {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this._runProc = proc;

    let buf = '';
    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        if (t.startsWith('__NL_MCONFIG__')) {
          try {
            const cfg = JSON.parse(t.slice('__NL_MCONFIG__'.length));
            for (const cb of this._frameListeners) cb({ type: 'config', ...cfg });
          } catch {}
          continue;
        }
        if (t.startsWith('__NL_MFRAME__')) {
          try {
            const fr = JSON.parse(t.slice('__NL_MFRAME__'.length));
            for (const cb of this._frameListeners) cb({ type: 'frame', ...fr });
          } catch {}
          continue;
        }
        if (t.startsWith('__AX_NOTIF__')) {
          try {
            const notif = JSON.parse(t.slice('__AX_NOTIF__'.length));
            this.notifications.unshift({ id: `${Date.now()}`, ...notif, ts: Date.now() });
            this.notifications = this.notifications.slice(0, 40);
            for (const cb of this._notifListeners) cb(notif);
            this._emit();
          } catch {}
          continue;
        }
        if (t.startsWith('__AX_FILE__')) {
          try {
            const fileInfo = JSON.parse(t.slice('__AX_FILE__'.length));
            this._pushTimeline('File received', fileInfo.name || fileInfo.path);
            for (const cb of this._fileListeners) cb(fileInfo);
            this._emit();
          } catch {}
          continue;
        }
        if (t.startsWith('__NL_RES__')) {
          try {
            const resp = JSON.parse(t.slice('__NL_RES__'.length));
            const cb = this._pendingWatch.get(resp.req);
            if (cb) {
              this._pendingWatch.delete(resp.req);
              cb(resp);
            }
          } catch {}
          continue;
        }
        const batMatch = t.match(/^.+?:\s+battery\s+(\d+)%(?:\s+\((charging)\))?/i);
        if (batMatch) {
          this.battery = Number(batMatch[1]);
          this.charging = !!batMatch[2];
          if (this.pairedDevices[0]) this.pairedDevices[0].online = true;
          this._emit();
          continue;
        }
        if (/:\s+online\s+\(/i.test(t) && this.pairedDevices[0]) {
          this.pairedDevices[0].online = true;
          this._emit();
        } else if (/:\s+offline\b/i.test(t) && this.pairedDevices[0]) {
          this.pairedDevices[0].online = false;
          this._emit();
        }
        this._pushTimeline('Axess Phone', t);
        this._emit();
      }
    });

    proc.on('exit', () => {
      if (this._runProc === proc) this._runProc = null;
      this.speakerOn = false;
      for (const [, cb] of this._pendingWatch) cb({ ok: false, error: 'Daemon stopped' });
      this._pendingWatch.clear();
    });
  }

  _sendWatchCmd(cmdObj, timeout = 8000) {
    return new Promise((resolve) => {
      if (!this._runProc || !this._runProc.stdin?.writable) {
        return resolve(null);
      }
      const req = String(this._watchSeq++);
      const timer = setTimeout(() => {
        this._pendingWatch.delete(req);
        resolve({ ok: false, error: 'Timed out waiting for phone' });
      }, timeout);
      this._pendingWatch.set(req, (resp) => {
        clearTimeout(timer);
        resolve(resp);
      });
      this._runProc.stdin.write(`${JSON.stringify({ req, ...cmdObj })}\n`);
    });
  }

  onMirrorFrame(cb) {
    this._frameListeners.add(cb);
    return () => this._frameListeners.delete(cb);
  }

  onPhoneNotification(cb) {
    this._notifListeners.add(cb);
    return () => this._notifListeners.delete(cb);
  }

  onFileReceived(cb) {
    this._fileListeners.add(cb);
    return () => this._fileListeners.delete(cb);
  }

  async poll() {
    if (this.offline) {
      this._emit();
      return;
    }
    const adbRes = await this._execAdb(['devices', '-l'], 1500);
    const list = [];
    if (adbRes.ok && adbRes.stdout) {
      for (const l of adbRes.stdout.split(/\r?\n/).slice(1)) {
        const m = l.trim().match(/^(\S+)\s+device\b(.*)$/);
        if (m) {
          const model = m[2].match(/model:(\S+)/);
          list.push({ serial: m[1], model: model ? model[1].replace(/_/g, ' ') : m[1] });
        }
      }
    }
    this.adbDevices = list;
    if (list.length > 0) {
      const bat = await this._execAdb(['shell', 'dumpsys', 'battery'], 1500);
      if (bat.ok) {
        const lvl = bat.stdout.match(/level:\s*(\d+)/i);
        if (lvl) this.battery = Number(lvl[1]);
        this.charging = /AC powered:\s*true|USB powered:\s*true|Wireless powered:\s*true/i.test(bat.stdout);
      }
    }
    this._emit();
  }

  getState() {
    const connected = this.pairedDevices.length > 0 || this.adbDevices.length > 0;
    const hasOnlinePaired = this.pairedDevices.some((d) => d.online);
    const mobileActive = !this.offline && (hasOnlinePaired || this.adbDevices.length > 0);
    return {
      cliReady: !!this.cliBin,
      downloadsDir: this.downloadsDir,
      connected,
      offline: this.offline,
      mobileActive,
      speakerOn: this.speakerOn,
      pairUri: this.pairUri,
      pairingStatus: this.pairingStatus,
      pairedDevices: this.pairedDevices,
      adbDevices: this.adbDevices,
      battery: this.battery,
      charging: this.charging,
      notifications: this.notifications,
      calls: this.calls,
      contacts: this.contacts,
      timeline: this.timeline,
    };
  }

  setDownloadsDir(dir) {
    const cleaned = String(dir || '').trim();
    this.downloadsDir = cleaned || path.join(os.homedir(), 'Downloads', 'axess-received');
    fs.mkdirSync(this.downloadsDir, { recursive: true });
    if (this._runProc) {
      try { this._runProc.kill(); } catch {}
      this._runProc = null;
      if (this.pairedDevices.length > 0 && !this.offline) {
        this._ensureRunDaemon();
      }
    }
    this._emit();
    return this.downloadsDir;
  }

  setOffline(offline) {
    this.offline = !!offline;
    if (this.offline) {
      this.speakerOn = false;
      if (this._runProc) {
        try { this._runProc.kill(); } catch {}
        this._runProc = null;
      }
      this._pushTimeline('Axess Phone', 'Offline');
      this._emit();
    } else {
      this._pushTimeline('Axess Phone', 'Reconnecting');
      if (this.pairedDevices.length > 0) this._ensureRunDaemon();
      this.refreshDevices();
      this.poll();
      this._emit();
    }
    return this.getState();
  }

  async connectWirelessAdb(hostPort) {
    if (!hostPort || !hostPort.trim()) return { ok: false, error: 'Enter IP:port (e.g. 192.168.1.50:5555)' };
    const res = await this._execAdb(['connect', hostPort.trim()], 4000);
    await this.poll();
    return { ok: res.ok && /connected/i.test(res.stdout), message: (res.stdout || res.stderr || res.error || '').trim(), state: this.getState() };
  }

  async disconnect() {
    this.offline = false;
    this.speakerOn = false;
    if (this._runProc) {
      this._runProc.kill();
      this._runProc = null;
    }
    for (const d of this.pairedDevices) {
      await this._execCli(['unpair', d.id], 4000);
    }
    this.pairedDevices = [];
    this.startPairSession();
    return this.getState();
  }

  async action(name, payload = {}) {
    if (this.offline && name !== 'doctor') {
      return { ok: false, error: 'You are offline. Click Reconnect to go online.' };
    }
    const devId = this.pairedDevices[0]?.id;
    if (name === 'speaker') {
      const enabled = !!payload.enabled;
      if (!devId || devId === 'paired') {
        return { ok: false, error: 'Pair your phone over Wi-Fi first to stream PC audio.' };
      }
      if (!this._runProc) {
        this._ensureRunDaemon();
        await new Promise((r) => setTimeout(r, 250));
      }
      const res = await this._sendWatchCmd({ cmd: enabled ? 'speakerStart' : 'speakerStop', device: devId }, 6000);
      if (res && res.ok) {
        this.speakerOn = enabled;
        this._pushTimeline('Phone as speaker', enabled ? 'ON' : 'OFF');
        this._emit();
        return { ok: true, state: this.getState() };
      }
      return { ok: false, error: res?.error || 'Could not toggle Phone as speaker.' };
    }
    if (name === 'findPhone') {
      if (devId && devId !== 'paired') {
        const fast = await this._sendWatchCmd({ cmd: 'ring', device: devId });
        if (!fast) await this._execCli(['ring', devId], 12000, true);
      } else if (this.adbDevices.length) await this._execAdb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
      this._pushTimeline('Find phone', 'Ringing');
      this._emit();
      return { ok: true };
    }
    if (name === 'sendClipboard') {
      const txt = clipboard.readText();
      if (devId && devId !== 'paired' && txt) {
        const fast = await this._sendWatchCmd({ cmd: 'clip', device: devId, text: txt });
        if (!fast) await this._execCli(['clip', devId, txt], 12000, true);
      } else if (txt && this.adbDevices.length) {
        await this._execAdb(['shell', 'input', 'text', txt.replace(/ /g, '%s')]);
      }
      this._pushTimeline('Sent clipboard', txt ? txt.slice(0, 40) : 'Empty');
      this._emit();
      return { ok: true };
    }
    if (name === 'mirror') {
      if (this.adbDevices.length > 0) {
        const scrcpy = resolveScrcpyBin();
        const binDir = scrcpy !== 'scrcpy' ? path.dirname(scrcpy) : undefined;
        const scrcpyRes = await new Promise((resolve) => {
          let settled = false;
          const proc = spawn(scrcpy, ['--window-title', 'Axess · Phone Mirror'], {
            cwd: binDir,
            detached: true,
            stdio: 'ignore',
            env: {
              ...process.env,
              ADB: resolveAdbBin(),
              ...(binDir ? { SCRCPY_SERVER_PATH: path.join(binDir, 'scrcpy-server') } : {}),
            },
          });
          const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            proc.unref();
            resolve({ ok: true, scrcpyLaunched: true });
          }, 600);
          proc.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ ok: false });
          });
          proc.on('exit', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ ok: code === 0, exited: true });
          });
        });
        if (scrcpyRes.scrcpyLaunched) {
          this._pushTimeline('Screen mirror', 'Launched scrcpy');
          this._emit();
          return { ok: true, scrcpyLaunched: true };
        }
      }
      if (devId || this.adbDevices.length > 0) {
        return { ok: true, openMirrorWindow: true, mode: devId ? 'wifi' : 'adb' };
      }
      return { ok: false, error: 'No phone connected.' };
    }
    if (name === 'mirrorStart') {
      if (devId) {
        if (!this._runProc) {
          this._ensureRunDaemon();
          await new Promise((r) => setTimeout(r, 250));
        }
        const res = await this._sendWatchCmd({ cmd: 'mirrorStart', device: devId }, 15000);
        if (res && res.ok) {
          this._pushTimeline('Screen mirror', 'Streaming over Wi-Fi');
          this._emit();
          return { ok: true, mode: 'wifi' };
        }
        if (this.adbDevices.length > 0) {
          return { ok: true, mode: 'adb', warning: res?.error };
        }
        return { ok: false, error: res?.error || 'Accept screen share on your phone or connect ADB.' };
      }
      if (this.adbDevices.length > 0) {
        return { ok: true, mode: 'adb' };
      }
      return { ok: false, error: 'No phone connected.' };
    }
    if (name === 'mirrorStop' && devId) {
      await this._sendWatchCmd({ cmd: 'mirrorStop', device: devId }, 4000);
      return { ok: true };
    }
    if (name === 'mirrorTap' && devId) {
      await this._sendWatchCmd({ cmd: 'tap', device: devId, x: payload.x, y: payload.y }, 2000);
      return { ok: true };
    }
    if (name === 'dnd' || name === 'torch') {
      const on = !!payload.enabled;
      const toggleKey = name === 'torch' ? 'flashlight' : name;
      let target = this.pairedDevices[0]?.id;
      if (!target || target === 'paired') {
        await this.refreshDevices();
        target = this.pairedDevices[0]?.id || this.pairedDevices[0]?.name;
      }
      if (target && target !== 'paired') {
        let res = await this._sendWatchCmd({ cmd: 'toggle', device: target, id: toggleKey, value: on ? 'on' : 'off' });
        if (!res) res = await this._execCli(['toggles', target, 'set', toggleKey, on ? 'on' : 'off'], 15000, true);
        this._pushTimeline(`Toggle ${name}`, res.ok ? (on ? 'ON' : 'OFF') : res.error);
        this._emit();
        return { ok: res.ok, error: res.ok ? null : res.error };
      } else if (this.adbDevices.length && name === 'dnd') {
        await this._execAdb(['shell', 'cmd', 'notification', 'set_dnd', on ? 'on' : 'off']);
      }
      this._pushTimeline(`Toggle ${name}`, on ? 'ON' : 'OFF');
      this._emit();
      return { ok: true };
    }
    if (name === 'doctor') {
      const scrcpy = resolveScrcpyBin();
      return {
        ok: true,
        checks: [
          { name: 'axess-core.exe (iroh QUIC)', ok: !!this.cliBin },
          { name: 'adb.exe (bundled)', ok: resolveAdbBin() !== 'adb' },
          { name: 'scrcpy.exe', ok: scrcpy !== 'scrcpy' },
          { name: 'Paired Devices', ok: this.pairedDevices.length > 0 },
        ],
      };
    }
    if (name === 'openUrl' && payload.url && devId) {
      await this._execCli(['open', devId, String(payload.url)], 12000, true);
      this._pushTimeline('Opened link on phone', payload.url);
      this._emit();
      return { ok: true };
    }
    if (name === 'dial' && payload.number) {
      const num = String(payload.number).trim();
      if (!num) return { ok: false, error: 'Enter a phone number.' };
      let dialed = false;
      let errMsg = null;
      if (devId && devId !== 'paired') {
        const fast = await this._sendWatchCmd({ cmd: 'dial', device: devId, number: num }, 8000);
        if (fast) {
          dialed = !!fast.ok;
          if (!fast.ok) errMsg = fast.error;
        } else if (this.cliBin) {
          const res = await this._execCli(['call', devId, num], 15000, true);
          dialed = res.ok;
          if (!res.ok) errMsg = res.error;
        }
      }
      if (!dialed && this.adbDevices.length) {
        const adbRes = await this._execAdb(['shell', 'am', 'start', '-a', 'android.intent.action.CALL', '-d', `tel:${num}`]);
        dialed = adbRes.ok;
        if (!adbRes.ok) errMsg = adbRes.error || adbRes.stderr;
      }
      if (!dialed) {
        return { ok: false, error: errMsg || 'Could not place call on phone. Allow Calls permission or connect ADB.' };
      }
      this.calls.unshift({ id: `${Date.now()}`, name: '', number: num, direction: 'outgoing', duration: '', ts: Date.now() });
      this._pushTimeline('Dialed', num);
      this._emit();
      return { ok: true, state: this.getState() };
    }
    return { ok: false };
  }

  _parseCallHistoryOutput(stdout) {
    const out = [];
    for (const raw of (stdout || '').split(/\r?\n/)) {
      let line = raw.trim();
      if (!line || /^SIMs?:/i.test(line)) continue;
      line = line.replace(/\s+\(photo\)$/, '');
      const m = line.match(/^(?:[↙↗✕⊘•]\s+)?(incoming|outgoing|missed|rejected)\s+(.+)$/i);
      if (!m) continue;
      const direction = m[1].toLowerCase();
      let rest = m[2].trim();
      let duration = '';
      const durMatch = rest.match(/\s+·\s+(\d+:\d+(?::\d+)?)$/);
      if (durMatch) {
        duration = durMatch[1];
        rest = rest.slice(0, durMatch.index).trim();
      }
      let name = '';
      let number = rest;
      const whoMatch = rest.match(/^(.+?)\s+\(([^()]+)\)$/);
      if (whoMatch) {
        name = whoMatch[1].trim();
        number = whoMatch[2].trim();
      }
      out.push({ id: `${out.length}-${number}`, name, number, direction, duration });
    }
    return out;
  }

  _parseAdbContentRows(stdout) {
    const rows = [];
    for (const line of (stdout || '').split(/\r?\n/)) {
      if (!/^Row:\s*\d+/i.test(line.trim())) continue;
      const obj = {};
      for (const part of line.replace(/^Row:\s*\d+\s*/, '').split(/,\s+(?=[a-zA-Z0-9_]+=)/)) {
        const eq = part.indexOf('=');
        if (eq > 0) obj[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
      }
      rows.push(obj);
    }
    return rows;
  }

  async listCallHistory(limit = 40) {
    if (this.offline) return { ok: false, calls: this.calls, error: 'You are offline. Click Reconnect to go online.' };
    if (this.pairedDevices[0]?.id === 'paired') await this.refreshDevices();
    const devId = this.pairedDevices[0]?.id;
    let lastErr = '';
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'callLog', device: devId, limit }, 10000);
      if (fast && fast.ok && Array.isArray(fast.calls)) {
        this.calls = fast.calls;
        this._emit();
        return { ok: true, calls: fast.calls };
      }
      if (fast && fast.error && fast.error !== 'unknown cmd') {
        lastErr = fast.error;
      } else if (!fast && this.cliBin) {
        const cliRes = await this._execCli(['call', devId, '--limit', String(limit)], 15000, true);
        if (cliRes.ok) {
          const parsed = this._parseCallHistoryOutput(cliRes.stdout);
          this.calls = parsed;
          this._emit();
          return { ok: true, calls: parsed };
        }
        lastErr = cliRes.error;
      }
    }
    if (this.adbDevices.length) {
      const adbRes = await this._execAdb(
        ['shell', 'content', 'query', '--uri', 'content://call_log/calls', '--projection', 'number:name:type:duration:date', '--sort', 'date DESC'],
        5000
      );
      if (adbRes.ok) {
        const dirMap = { '1': 'incoming', '2': 'outgoing', '3': 'missed', '5': 'rejected' };
        const parsed = this._parseAdbContentRows(adbRes.stdout).slice(0, limit).map((r, i) => {
          const sec = Number(r.duration || 0);
          const mins = Math.floor(sec / 60);
          const rem = sec % 60;
          return {
            id: `${i}-${r.number || ''}`,
            name: r.name && r.name !== 'NULL' ? r.name : '',
            number: r.number || '',
            direction: dirMap[r.type] || 'call',
            duration: sec > 0 ? `${mins}:${String(rem).padStart(2, '0')}` : '',
          };
        }).filter((c) => c.number);
        this.calls = parsed;
        this._emit();
        return { ok: true, calls: parsed };
      }
      lastErr = adbRes.stderr || adbRes.error || lastErr;
    }
    return {
      ok: false,
      calls: this.calls,
      error: lastErr || 'Allow Calls permission in the phone companion app or connect ADB.',
    };
  }

  _parseContactsOutput(stdout) {
    const out = [];
    for (const raw of (stdout || '').split(/\r?\n/)) {
      let line = raw.trimEnd();
      if (!line.trim()) continue;
      const starred = line.startsWith('★ ');
      line = line.replace(/^★\s+/, '').trim().replace(/\s+\(photo\)$/, '');
      const sep = line.indexOf(' · ');
      if (sep < 0) continue;
      const name = line.slice(0, sep).trim();
      const numsRaw = line.slice(sep + 3).trim();
      const numbers = numsRaw.split(',').map((s) => s.trim()).filter(Boolean);
      const primary = (numbers[0] || '').replace(/\s*\([^)]*\)$/, '').trim();
      if (!primary && !name) continue;
      out.push({ id: `${out.length}-${primary}`, name: name || primary, number: primary, numbersLabel: numsRaw, starred });
    }
    return out;
  }

  async listContacts(query = '', limit = 150) {
    if (this.offline) return { ok: false, contacts: this.contacts, error: 'You are offline. Click Reconnect to go online.' };
    if (this.pairedDevices[0]?.id === 'paired') await this.refreshDevices();
    const devId = this.pairedDevices[0]?.id;
    let lastErr = '';
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'contacts', device: devId, query: query || '', limit }, 10000);
      if (fast && fast.ok && Array.isArray(fast.contacts)) {
        if (!query) this.contacts = fast.contacts;
        return { ok: true, contacts: fast.contacts };
      }
      if (fast && fast.error && fast.error !== 'unknown cmd') {
        lastErr = fast.error;
      } else if (!fast && this.cliBin) {
        const args = ['contacts', devId, '--limit', String(limit)];
        if (query && query.trim()) args.push(query.trim());
        const cliRes = await this._execCli(args, 15000, true);
        if (cliRes.ok) {
          const parsed = this._parseContactsOutput(cliRes.stdout);
          if (!query) this.contacts = parsed;
          return { ok: true, contacts: parsed };
        }
        lastErr = cliRes.error;
      }
    }
    if (this.adbDevices.length) {
      const adbRes = await this._execAdb(
        ['shell', 'content', 'query', '--uri', 'content://contacts/phones/', '--projection', 'display_name:number:starred', '--sort', 'display_name ASC'],
        5000
      );
      if (adbRes.ok) {
        const parsed = this._parseAdbContentRows(adbRes.stdout).slice(0, limit).map((r, i) => ({
          id: `${i}-${r.number || ''}`,
          name: r.display_name && r.display_name !== 'NULL' ? r.display_name : (r.number || ''),
          number: (r.number || '').trim(),
          numbersLabel: (r.number || '').trim(),
          starred: r.starred === '1',
        })).filter((c) => c.number);
        if (!query) this.contacts = parsed;
        return { ok: true, contacts: parsed };
      }
      lastErr = adbRes.stderr || adbRes.error || lastErr;
    }
    return {
      ok: false,
      contacts: this.contacts,
      error: lastErr || 'Allow Contacts permission in the phone companion app or connect ADB.',
    };
  }

  async sendFiles(filePaths) {
    if (this.offline) return { ok: false, error: 'You are offline. Click Reconnect to go online.' };
    const devId = this.pairedDevices[0]?.id;
    if (devId && devId !== 'paired' && this.cliBin) {
      const res = await this._execCli(['send', devId, ...filePaths], 30000, true);
      this._pushTimeline('Sent files', `${filePaths.length} file(s)`);
      this._emit();
      return { ok: res.ok };
    }
    if (this.adbDevices.length) {
      for (const f of filePaths) {
        await this._execAdb(['push', f, `/sdcard/Download/${path.basename(f)}`], 15000);
      }
      this._pushTimeline('Sent files (ADB)', `${filePaths.length} file(s)`);
      this._emit();
      return { ok: true };
    }
    return { ok: false, error: 'No connected device' };
  }

  async listPhotos() {
    if (this.offline) return { ok: false, photos: [], error: 'You are offline. Click Reconnect to go online.' };
    if (this.pairedDevices[0]?.id === 'paired') await this.refreshDevices();
    const sortAndLimitRecent = (list) => [...list]
      .sort((a, b) => Number(b.mtime || b.date || b.timestamp || 0) - Number(a.mtime || a.date || a.timestamp || 0))
      .slice(0, 12);
    const devId = this.pairedDevices[0]?.id;
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'photosList', device: devId, limit: 12 }, 12000);
      if (fast && fast.ok && Array.isArray(fast.photos)) {
        return { ok: true, photos: sortAndLimitRecent(fast.photos) };
      }
      if (!fast && this.cliBin) {
        const cliRes = await this._execCli(['photos', devId, 'list', '--limit', '12'], 8000, true);
        if (cliRes.ok && cliRes.stdout.trim()) {
          const photos = cliRes.stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .map((line) => {
              const parts = line.split(/\s+/);
              const id = parts[0];
              const name = parts.slice(1).join(' ') || id;
              return { name, remotePath: id, thumb: '', viaCli: true };
            });
          if (photos.length) return { ok: true, photos: sortAndLimitRecent(photos) };
        }
      }
    }
    if (!this.adbDevices.length) return { ok: false, photos: [], error: 'Allow Photos permission on phone or connect USB/ADB.' };
    const res = await this._execAdb(['shell', 'ls', '-1t', '/sdcard/DCIM/Camera'], 3000);
    if (!res.ok) return { ok: false, photos: [], error: res.error };
    const photos = res.stdout.split(/\r?\n/).map((f) => f.trim()).filter((f) => /\.(jpe?g|png|webp|mp4)$/i.test(f)).slice(0, 12)
      .map((name) => ({ name, remotePath: `/sdcard/DCIM/Camera/${name}`, thumb: '' }));
    return { ok: true, photos };
  }

  _photoCacheFile(remotePath, name = '') {
    const cacheDir = path.join(this.dataDir, 'photo-drag-cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const rawName = path.basename(name || remotePath || `photo-${Date.now()}.jpg`).replace(/[<>:"/\\|?*]/g, '_');
    const finalName = /\.(jpe?g|png|webp|gif|mp4)$/i.test(rawName) ? rawName : `${rawName}.jpg`;
    return path.join(cacheDir, finalName);
  }

  getStagedPhotoPath(remotePath, thumb = '', name = '') {
    const dest = this._photoCacheFile(remotePath, name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
    if (thumb && typeof thumb === 'string' && thumb.startsWith('data:image/')) {
      try {
        const b64 = thumb.split(',')[1] || '';
        if (b64) {
          fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
          return dest;
        }
      } catch {
        // Ignore thumb staging error
      }
    }
    return fs.existsSync(dest) ? dest : null;
  }

  async downloadPhotoToCache(remotePath, thumb = '', name = '') {
    const staged = this.getStagedPhotoPath(remotePath, thumb, name);
    const dest = this._photoCacheFile(remotePath, name);
    if (this.offline) return staged;
    try {
      if (this.adbDevices.length && String(remotePath).startsWith('/')) {
        await this._execAdb(['pull', remotePath, dest], 10000);
        if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
      }
      const devId = this.pairedDevices[0]?.id;
      if (devId && devId !== 'paired') {
        const clean = String(remotePath || '').replace(/^\/+/, '');
        const fast = await this._sendWatchCmd({ cmd: 'storageGet', device: devId, remote: clean, dest }, 15000);
        if (fast && fast.ok && fs.existsSync(dest)) return dest;
      }
    } catch {
      // Fallback to cached thumb file
    }
    return fs.existsSync(dest) ? dest : staged;
  }

  async backupPhoto(remotePath) {
    const devId = this.pairedDevices[0]?.id;
    if (devId && devId !== 'paired' && this.cliBin && !remotePath.startsWith('/')) {
      const res = await this._execCli(['photos', devId, 'get', remotePath], 15000, true);
      if (res.ok) {
        this._pushTimeline('Downloaded photo', this.downloadsDir);
        this._emit();
        return { ok: true, destFile: this.downloadsDir };
      }
    }
    if (!this.adbDevices.length) return { ok: false, error: 'Allow Photos permission on phone or connect USB/ADB.' };
    const now = new Date();
    const destDir = path.join(os.homedir(), 'Pictures', 'axess-PhoneBackup', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'));
    fs.mkdirSync(destDir, { recursive: true });
    const destFile = path.join(destDir, path.basename(remotePath));
    const res = await this._execAdb(['pull', remotePath, destFile], 10000);
    if (res.ok) this._pushTimeline('Backed up photo', destFile);
    return res.ok ? { ok: true, destFile } : { ok: false, error: res.stderr || res.error };
  }

  async listFiles(remotePath = '') {
    if (this.offline) return { ok: false, path: remotePath, entries: [], error: 'You are offline. Click Reconnect to go online.' };
    if (this.pairedDevices[0]?.id === 'paired') await this.refreshDevices();
    const devId = this.pairedDevices[0]?.id;
    let lastErr = '';
    const cleanPath = String(remotePath || '').replace(/^\/+/, '');
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'storageLs', device: devId, path: cleanPath }, 12000);
      if (fast && fast.ok && Array.isArray(fast.entries)) {
        const entries = [...fast.entries].sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
        return { ok: true, path: cleanPath, entries };
      }
      if (fast && fast.error && fast.error !== 'unknown cmd') lastErr = fast.error;
      else if (!fast && this.cliBin) {
        const cliRes = await this._execCli(['storage', devId, 'ls', cleanPath], 12000, true);
        if (cliRes.ok) {
          const entries = [];
          for (const raw of cliRes.stdout.split(/\r?\n/)) {
            const dm = raw.match(/^dir\s+-\s+(.+?)\/$/);
            const fm = raw.match(/^file\s+(\d+)\s+B\s+(.+)$/);
            if (dm) entries.push({ name: dm[1].trim(), isDir: true, size: 0 });
            else if (fm) entries.push({ name: fm[2].trim(), isDir: false, size: Number(fm[1]) });
          }
          entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
          return { ok: true, path: cleanPath, entries };
        }
        lastErr = cliRes.error;
      }
    }
    if (this.adbDevices.length) {
      const adbTarget = cleanPath ? `/sdcard/${cleanPath}` : '/sdcard';
      const res = await this._execAdb(['shell', 'ls', '-1p', adbTarget], 4000);
      if (res.ok) {
        const entries = res.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((item) => {
          const isDir = item.endsWith('/');
          return { name: isDir ? item.slice(0, -1) : item, isDir, size: 0 };
        });
        entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
        return { ok: true, path: cleanPath, entries };
      }
      lastErr = res.stderr || res.error || lastErr;
    }
    return {
      ok: false,
      path: cleanPath,
      entries: [],
      error: lastErr || 'Allow Files/Storage permission on phone or connect ADB.',
    };
  }

  async downloadFile(remotePath) {
    if (this.offline) return { ok: false, error: 'You are offline.' };
    const clean = String(remotePath || '').replace(/^\/+/, '');
    if (!clean) return { ok: false, error: 'Invalid file path.' };
    fs.mkdirSync(this.downloadsDir, { recursive: true });
    const dest = path.join(this.downloadsDir, path.posix.basename(clean));
    const devId = this.pairedDevices[0]?.id;
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'storageGet', device: devId, remote: clean, dest }, 30000);
      if (fast && fast.ok) {
        this._pushTimeline('Downloaded file', dest);
        this._emit();
        return { ok: true, destFile: dest };
      }
      if (!fast && this.cliBin) {
        const res = await this._execCli(['storage', devId, 'get', clean, '--local', dest], 25000, true);
        if (res.ok) return { ok: true, destFile: dest };
      }
    }
    if (this.adbDevices.length) {
      const res = await this._execAdb(['pull', `/sdcard/${clean}`, dest], 15000);
      if (res.ok) return { ok: true, destFile: dest };
      return { ok: false, error: res.stderr || res.error };
    }
    return { ok: false, error: 'Allow Files/Storage permission on phone or connect ADB.' };
  }

  async uploadFile(localPath, remoteDir = '') {
    if (this.offline) return { ok: false, error: 'You are offline.' };
    if (!localPath || !fs.existsSync(localPath)) return { ok: false, error: 'File not found.' };
    const cleanDir = String(remoteDir || '').replace(/^\/+|\/+$/g, '');
    const remote = cleanDir ? `${cleanDir}/${path.basename(localPath)}` : path.basename(localPath);
    const devId = this.pairedDevices[0]?.id;
    if (devId && devId !== 'paired') {
      const fast = await this._sendWatchCmd({ cmd: 'storagePut', device: devId, local: localPath, remote }, 30000);
      if (fast && fast.ok) {
        this._pushTimeline('Uploaded file', remote);
        this._emit();
        return { ok: true, remote };
      }
      if (!fast && this.cliBin) {
        const res = await this._execCli(['storage', devId, 'put', localPath, remote], 25000, true);
        if (res.ok) return { ok: true, remote };
      }
    }
    if (this.adbDevices.length) {
      const target = cleanDir ? `/sdcard/${cleanDir}/${path.basename(localPath)}` : `/sdcard/${path.basename(localPath)}`;
      const res = await this._execAdb(['push', localPath, target], 15000);
      if (res.ok) return { ok: true, remote };
      return { ok: false, error: res.stderr || res.error };
    }
    return { ok: false, error: 'Allow Files/Storage permission on phone or connect ADB.' };
  }

  captureScreen() {
    if (!this.adbDevices.length) return Promise.resolve({ ok: false, error: 'No ADB device connected.' });
    return new Promise((resolve) => {
      execFile(resolveAdbBin(), ['exec-out', 'screencap', '-p'], { windowsHide: true, encoding: 'buffer', maxBuffer: 10 * 1024 * 1024, timeout: 4000 }, (err, stdout) => {
        if (err || !stdout || stdout.length < 100) return resolve({ ok: false, error: 'Capture failed' });
        resolve({ ok: true, dataUrl: `data:image/png;base64,${stdout.toString('base64')}` });
      });
    });
  }

  async tapScreen(x, y) {
    if (!this.adbDevices.length) return { ok: false };
    await this._execAdb(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
    return { ok: true };
  }

  onUpdate(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  start(intervalMs = 8000) {
    if (this._timer) return;
    this.refreshDevices();
    this.poll();
    this._timer = setInterval(() => this.poll(), intervalMs);
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (this._pairProc) {
      this._pairProc.kill();
      this._pairProc = null;
    }
    if (this._runProc) {
      this._runProc.kill();
      this._runProc = null;
    }
  }
}

module.exports = AxessBridge;
