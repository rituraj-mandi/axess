const $ = (id) => document.getElementById(id);

let decoder = null;
let adbTimer = null;
let wifiActive = false;

function setStatus(text) {
  $('mirrorStatus').textContent = text;
}

function stopStreams() {
  wifiActive = false;
  if (adbTimer) {
    clearInterval(adbTimer);
    adbTimer = null;
  }
  if (decoder) {
    try { decoder.close(); } catch {}
    decoder = null;
  }
}

window.axess.onMirrorFrame((msg) => {
  if (!wifiActive) return;
  const canvas = $('mirrorCanvas');
  if (msg.type === 'config' && typeof VideoDecoder !== 'undefined') {
    canvas.width = msg.w || 720;
    canvas.height = msg.h || 1600;
    $('mirrorEmpty').classList.add('hidden');
    $('mirrorImg').classList.add('hidden');
    canvas.classList.remove('hidden');
    setStatus(`Wi-Fi Mirror · ${canvas.width}×${canvas.height}`);
    if (decoder) { try { decoder.close(); } catch {} }
    decoder = new VideoDecoder({
      output: (frame) => {
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        frame.close();
      },
      error: (err) => setStatus(`Decoder error: ${err.message || err}`),
    });
    decoder.configure({ codec: 'avc1.42E01E', optimizeForLatency: true });
  } else if (msg.type === 'frame' && decoder && decoder.state === 'configured') {
    try {
      const bin = atob(msg.d);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      decoder.decode(new EncodedVideoChunk({
        type: msg.k ? 'key' : 'delta',
        timestamp: msg.t || 0,
        data: bytes,
      }));
    } catch {}
  }
});

async function startAdbFallback() {
  const img = $('mirrorImg');
  const first = await window.axess.capturePhoneScreen();
  if (!first.ok) {
    setStatus(first.error || 'ADB capture failed');
    $('mirrorEmpty').textContent = first.error || 'Could not start mirror.';
    return;
  }
  $('mirrorEmpty').classList.add('hidden');
  $('mirrorCanvas').classList.add('hidden');
  img.classList.remove('hidden');
  img.src = first.dataUrl;
  setStatus('ADB Live Mirror');
  adbTimer = setInterval(async () => {
    const f = await window.axess.capturePhoneScreen();
    if (f.ok) img.src = f.dataUrl;
  }, 500);
}

async function startMirror() {
  stopStreams();
  $('mirrorEmpty').classList.remove('hidden');
  $('mirrorCanvas').classList.add('hidden');
  $('mirrorImg').classList.add('hidden');
  setStatus('Connecting to phone...');

  wifiActive = true;
  const res = await window.axess.phoneAction('mirrorStart', {});
  if (res && res.ok && res.mode === 'wifi') {
    setStatus('Wi-Fi Mirror active · waiting for first frame...');
    return;
  }
  wifiActive = false;
  if (res && res.ok && res.mode === 'adb') {
    await startAdbFallback();
    return;
  }
  const msg = res?.error || 'Could not start mirror. Accept screen share on your phone or connect ADB.';
  setStatus(msg);
  $('mirrorEmpty').textContent = msg;
}

$('mirrorCanvas').addEventListener('click', (e) => {
  const c = $('mirrorCanvas');
  const r = c.getBoundingClientRect();
  window.axess.phoneAction('mirrorTap', {
    x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
  });
});

$('mirrorImg').addEventListener('click', (e) => {
  const img = $('mirrorImg');
  if (!img.naturalWidth) return;
  const r = img.getBoundingClientRect();
  window.axess.tapPhoneScreen(
    ((e.clientX - r.left) / r.width) * img.naturalWidth,
    ((e.clientY - r.top) / r.height) * img.naturalHeight
  );
});

$('mirrorRetryBtn').addEventListener('click', () => startMirror());
$('mirrorCloseBtn').addEventListener('click', () => window.close());
window.addEventListener('beforeunload', () => {
  stopStreams();
  window.axess.phoneAction('mirrorStop', {});
});

window.axess.onMirrorInit(() => {
  startMirror();
});
