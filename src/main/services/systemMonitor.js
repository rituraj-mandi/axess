const os = require('os');
const { execFile } = require('child_process');

class SystemMonitor {
  constructor() {
    this.prevCpu = this._sampleCpu();
    this.prevNet = null;
    this.latest = {
      cpuPercent: 0,
      memPercent: 0,
      memUsedGb: 0,
      memTotalGb: 0,
      netDownKbps: 0,
      netUpKbps: 0,
    };
    this._timer = null;
    this._listeners = new Set();
  }

  _sampleCpu() {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      for (const type of Object.keys(cpu.times)) {
        total += cpu.times[type];
      }
      idle += cpu.times.idle;
    }
    return { idle, total };
  }

  _sampleNetwork(elapsedSec) {
    return new Promise((resolve) => {
      execFile('netstat', ['-e'], { windowsHide: true, timeout: 1200 }, (err, stdout) => {
        if (err || !stdout) return resolve({ downKbps: 0, upKbps: 0 });
        const lines = stdout.split(/\r?\n/);
        for (const line of lines) {
          const match = line.trim().match(/^Bytes\s+(\d+)\s+(\d+)/i);
          if (match) {
            const rx = Number(match[1]);
            const tx = Number(match[2]);
            const now = Date.now();
            if (this.prevNet && elapsedSec > 0) {
              const dt = Math.max(0.5, (now - this.prevNet.ts) / 1000);
              const downKbps = Math.max(0, (rx - this.prevNet.rx) / 1024 / dt);
              const upKbps = Math.max(0, (tx - this.prevNet.tx) / 1024 / dt);
              this.prevNet = { rx, tx, ts: now };
              return resolve({ downKbps, upKbps });
            }
            this.prevNet = { rx, tx, ts: now };
            return resolve({ downKbps: 0, upKbps: 0 });
          }
        }
        resolve({ downKbps: 0, upKbps: 0 });
      });
    });
  }

  async sample() {
    const curCpu = this._sampleCpu();
    const idleDiff = curCpu.idle - this.prevCpu.idle;
    const totalDiff = curCpu.total - this.prevCpu.total;
    this.prevCpu = curCpu;
    const cpuPercent = totalDiff > 0 ? Math.round((1 - idleDiff / totalDiff) * 100) : 0;

    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const memPercent = Math.round((usedMem / totalMem) * 100);

    const net = await this._sampleNetwork(1.5);

    this.latest = {
      cpuPercent: Math.max(0, Math.min(100, cpuPercent)),
      memPercent: Math.max(0, Math.min(100, memPercent)),
      memUsedGb: +(usedMem / 1024 ** 3).toFixed(1),
      memTotalGb: +(totalMem / 1024 ** 3).toFixed(1),
      netDownKbps: Math.round(net.downKbps),
      netUpKbps: Math.round(net.upKbps),
    };

    for (const cb of this._listeners) cb(this.latest);
    return this.latest;
  }

  onUpdate(cb) {
    this._listeners.add(cb);
    return () => this._listeners.delete(cb);
  }

  start(intervalMs = 1500) {
    if (this._timer) return;
    this.sample();
    this._timer = setInterval(() => this.sample(), intervalMs);
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}

module.exports = SystemMonitor;
