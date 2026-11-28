const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Store = require('../src/main/store');
const SystemMonitor = require('../src/main/services/systemMonitor');
const LauncherService = require('../src/main/services/launcherService');
const AxessBridge = require('../src/main/services/axessBridge');

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axess-test-'));
  try {
    // 1. Store
    const store = new Store(tmpDir);
    assert.strictEqual(store.get('settings').autoStart, true);
    assert.strictEqual(store.get('settings').dockSide, 'right');
    store.update('todos', [{ id: '1', text: 'Test todo', done: false }]);
    const store2 = new Store(tmpDir);
    assert.strictEqual(store2.get('todos').length, 1);

    // 2. SystemMonitor
    const mon = new SystemMonitor();
    const stats = await mon.sample();
    assert(stats.cpuPercent >= 0 && stats.cpuPercent <= 100);
    assert(stats.memPercent > 0 && stats.memTotalGb > 0);

    // 3. LauncherService (Flow.Launcher + Everything)
    const launcher = new LauncherService(store);
    await launcher.refreshIndex();
    const calcRes = await launcher.search('= 12 * (3 + 4)');
    assert.strictEqual(calcRes[0].kind, 'calc');
    assert.strictEqual(calcRes[0].value, '84');

    const sysRes = await launcher.search('lock');
    assert(sysRes.some((r) => r.kind === 'system' && r.action === 'lock'));

    const webRes = await launcher.search('yt lo-fi beats');
    assert.strictEqual(webRes[0].kind, 'url');
    assert.strictEqual(webRes[0].url.includes('youtube.com'), true);

    const procRes = await launcher.search('kill node');
    assert(Array.isArray(procRes));

    // 4. AxessBridge (with bundled axess-core.exe)
    const bridge = new AxessBridge(tmpDir);
    const bState = bridge.getState();
    assert.strictEqual(bState.cliReady, true);
    assert.strictEqual(bState.connected, false);

    console.log('ALL SMOKE TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
