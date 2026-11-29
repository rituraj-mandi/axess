const $ = (id) => document.getElementById(id);

const state = {
  expanded: false,
  pinned: false,
  mode: 'axess', // 'axess' | 'phone'
  notchView: 'sys', // 'sys' | 'media'
  activeTab: 'todo',
  todos: [],
  clipboard: [],
  shelf: [],
  settings: {},
  pomodoro: { focusMins: 25, shortBreakMins: 5, longBreakMins: 15, completedSessions: 0 },
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function playChime() {
  try {
    const ctx = new AudioContext();
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.12 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.12);
      osc.stop(ctx.currentTime + idx * 0.12 + 0.36);
    });
  } catch {}
}

// ---------------- 4-PANEL STATE MACHINE ----------------
let collapseTimer = null;
let notchHoverOutTimer = null;

function requestExpand(expanded, pin = state.pinned, mode = state.mode) {
  clearTimeout(collapseTimer);
  clearTimeout(notchHoverOutTimer);
  window.axess.setExpanded(expanded, pin, mode);
}

function applyAxTheme(theme) {
  const normalized = theme === 'glass' ? 'glass' : 'graphite';
  const appEl = $('app');
  if (appEl) {
    appEl.classList.remove('theme-ax-glass', 'theme-ax-graphite');
    appEl.classList.add(`theme-ax-${normalized}`);
  }
  const sel = $('setAxTheme');
  if (sel) sel.value = normalized;
  const nlEl = $('expandedNectar');
  if (nlEl) {
    nlEl.classList.remove('theme-glass', 'theme-graphite');
    nlEl.classList.add(`theme-${normalized}`);
  }
  const nlSel = $('nlThemeSelect');
  if (nlSel) nlSel.value = normalized;
}

function triggerAnim(el, cls) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

let lastVisKey = '';
function syncNotchVisibility() {
  const visKey = state.expanded ? `expanded:${state.mode}` : `closed:${state.notchView}`;
  if (state.expanded) {
    $('notchSys').classList.add('hidden');
    $('notchMedia').classList.add('hidden');
    $('expandedAxess').classList.toggle('hidden', state.mode !== 'axess');
    $('expandedNectar').classList.toggle('hidden', state.mode !== 'phone');
    if (visKey !== lastVisKey) {
      triggerAnim(state.mode === 'phone' ? $('expandedNectar') : $('expandedAxess'), 'panel-enter');
    }
  } else {
    $('expandedAxess').classList.add('hidden');
    $('expandedNectar').classList.add('hidden');
    $('notchSys').classList.toggle('hidden', state.notchView !== 'sys');
    $('notchMedia').classList.toggle('hidden', state.notchView !== 'media');
    if (visKey !== lastVisKey && lastVisKey.startsWith('closed:')) {
      triggerAnim(state.notchView === 'media' ? $('notchMedia') : $('notchSys'), 'notch-swap-in');
    }
  }
  lastVisKey = visKey;
}

$('notchSys').addEventListener('mouseenter', () => {
  if (state.expanded) return;
  clearTimeout(notchHoverOutTimer);
  if (state.notchView !== 'media') {
    state.notchView = 'media';
    syncNotchVisibility();
    window.axess.setClosedView('media');
  }
});

$('notchMedia').addEventListener('mouseenter', () => {
  clearTimeout(notchHoverOutTimer);
});

$('notchMedia').addEventListener('mouseleave', () => {
  if (state.expanded) return;
  clearTimeout(notchHoverOutTimer);
  notchHoverOutTimer = setTimeout(() => {
    if (!state.expanded && state.notchView !== 'sys') {
      state.notchView = 'sys';
      syncNotchVisibility();
      window.axess.setClosedView('sys');
    }
  }, 160);
});

$('notchMedia').addEventListener('click', (e) => {
  if (e.target.closest('.strip-timeline, .strip-controls')) return;
  e.stopPropagation();
  if (!['todo', 'shelf', 'clip'].includes(state.activeTab)) {
    switchAxTab('todo');
  }
  state.expanded = true;
  state.mode = 'axess';
  syncNotchVisibility();
  requestExpand(true, state.pinned, 'axess');
});

$('pinBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  state.pinned = !state.pinned;
  $('pinBtn').classList.toggle('active', state.pinned);
  requestExpand(true, state.pinned, state.mode);
});

$('openNectarBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  state.expanded = true;
  state.mode = 'phone';
  syncNotchVisibility();
  requestExpand(true, state.pinned, 'phone');
});
$('nectarBackBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  state.expanded = true;
  state.mode = 'axess';
  syncNotchVisibility();
  requestExpand(true, state.pinned, 'axess');
});
$('nectarPairBackBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  state.expanded = true;
  state.mode = 'axess';
  syncNotchVisibility();
  requestExpand(true, state.pinned, 'axess');
});

window.axess.onExpandState(({ expanded, pinned, mode }) => {
  state.expanded = expanded;
  state.pinned = !!pinned;
  $('pinBtn').classList.toggle('active', state.pinned);
  if (mode) state.mode = mode;
  if (!expanded) state.notchView = 'sys';
  syncNotchVisibility();
});

// ---------------- FOLDER TABS (to-do | shelf | clip) ----------------
function switchAxTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('#folderTabs .ftab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.ax-panel').forEach((p) => p.classList.toggle('active', p.id === `ax-${tab}`));
  $('fabPlusBtn').classList.toggle('hidden', tab !== 'todo');
}

$('folderTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.ftab');
  if (btn) switchAxTab(btn.dataset.tab);
});
$('openSettingsTabBtn').addEventListener('click', () => switchAxTab('settings'));

$('fabPlusBtn').addEventListener('click', () => {
  if (state.activeTab === 'todo') {
    $('todoComposer').classList.toggle('hidden');
    $('todoText').focus();
  }
});

