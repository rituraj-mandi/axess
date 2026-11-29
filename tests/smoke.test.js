const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const Store = require('../src/main/store');
const SystemMonitor = require('../src/main/services/systemMonitor');
const LauncherService = require('../src/main/services/launcherService');
const AxessBridge = require('../src/main/services/axessBridge');
const MediaService = require('../src/main/services/mediaService');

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

    const gRes = await launcher.search('g Antigravity');
    assert.strictEqual(gRes[0].kind, 'url');
    assert.strictEqual(gRes[0].url, 'https://www.bing.com/search?q=Antigravity');

    const procRes = await launcher.search('kill node');
    assert(Array.isArray(procRes));

    // 4. AxessBridge (with bundled axess-core.exe)
    const bridge = new AxessBridge(tmpDir);
    const bState = bridge.getState();
    assert.strictEqual(bState.cliReady, true);
    assert.strictEqual(bState.connected, false);

    // 5. MediaService local folder scanning + cover thumbnail + store musicDir default
    assert.strictEqual(store.get('settings').musicDir, '');
    const musicDir = path.join(tmpDir, 'music');
    fs.mkdirSync(path.join(musicDir, 'album'), { recursive: true });
    fs.writeFileSync(path.join(musicDir, '01 Intro.mp3'), '');
    fs.writeFileSync(path.join(musicDir, 'album', '02 Track.flac'), '');
    fs.writeFileSync(path.join(musicDir, 'album', 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    fs.writeFileSync(path.join(musicDir, 'notes.txt'), '');
    const media = new MediaService();
    const tracks = media.listLocalTracks(musicDir);
    assert.strictEqual(tracks.length, 2);
    assert.strictEqual(tracks[0].title, '01 Intro');
    assert.strictEqual(tracks[0].thumbnail, null);
    assert.strictEqual(tracks[1].title, '02 Track');
    assert.strictEqual(tracks[1].thumbnail.startsWith('data:image/jpeg;base64,'), true);

    assert(Array.isArray(launcher._getMountedDrives()));
    launcher.apps.push({ id: 'app-calc-uwp', kind: 'app', title: 'Calculator', subtitle: 'App · Windows Application', appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' });
    const appSearchRes = await launcher.search('app calc');
    assert.strictEqual(appSearchRes[0].kind, 'app');
    assert(appSearchRes.some((a) => a.title === 'Calculator' && a.appId));

    const stagedPhoto = bridge.getStagedPhotoPath('/sdcard/DCIM/Camera/IMG_001.jpg', 'data:image/png;base64,iVBORw0KGgo=', 'IMG_001.jpg');
    assert(stagedPhoto && fs.existsSync(stagedPhoto));

    console.log('ALL SMOKE TESTS PASSED');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