// ---------------- SYSTEM MONITOR & MEDIA (PANELS 1 & 2) ----------------
function fmtKbps(k) {
  return k >= 1024 ? `${(k / 1024).toFixed(1)} mbps` : `${k} kbps`;
}

function renderSystem(sys) {
  if (!sys) return;
  $('notchCpu').textContent = `${sys.cpuPercent}%`;
  $('notchCpuBar').style.width = `${sys.cpuPercent}%`;
  $('notchMem').textContent = `${sys.memPercent}%`;
  $('notchMemBar').style.width = `${sys.memPercent}%`;
  $('notchNetUp').textContent = fmtKbps(sys.netUpKbps);
  $('notchNetDown').textContent = fmtKbps(sys.netDownKbps);
}

const PLAY_ICON_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M8 5.5l11 6.5-11 6.5V5.5z"/></svg>';
const PAUSE_ICON_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const MUSIC_NOTE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

const localPlayer = {
  audio: new Audio(),
  tracks: [],
  index: 0,
  playing: false,
  loadedUrl: '',
  latestSystemMedia: null,
};

function renderTimeline(posSec, durSec) {
  const pos = Number.isFinite(posSec) && posSec > 0 ? posSec : 0;
  const dur = Number.isFinite(durSec) && durSec > 0 ? durSec : 0;
  const pct = dur > 0 ? Math.max(0, Math.min(100, (pos / dur) * 100)) : 0;
  const fillEl = $('stripTimelineFill');
  const railEl = $('stripTimeline');
  if (fillEl) fillEl.style.height = `${pct.toFixed(1)}%`;
  if (railEl) railEl.title = `${fmtMMSS(pos)} / ${fmtMMSS(dur)}`;
}

function renderMediaView() {
  if (localPlayer.tracks.length > 0) {
    const track = localPlayer.tracks[localPlayer.index] || localPlayer.tracks[0];
    $('stripState').textContent = localPlayer.playing ? 'PLAYING' : 'PAUSED';
    $('stripTitle').textContent = track.title;
    $('stripPlay').innerHTML = localPlayer.playing ? PAUSE_ICON_SVG : PLAY_ICON_SVG;
    $('stripArt').innerHTML = track.thumbnail ? `<img src="${track.thumbnail}" alt="" />` : MUSIC_NOTE_SVG;
    renderTimeline(localPlayer.audio.currentTime || 0, localPlayer.audio.duration || 0);
    return;
  }
  const m = localPlayer.latestSystemMedia;
  $('stripState').textContent = m && m.playing ? 'PLAYING' : 'PAUSED';
  $('stripTitle').textContent = m && m.active && m.title ? m.title : (state.settings.musicDir ? 'No audio files in folder' : 'No music folder set');
  $('stripPlay').innerHTML = m && m.playing ? PAUSE_ICON_SVG : PLAY_ICON_SVG;
  $('stripArt').innerHTML = m && m.thumbnail ? `<img src="${m.thumbnail}" alt="" />` : MUSIC_NOTE_SVG;
  renderTimeline(m?.positionSec || 0, m?.durationSec || 0);
}

function setLocalTracks(tracks, stopCurrent = false) {
  localPlayer.tracks = Array.isArray(tracks) ? tracks : [];
  if (stopCurrent || localPlayer.index >= localPlayer.tracks.length) {
    localPlayer.index = 0;
  }
  if (stopCurrent || !localPlayer.tracks.length) {
    localPlayer.audio.pause();
    localPlayer.audio.removeAttribute('src');
    localPlayer.loadedUrl = '';
    localPlayer.playing = false;
  }
  renderMediaView();
}

async function playLocalAt(idx, autoplay = true) {
  if (!localPlayer.tracks.length) return;
  localPlayer.index = ((idx % localPlayer.tracks.length) + localPlayer.tracks.length) % localPlayer.tracks.length;
  const track = localPlayer.tracks[localPlayer.index];
  if (localPlayer.loadedUrl !== track.url) {
    localPlayer.audio.src = track.url;
    localPlayer.loadedUrl = track.url;
  }
  if (autoplay) {
    try {
      await localPlayer.audio.play();
      localPlayer.playing = true;
    } catch {
      localPlayer.playing = false;
    }
  } else {
    localPlayer.audio.pause();
    localPlayer.playing = false;
  }
  renderMediaView();
}

localPlayer.audio.addEventListener('ended', () => {
  if (localPlayer.tracks.length) playLocalAt(localPlayer.index + 1, true);
});
localPlayer.audio.addEventListener('play', () => { localPlayer.playing = true; renderMediaView(); });
localPlayer.audio.addEventListener('pause', () => { localPlayer.playing = false; renderMediaView(); });
localPlayer.audio.addEventListener('timeupdate', () => {
  if (localPlayer.tracks.length) renderTimeline(localPlayer.audio.currentTime || 0, localPlayer.audio.duration || 0);
});
localPlayer.audio.addEventListener('loadedmetadata', () => {
  if (localPlayer.tracks.length) renderTimeline(localPlayer.audio.currentTime || 0, localPlayer.audio.duration || 0);
});

function seekFromTimelineEvent(e) {
  if (!localPlayer.tracks.length || !Number.isFinite(localPlayer.audio.duration) || localPlayer.audio.duration <= 0) return;
  const rect = $('stripTimeline').getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  localPlayer.audio.currentTime = ratio * localPlayer.audio.duration;
  renderTimeline(localPlayer.audio.currentTime, localPlayer.audio.duration);
}

let scrubbingTimeline = false;
$('stripTimeline').addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  scrubbingTimeline = true;
  $('stripTimeline').setPointerCapture(e.pointerId);
  seekFromTimelineEvent(e);
});
$('stripTimeline').addEventListener('pointermove', (e) => {
  if (!scrubbingTimeline) return;
  e.stopPropagation();
  seekFromTimelineEvent(e);
});
$('stripTimeline').addEventListener('pointerup', (e) => {
  if (!scrubbingTimeline) return;
  e.stopPropagation();
  scrubbingTimeline = false;
  if ($('stripTimeline').hasPointerCapture(e.pointerId)) {
    $('stripTimeline').releasePointerCapture(e.pointerId);
  }
});
$('stripTimeline').addEventListener('click', (e) => {
  e.stopPropagation();
  seekFromTimelineEvent(e);
});

function renderMedia(m) {
  localPlayer.latestSystemMedia = m || null;
  renderMediaView();
}

$('stripPrev').addEventListener('click', (e) => {
  e.stopPropagation();
  if (localPlayer.tracks.length) {
    playLocalAt(localPlayer.index - 1, true);
  } else {
    window.axess.mediaControl('prev');
  }
});
$('stripPlay').addEventListener('click', (e) => {
  e.stopPropagation();
  if (localPlayer.tracks.length) {
    if (localPlayer.playing) {
      localPlayer.audio.pause();
    } else {
      playLocalAt(localPlayer.index, true);
    }
  } else {
    window.axess.mediaControl('playpause');
  }
});
$('stripNext').addEventListener('click', (e) => {
  e.stopPropagation();
  if (localPlayer.tracks.length) {
    playLocalAt(localPlayer.index + 1, true);
  } else {
    window.axess.mediaControl('next');
  }
});

// ---------------- TO-DO ----------------
function renderTodos() {
  const el = $('todoList');
  if (!state.todos.length) {
    el.innerHTML = `<div class="ax-row-sub" style="text-align:center;padding:18px">Click + to add a task</div>`;
    return;
  }
  el.innerHTML = state.todos.map((t) => `
    <div class="ax-row">
      <input type="checkbox" ${t.done ? 'checked' : ''} data-todo-toggle="${t.id}" />
      <div class="ax-row-main">
        <div class="ax-row-title ${t.done ? 'done' : ''}">${escapeHtml(t.text)}</div>
        ${t.dueAt ? `<div class="ax-row-sub">⏰ ${new Date(t.dueAt).toLocaleString()}</div>` : ''}
      </div>
      <button class="mini-btn" data-todo-del="${t.id}">✕</button>
    </div>`).join('');
}

document.querySelectorAll('[data-quick-due]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const dt = new Date(Date.now() + Number(btn.dataset.quickDue) * 60000);
    $('todoDue').value = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
});

$('addTodoBtn').addEventListener('click', async () => {
  const text = $('todoText').value.trim();
  if (!text) return;
  const dueAt = $('todoDue').value ? new Date($('todoDue').value).getTime() : null;
  state.todos.unshift({ id: `${Date.now()}`, text, done: false, dueAt, reminded: false, createdAt: Date.now() });
  $('todoText').value = '';
  $('todoDue').value = '';
  $('todoComposer').classList.add('hidden');
  await window.axess.saveTodos(state.todos);
  renderTodos();
});
$('todoText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('addTodoBtn').click();
});

$('todoList').addEventListener('click', async (e) => {
  const tog = e.target.closest('[data-todo-toggle]');
  const del = e.target.closest('[data-todo-del]');
  if (tog) {
    state.todos = state.todos.map((t) => (t.id === tog.dataset.todoToggle ? { ...t, done: !t.done } : t));
    await window.axess.saveTodos(state.todos);
    renderTodos();
  } else if (del) {
    state.todos = state.todos.filter((t) => t.id !== del.dataset.todoDel);
    await window.axess.saveTodos(state.todos);
    renderTodos();
  }
});
window.axess.onTodoReminder(() => playChime());

// ---------------- FILE SHELF ----------------
function renderShelf() {
  const el = $('shelfList');
  el.innerHTML = state.shelf.length
    ? state.shelf.map((s) => `
      <div class="ax-row" draggable="true" data-shelf-path="${escapeHtml(s.path)}">
        <span>${s.isDir ? '📁' : '📄'}</span>
        <div class="ax-row-main" data-shelf-open="${escapeHtml(s.path)}">
          <div class="ax-row-title">${escapeHtml(s.name)}</div>
          <div class="ax-row-sub">Drag out to any app</div>
        </div>
        <button class="mini-btn" data-shelf-del="${s.id}">✕</button>
      </div>`).join('')
    : `<div class="ax-row-sub" style="text-align:center;padding:12px">Shelf is empty</div>`;
}

async function handleFileDrop(e) {
  e.preventDefault();
  $('shelfDropzone').classList.remove('drag-over');
  const paths = Array.from(e.dataTransfer.files || []).map((f) => window.axess.getPathForFile(f)).filter(Boolean);
  if (paths.length) {
    state.shelf = await window.axess.addShelfFiles(paths);
    renderShelf();
    requestExpand(true, state.pinned, 'axess');
    switchAxTab('shelf');
  }
}

['dragover', 'dragenter'].forEach((evt) => {
  $('notchSys').addEventListener(evt, (e) => e.preventDefault());
  $('shelfDropzone').addEventListener(evt, (e) => { e.preventDefault(); $('shelfDropzone').classList.add('drag-over'); });
});
$('shelfDropzone').addEventListener('dragleave', () => $('shelfDropzone').classList.remove('drag-over'));
$('notchSys').addEventListener('drop', handleFileDrop);
$('shelfDropzone').addEventListener('drop', handleFileDrop);

$('shelfList').addEventListener('dragstart', (e) => {
  const row = e.target.closest('[data-shelf-path]');
  if (!row) return;
  e.preventDefault();
  window.axess.startDragFile(row.dataset.shelfPath);
});
$('shelfList').addEventListener('click', async (e) => {
  const open = e.target.closest('[data-shelf-open]');
  const del = e.target.closest('[data-shelf-del]');
  if (open) window.axess.openShelfFile(open.dataset.shelfOpen);
  else if (del) {
    state.shelf = await window.axess.removeShelfFile(del.dataset.shelfDel);
    renderShelf();
  }
});

// ---------------- CLIPBOARD ----------------
const CLIP_IMAGE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
const CLIP_FILES_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

function clipTypeIcon(type) {
  if (type === 'image') return `<span class="clip-kind-ico image" title="Image">${CLIP_IMAGE_SVG}</span>`;
  if (type === 'files') return `<span class="clip-kind-ico files" title="Files">${CLIP_FILES_SVG}</span>`;
  return '<span class="clip-kind-ico text" title="Text">Tt</span>';
}

function renderClipboard() {
  const q = ($('clipFilter').value || '').toLowerCase();
  const items = state.clipboard.filter((c) => !q || (c.preview || '').toLowerCase().includes(q));
  $('clipList').innerHTML = items.length
    ? items.map((c) => `
      <div class="ax-row">
        ${clipTypeIcon(c.type)}
        ${c.type === 'image' && c.imageDataUrl ? `<img class="ax-thumb" src="${c.imageDataUrl}" alt="Clipboard image" />` : ''}
        <div class="ax-row-main" data-clip-copy="${c.id}">
          <div class="ax-row-title">${escapeHtml(c.preview || '')}</div>
          <div class="ax-row-sub">${c.type}</div>
        </div>
        <button class="mini-btn" data-clip-copy="${c.id}" title="Copy to clipboard">Copy</button>
        <button class="mini-btn" data-clip-del="${c.id}" title="Delete">✕</button>
      </div>`).join('')
    : `<div class="ax-row-sub" style="text-align:center;padding:12px">No clipboard entries</div>`;
}
$('clipFilter').addEventListener('input', renderClipboard);
$('clearClipBtn').addEventListener('click', async () => { state.clipboard = await window.axess.clearUnpinnedClipboard(); renderClipboard(); });
$('clipList').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-clip-del]');
  if (del) {
    state.clipboard = await window.axess.removeClipboardItem(del.dataset.clipDel);
    renderClipboard();
    return;
  }
  const copy = e.target.closest('[data-clip-copy]');
  if (copy) {
    const ok = await window.axess.copyClipboardItem(copy.dataset.clipCopy);
    if (ok) {
      const btn = copy.matches('button') ? copy : copy.parentElement?.querySelector('button[data-clip-copy]');
      if (btn) {
        btn.textContent = 'Copied';
        setTimeout(() => { if (btn.isConnected) btn.textContent = 'Copy'; }, 900);
      }
    }
  }
});

// ---------------- TIMER / STOPWATCH / POMODORO ----------------
document.querySelectorAll('.subtab').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.subtab').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.subpanel').forEach((p) => p.classList.toggle('active', p.id === `sub-${b.dataset.sub}`));
}));

let timerSec = 300, timerRunning = false, timerInt = null;
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
  clearInterval(timerInt); timerRunning = false; $('timerStartBtn').textContent = 'Start';
  timerSec = Number(b.dataset.preset); $('timerDisplay').textContent = fmtMMSS(timerSec);
}));
$('timerStartBtn').addEventListener('click', () => {
  if (timerRunning) { clearInterval(timerInt); timerRunning = false; $('timerStartBtn').textContent = 'Resume'; }
  else {
    timerRunning = true; $('timerStartBtn').textContent = 'Pause';
    timerInt = setInterval(() => {
      timerSec -= 1;
      if (timerSec <= 0) { timerSec = 0; clearInterval(timerInt); timerRunning = false; $('timerStartBtn').textContent = 'Start'; playChime(); window.axess.notify('axess Timer', 'Timer finished!'); }
      $('timerDisplay').textContent = fmtMMSS(timerSec);
    }, 1000);
  }
});
$('timerResetBtn').addEventListener('click', () => { clearInterval(timerInt); timerRunning = false; timerSec = 300; $('timerStartBtn').textContent = 'Start'; $('timerDisplay').textContent = fmtMMSS(timerSec); });

let swMs = 0, swRunning = false, swLast = 0, swInt = null, swLaps = [];
$('swStartBtn').addEventListener('click', () => {
  if (swRunning) { clearInterval(swInt); swRunning = false; $('swStartBtn').textContent = 'Resume'; }
  else {
    swRunning = true; swLast = Date.now(); $('swStartBtn').textContent = 'Pause';
    swInt = setInterval(() => { const now = Date.now(); swMs += now - swLast; swLast = now; $('swDisplay').textContent = `${fmtMMSS(swMs / 1000)}.${Math.floor((swMs % 1000) / 100)}`; }, 100);
  }
});
$('swLapBtn').addEventListener('click', () => { if (!swMs) return; swLaps.unshift($('swDisplay').textContent); $('swLaps').innerHTML = swLaps.map((l, i) => `<div class="ax-row"><span>Lap ${swLaps.length - i}</span><strong style="margin-left:auto">${l}</strong></div>`).join(''); });
$('swResetBtn').addEventListener('click', () => { clearInterval(swInt); swRunning = false; swMs = 0; swLaps = []; $('swStartBtn').textContent = 'Start'; $('swDisplay').textContent = '00:00.0'; $('swLaps').innerHTML = ''; });

let pomoMode = 'focus', pomoSec = 1500, pomoRunning = false, pomoInt = null;
function setPomoMode(mode) {
  pomoMode = mode; clearInterval(pomoInt); pomoRunning = false;
  pomoSec = (mode === 'focus' ? state.pomodoro.focusMins : mode === 'short' ? state.pomodoro.shortBreakMins : state.pomodoro.longBreakMins) * 60;
  $('pomoDisplay').textContent = fmtMMSS(pomoSec);
  $('pomoStartBtn').textContent = mode === 'focus' ? 'Start Focus' : 'Start Break';
  document.querySelectorAll('.pomo-mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
}
document.querySelectorAll('.pomo-mode').forEach((b) => b.addEventListener('click', () => setPomoMode(b.dataset.mode)));
$('pomoStartBtn').addEventListener('click', () => {
  if (pomoRunning) { clearInterval(pomoInt); pomoRunning = false; $('pomoStartBtn').textContent = 'Resume'; }
  else {
    pomoRunning = true; $('pomoStartBtn').textContent = 'Pause';
    pomoInt = setInterval(async () => {
      pomoSec -= 1; $('pomoDisplay').textContent = fmtMMSS(pomoSec);
      if (pomoSec <= 0) { clearInterval(pomoInt); pomoRunning = false; playChime(); window.axess.notify('axess Pomodoro', 'Session complete!'); setPomoMode(pomoMode === 'focus' ? 'short' : 'focus'); }
    }, 1000);
  }
});
$('pomoResetBtn').addEventListener('click', () => setPomoMode(pomoMode));

// ---------------- PANEL 4: AXESS PHONE ----------------
document.querySelectorAll('.nl-nav').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.nl-nav').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.nl-page').forEach((p) => p.classList.toggle('active', p.id === `nl-${b.dataset.npage}`));
  if (b.dataset.npage === 'calls') ensureCallsTabLoaded();
  if (b.dataset.npage === 'photos') loadPhotosTab(false);
  if (b.dataset.npage === 'files') loadFilesTab(filesCurrentPath, false);
}));

let lastNlQr = '';
let wasNlConnected = false;
let callsSubTab = 'recent';
let callHistoryCache = [];
let contactsCache = [];
let photosCache = [];
let filesCache = [];
let filesCurrentPath = '';
let callsLoaded = false;
let contactsLoaded = false;
let photosLoaded = false;
let filesLoaded = false;

async function renderPhonePanel(nl) {
  if (!nl) return;
  const isConnected = !!nl.connected;
  $('nlPairingScreen').classList.toggle('hidden', isConnected);
  $('nlConnectedScreen').classList.toggle('hidden', !isConnected);
  if (isConnected && !wasNlConnected) {
    callsLoaded = false;
    contactsLoaded = false;
    photosLoaded = false;
    filesLoaded = false;
    callHistoryCache = [];
    contactsCache = [];
    photosCache = [];
    filesCache = [];
    filesCurrentPath = '';
    document.querySelectorAll('.nl-nav').forEach((x) => x.classList.toggle('active', x.dataset.npage === 'home'));
    document.querySelectorAll('.nl-page').forEach((p) => p.classList.toggle('active', p.id === 'nl-home'));
    setTimeout(() => {
      loadFilesTab('', true);
      loadPhotosTab(true);
      ensureCallsTabLoaded();
    }, 300);
  }
  wasNlConnected = isConnected;

  if (nl.pairUri && nl.pairUri !== lastNlQr) {
    lastNlQr = nl.pairUri;
    const svg = await window.axess.getQrSvg(nl.pairUri);
    if (svg) $('nlQrBox').innerHTML = svg;
  }

  $('nlPairStatusHint').textContent = `${nl.pairingStatus || 'Ready'} · ADB: ${nl.adbDevices?.length || 0}`;
  const devName = nl.pairedDevices?.map((d) => d.name).join(', ')
    || nl.adbDevices?.map((d) => d.model).join(', ')
    || 'Android Phone';
  $('nlBannerTitle').textContent = devName;
  $('nlBannerSub').textContent = nl.offline
    ? 'Offline · Click Reconnect to go online'
    : (nl.pairedDevices?.length ? 'Axess iroh QUIC · Wi-Fi' : 'USB / Wireless ADB active');
  const isMobileActive = !nl.offline && !!nl.mobileActive;
  $('nlHeroBatRing').textContent = nl.battery != null ? `${nl.battery}%` : '--';
  $('nlHeroBatSub').textContent = nl.offline ? 'Offline' : (nl.charging ? 'Charging' : (isMobileActive ? 'Active' : 'Unactive'));
  $('nlConnPill').textContent = nl.pairedDevices?.length ? 'Wi-Fi' : 'ADB';
  $('nlChargePill').classList.toggle('hidden', !(!nl.offline && nl.charging));
  $('nlChargePill').textContent = 'Charging';
  $('nlStatusPill').textContent = isMobileActive ? 'Active' : 'Unactive';
  $('nlStatusPill').classList.toggle('is-active', isMobileActive);
  $('nlStatusPill').classList.toggle('is-unactive', !isMobileActive);
  $('nlDisconnectTopBtn').textContent = nl.offline ? 'Reconnect' : 'Disconnect';
  $('nlDisconnectTopBtn').dataset.offline = nl.offline ? '1' : '0';
  $('nlSpeaker').checked = !!nl.speakerOn;
  $('nlSetDevBadge').textContent = String(nl.pairedDevices?.length || nl.adbDevices?.length || 0);
  $('nlSetDeviceName').textContent = devName;
  const dlPath = nl.downloadsDir || 'Downloads\\axess-received';
  if ($('nlDownloadsPath')) $('nlDownloadsPath').textContent = dlPath;
  if ($('nlAutoSaveSub')) $('nlAutoSaveSub').textContent = `Saved to ${dlPath}`;
  $('nlBridgeDetails').textContent = `Axess Core: ${nl.cliReady ? 'Bundled (iroh QUIC)' : 'Missing'} · Paired: ${nl.pairedDevices?.length || 0} · ADB: ${nl.adbDevices?.length || 0}`;

  if (Array.isArray(nl.calls) && nl.calls.length && !callHistoryCache.length) {
    callHistoryCache = nl.calls;
    renderCallsList();
  }
}

$('nlRefreshQrBtn').addEventListener('click', async () => {
  lastNlQr = '';
  $('nlQrBox').textContent = 'Refreshing...';
  renderPhonePanel(await window.axess.refreshPairQr());
});

$('nlThemeSelect').addEventListener('change', async (e) => {
  const chosen = e.target.value === 'glass' ? 'glass' : 'graphite';
  applyAxTheme(chosen);
  state.settings = await window.axess.updateSettings({ axTheme: chosen });
});
$('nlChooseDlDirBtn').addEventListener('click', async () => {
  const res = await window.axess.choosePhoneDownloadsDir();
  if (res && res.ok) {
    if (res.state) renderPhonePanel(res.state);
    window.axess.notify('Download Folder', res.downloadsDir);
  }
});
$('nlAdbConnectBtn').addEventListener('click', async () => {
  const res = await window.axess.connectWirelessAdb($('nlAdbHostInput').value);
  window.axess.notify('Wireless ADB', res.message || (res.ok ? 'Connected!' : 'Failed'));
  if (res.state) renderPhonePanel(res.state);
});
$('nlDisconnectBtn').addEventListener('click', async () => {
  renderPhonePanel(await window.axess.disconnectPhone());
});
$('nlDisconnectTopBtn').addEventListener('click', async () => {
  const isOffline = $('nlDisconnectTopBtn').dataset.offline === '1';
  renderPhonePanel(await window.axess.setPhoneOffline(!isOffline));
});
$('nlSpeaker').addEventListener('change', async (e) => {
  const enabled = e.target.checked;
  const res = await window.axess.phoneAction('speaker', { enabled });
  if (res && !res.ok) {
    e.target.checked = !enabled;
    if (res.error) window.axess.notify('Phone as speaker', res.error);
  }
});

function renderCallsList(errorMsg = '') {
  const q = ($('nlCallSearch').value || '').trim().toLowerCase();
  const el = $('nlCallsList');
  if (callsSubTab === 'recent') {
    const rows = callHistoryCache.filter((c) => !q || (c.name || '').toLowerCase().includes(q) || (c.number || '').toLowerCase().includes(q));
    if (!rows.length) {
      el.innerHTML = `<div class="nl-sub">${escapeHtml(errorMsg || (q ? 'No matching recent calls' : 'No recent calls'))}</div>`;
      return;
    }
    el.innerHTML = rows.map((c) => {
      const title = c.name ? `${c.name} (${c.number})` : (c.number || 'Unknown');
      const sub = [c.direction, c.duration].filter(Boolean).join(' · ');
      return `<div class="ax-row" data-call-fill="${escapeHtml(c.number || '')}">
        <div class="ax-row-main">
          <div class="ax-row-title">${escapeHtml(title)}</div>
          <div class="ax-row-sub">${escapeHtml(sub || 'call')}</div>
        </div>
        ${c.number ? `<button class="nl-pill nl-call-now-btn" data-call-now="${escapeHtml(c.number)}">Call</button>` : ''}
      </div>`;
    }).join('');
  } else {
    const rows = contactsCache.filter((c) => !q || (c.name || '').toLowerCase().includes(q) || (c.numbersLabel || c.number || '').toLowerCase().includes(q));
    if (!rows.length) {
      el.innerHTML = `<div class="nl-sub">${escapeHtml(errorMsg || (q ? 'No matching contacts' : 'No contacts'))}</div>`;
      return;
    }
    el.innerHTML = rows.map((c) => `
      <div class="ax-row" data-call-fill="${escapeHtml(c.number || '')}">
        <div class="ax-row-main">
          <div class="ax-row-title">${c.starred ? '★ ' : ''}${escapeHtml(c.name || c.number)}</div>
          <div class="ax-row-sub">${escapeHtml(c.numbersLabel || c.number || '')}</div>
        </div>
        ${c.number ? `<button class="nl-pill nl-call-now-btn" data-call-now="${escapeHtml(c.number)}">Call</button>` : ''}
      </div>`).join('');
  }
}

async function loadCallsTab(force = false) {
  const needRecent = !callsLoaded || force;
  const needContacts = !contactsLoaded || force;
  if (needRecent || needContacts) {
    if ((callsSubTab === 'recent' && needRecent) || (callsSubTab === 'contacts' && needContacts)) {
      $('nlCallsList').innerHTML = `<div class="nl-sub">Loading ${callsSubTab === 'recent' ? 'call history' : 'contacts'} from phone...</div>`;
    }
    const [recentRes, contactsRes] = await Promise.all([
      needRecent ? window.axess.listPhoneCalls() : Promise.resolve(null),
      needContacts ? window.axess.listPhoneContacts('') : Promise.resolve(null),
    ]);
    if (recentRes) {
      callsLoaded = !!recentRes.ok || (recentRes.calls && recentRes.calls.length > 0);
      if (Array.isArray(recentRes.calls)) callHistoryCache = recentRes.calls;
    }
    if (contactsRes) {
      contactsLoaded = !!contactsRes.ok || (contactsRes.contacts && contactsRes.contacts.length > 0);
      if (Array.isArray(contactsRes.contacts)) contactsCache = contactsRes.contacts;
    }
    const activeErr = callsSubTab === 'recent'
      ? (recentRes && !recentRes.ok ? recentRes.error : '')
      : (contactsRes && !contactsRes.ok ? contactsRes.error : '');
    renderCallsList(activeErr);
    return;
  }
  renderCallsList();
}

function ensureCallsTabLoaded() {
  loadCallsTab(false);
}

async function placePhoneCall(number) {
  const num = String(number || '').trim();
  if (!num) return;
  const res = await window.axess.phoneAction('dial', { number: num });
  if (res && !res.ok && res.error) {
    window.axess.notify('Call Failed', res.error);
    return;
  }
  if (res?.state?.calls) callHistoryCache = res.state.calls;
  if (callsSubTab === 'recent') renderCallsList();
  window.axess.notify('Calling on phone', num);
}

document.querySelectorAll('[data-calltab]').forEach((b) => b.addEventListener('click', () => {
  callsSubTab = b.dataset.calltab;
  document.querySelectorAll('[data-calltab]').forEach((x) => x.classList.toggle('active', x === b));
  loadCallsTab(false);
}));

$('nlRefreshCallsBtn').addEventListener('click', () => loadCallsTab(true));
$('nlCallSearch').addEventListener('input', () => renderCallsList());

$('nlCallsList').addEventListener('click', (e) => {
  const callBtn = e.target.closest('[data-call-now]');
  if (callBtn) {
    const num = callBtn.dataset.callNow;
    $('nlDialInput').value = num;
    placePhoneCall(num);
    return;
  }
  const row = e.target.closest('[data-call-fill]');
  if (row && row.dataset.callFill) {
    $('nlDialInput').value = row.dataset.callFill;
  }
});

$('nlDialPad').addEventListener('click', (e) => {
  const key = e.target.closest('[data-digit]');
  if (!key) return;
  $('nlDialInput').value += key.dataset.digit;
});

$('nlDialBackBtn').addEventListener('click', () => {
  $('nlDialInput').value = $('nlDialInput').value.slice(0, -1);
});

$('nlDialInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    placePhoneCall($('nlDialInput').value);
  }
});

$('nlDialBtn').addEventListener('click', () => {
  placePhoneCall($('nlDialInput').value);
});

async function loadPhotosTab(force = false) {
  if (!photosLoaded || force) {
    if (!photosCache.length) {
      $('nlPhotosList').innerHTML = `<div class="nl-sub">Loading photos from phone...</div>`;
    }
    const res = await window.axess.listPhonePhotos();
    if (res?.ok && Array.isArray(res.photos)) {
      photosCache = res.photos;
      photosLoaded = true;
    } else if (!photosCache.length) {
      $('nlPhotosList').innerHTML = `<div class="nl-sub">${escapeHtml(res?.error || 'No photos')}</div>`;
      return;
    }
  }
  $('nlPhotosList').innerHTML = photosCache.length
    ? photosCache.map((ph, idx) => `
      <div class="nl-photo-card" draggable="true" data-photo-idx="${idx}" title="Drag out to any app or folder">
        ${ph.thumb ? `<img class="nl-photo-thumb" src="${ph.thumb}" alt="${escapeHtml(ph.name)}" />` : `<div class="nl-photo-thumb"></div>`}
        <div class="nl-photo-meta">
          <span class="nl-photo-name" title="${escapeHtml(ph.name)}">${escapeHtml(ph.name)}</span>
          <button class="nl-pill" style="padding:2px 8px;font-size:10px" data-nl-bk="${escapeHtml(ph.remotePath)}">Save</button>
        </div>
      </div>`).join('')
    : `<div class="nl-sub">No recent photos</div>`;
}

$('nlLoadPhotosBtn').addEventListener('click', () => loadPhotosTab(true));
$('nlPhotosList').addEventListener('pointerenter', (e) => {
  const card = e.target.closest('.nl-photo-card');
  if (!card) return;
  const ph = photosCache[Number(card.dataset.photoIdx)];
  if (ph) window.axess.preparePhonePhoto(ph.remotePath, ph.thumb || '', ph.name || '');
}, true);
$('nlPhotosList').addEventListener('dragstart', (e) => {
  const card = e.target.closest('.nl-photo-card');
  if (!card) return;
  const ph = photosCache[Number(card.dataset.photoIdx)];
  if (!ph) return;
  e.preventDefault();
  window.axess.startDragPhonePhoto(ph.remotePath, ph.thumb || '', ph.name || '');
});
$('nlPhotosList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-nl-bk]');
  if (!btn) return;
  const res = await window.axess.backupPhonePhoto(btn.dataset.nlBk);
  window.axess.notify('Photos', res.ok ? `Saved to ${res.destFile}` : res.error);
});

function fmtBytes(b) {
  if (!b) return '';
  if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
}

async function loadFilesTab(remotePath = filesCurrentPath, force = false) {
  if (remotePath !== filesCurrentPath) force = true;
  if (!filesLoaded || force) {
    if (!filesCache.length || remotePath !== filesCurrentPath) {
      $('nlFilesList').innerHTML = `<div class="nl-sub">Loading phone files...</div>`;
    }
    const res = await window.axess.listPhoneFiles(remotePath);
    if (res?.ok && Array.isArray(res.entries)) {
      filesCurrentPath = res.path || '';
      filesCache = res.entries;
      filesLoaded = true;
    } else {
      $('nlFilesPath').textContent = `/${remotePath || ''}`;
      $('nlFilesList').innerHTML = `<div class="nl-sub">${escapeHtml(res?.error || 'Could not list phone files')}</div>`;
      return;
    }
  }
  $('nlFilesPath').textContent = `/${filesCurrentPath}`;
  $('nlFilesList').innerHTML = filesCache.length
    ? filesCache.map((ent) => {
        const full = filesCurrentPath ? `${filesCurrentPath}/${ent.name}` : ent.name;
        if (ent.isDir) {
          return `<div class="ax-row" data-file-dir="${escapeHtml(full)}" style="cursor:pointer">
            <div class="ax-row-main"><div class="ax-row-title">${escapeHtml(ent.name)}/</div><div class="ax-row-sub">Folder</div></div>
          </div>`;
        }
        return `<div class="ax-row">
          <div class="ax-row-main"><div class="ax-row-title">${escapeHtml(ent.name)}</div><div class="ax-row-sub">${escapeHtml(fmtBytes(ent.size) || 'File')}</div></div>
          <button class="nl-pill" data-file-get="${escapeHtml(full)}">Download</button>
        </div>`;
      }).join('')
    : `<div class="nl-sub">Empty folder</div>`;
}

$('nlLoadFilesBtn').addEventListener('click', () => loadFilesTab(filesCurrentPath, true));
$('nlFilesUpBtn').addEventListener('click', () => {
  if (!filesCurrentPath) return;
  const parts = filesCurrentPath.split('/').filter(Boolean);
  parts.pop();
  loadFilesTab(parts.join('/'), true);
});
$('nlFilesUploadBtn').addEventListener('click', async () => {
  const res = await window.axess.uploadPhoneFile(filesCurrentPath);
  if (res?.ok) {
    window.axess.notify('Phone Files', `Uploaded ${res.remote}`);
    loadFilesTab(filesCurrentPath, true);
  } else if (res?.error) {
    window.axess.notify('Phone Files', res.error);
  }
});
$('nlFilesList').addEventListener('click', async (e) => {
  const dirRow = e.target.closest('[data-file-dir]');
  if (dirRow) {
    loadFilesTab(dirRow.dataset.fileDir, true);
    return;
  }
  const getBtn = e.target.closest('[data-file-get]');
  if (getBtn) {
    const res = await window.axess.downloadPhoneFile(getBtn.dataset.fileGet);
    if (res?.ok) {
      window.axess.notify('File Downloaded', res.destFile);
      window.axess.revealLocalFile(res.destFile);
    } else if (res?.error) {
      window.axess.notify('Phone Files', res.error);
    }
  }
});

document.querySelectorAll('[data-nl-ctrl]').forEach((b) => b.addEventListener('click', async () => {
  const enabled = b.classList.toggle('active');
  const res = await window.axess.phoneAction(b.dataset.nlCtrl, { enabled });
  if (res && !res.ok && res.error) {
    b.classList.toggle('active', !enabled);
    window.axess.notify('Axess Control', res.error);
  }
}));
document.querySelectorAll('[data-nl-act]').forEach((b) => b.addEventListener('click', async () => {
  const res = await window.axess.phoneAction(b.dataset.nlAct, {});
  if (res && !res.ok && res.error) {
    window.axess.notify('Axess Phone', res.error);
  }
}));
document.querySelectorAll('#nlSetNav .nl-set-item').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#nlSetNav .nl-set-item').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.nl-set-sec').forEach((s) => s.classList.toggle('active', s.id === `nlsec-${b.dataset.nlsec}`));
}));
$('nlDoctorBtn').addEventListener('click', async () => {
  const res = await window.axess.phoneAction('doctor', {});
  if (res && res.checks) {
    $('nlDoctorResults').innerHTML = res.checks.map((c) => `${c.ok ? '[OK]' : '[--]'} ${escapeHtml(c.name)}`).join(' · ');
  }
});

// ---------------- SETTINGS ----------------
const SEARCH_ENGINE_URLS = {
  bing: 'https://www.bing.com/search?q=',
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
};

$('setAxTheme').addEventListener('change', async () => {
  const chosenTheme = $('setAxTheme').value;
  applyAxTheme(chosenTheme);
  state.settings = await window.axess.updateSettings({ axTheme: chosenTheme });
});

$('setSearchEngine').addEventListener('change', async () => {
  const engine = $('setSearchEngine').value;
  const webSearchUrl = SEARCH_ENGINE_URLS[engine] || SEARCH_ENGINE_URLS.bing;
  state.settings = await window.axess.updateSettings({ searchEngine: engine, webSearchUrl });
});

$('chooseMusicDirBtn').addEventListener('click', async () => {
  const res = await window.axess.chooseMusicDir();
  if (res && res.ok) {
    state.settings.musicDir = res.musicDir;
    $('setMusicDirText').textContent = res.musicDir;
    setLocalTracks(res.tracks || [], true);
    window.axess.notify('axess Music', `${(res.tracks || []).length} track(s) loaded`);
  }
});

// ---------------- BOOTSTRAP ----------------
(async function init() {
  const initData = await window.axess.getInitialState();
  state.todos = initData.todos || [];
  state.clipboard = initData.clipboard || [];
  state.shelf = initData.shelf || [];
  state.settings = initData.settings || {};
  state.pomodoro = initData.pomodoro || state.pomodoro;

  applyAxTheme(state.settings.axTheme || 'graphite');
  $('setSearchEngine').value = state.settings.searchEngine || 'bing';
  $('setMusicDirText').textContent = state.settings.musicDir || 'No folder selected (uses system media)';

  if (state.settings.musicDir) {
    const mRes = await window.axess.listMusicTracks(state.settings.musicDir);
    if (mRes && mRes.ok) setLocalTracks(mRes.tracks || [], false);
  }

  renderSystem(initData.system);
  renderMedia(initData.media);
  renderTodos();
  renderShelf();
  renderClipboard();
  renderPhonePanel(initData.phone);
  syncNotchVisibility();

  window.axess.onSystemStats(renderSystem);
  window.axess.onMediaUpdate(renderMedia);
  window.axess.onClipboardUpdate((list) => { state.clipboard = list; renderClipboard(); });
  window.axess.onPhoneUpdate(renderPhonePanel);
})();
