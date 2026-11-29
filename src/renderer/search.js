const input = document.getElementById('searchInput');
const resultsEl = document.getElementById('results');
const esBadge = document.getElementById('esBadge');

let items = [];
let selectedIdx = 0;
let debounceTimer = null;

const KIND_SVGS = {
  folder: '<span class="rk-ico rk-folder" title="Folder"><svg viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg></span>',
  pdf: '<span class="rk-ico rk-pdf" title="PDF">PDF</span>',
  image: '<span class="rk-ico rk-image" title="Image"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></span>',
  audio: '<span class="rk-ico rk-audio" title="Media"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></span>',
  file: '<span class="rk-ico rk-file" title="File"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg></span>',
  app: '<span class="rk-ico rk-app" title="App"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/></svg></span>',
  url: '<span class="rk-ico rk-globe" title="Web Search"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></span>',
  calc: '<span class="rk-ico rk-calc" title="Calculator"><svg viewBox="0 0 24 24"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h8"/></svg></span>',
  shell: '<span class="rk-ico rk-shell" title="Shell"><svg viewBox="0 0 24 24"><path d="M4 17l6-6-6-6M12 19h8"/></svg></span>',
  process: '<span class="rk-ico rk-process" title="Process"><svg viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg></span>',
  system: '<span class="rk-ico rk-system" title="System"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></span>',
};

function iconForItem(item) {
  if (!item) return KIND_SVGS.file;
  if (item.kind === 'folder') return KIND_SVGS.folder;
  if (item.kind === 'app') return KIND_SVGS.app;
  if (item.kind === 'url') return KIND_SVGS.url;
  if (item.kind === 'calc') return KIND_SVGS.calc;
  if (item.kind === 'shell') return KIND_SVGS.shell;
  if (item.kind === 'process') return KIND_SVGS.process;
  if (item.kind === 'system') return KIND_SVGS.system;
  if (item.kind === 'file') {
    const target = `${item.path || ''} ${item.title || ''}`.toLowerCase();
    if (/\.pdf(\b|\s|$)/.test(target)) return KIND_SVGS.pdf;
    if (/\.(png|jpe?g|gif|webp|svg|bmp|ico|heic)(\b|\s|$)/.test(target)) return KIND_SVGS.image;
    if (/\.(mp3|wav|m4a|flac|ogg|aac|mp4|mkv|mov)(\b|\s|$)/.test(target)) return KIND_SVGS.audio;
  }
  return KIND_SVGS.file;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  if (!items.length) {
    resultsEl.classList.add('hidden');
    return;
  }
  resultsEl.classList.remove('hidden');
  resultsEl.innerHTML = items
    .map(
      (item, i) => `
      <div class="result-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
        <div class="result-kind">${iconForItem(item)}</div>
        <div class="result-text">
          <div class="result-title">${escapeHtml(item.title)}</div>
          <div class="result-sub">${escapeHtml(item.subtitle || '')}</div>
        </div>
      </div>`
    )
    .join('');

  const sel = resultsEl.querySelector('.result-item.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

async function runItem(item) {
  if (!item) return;
  await window.axess.executeSearchItem(item);
  input.value = '';
  items = [];
  render();
  window.axess.closeSearchWindow();
}

input.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  const q = input.value;
  debounceTimer = setTimeout(async () => {
    items = await window.axess.search(q.trim() ? q : '');
    selectedIdx = 0;
    render();
  }, q.trim() ? 70 : 10);
});

input.addEventListener('keydown', async (e) => {
  if (e.key === 'Escape') {
    input.value = '';
    items = [];
    render();
    window.axess.closeSearchWindow();
    return;
  }
  if (!items.length) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectedIdx = (selectedIdx + 1) % items.length;
    render();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectedIdx = (selectedIdx - 1 + items.length) % items.length;
    render();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    await runItem(items[selectedIdx]);
  }
});

resultsEl.addEventListener('click', async (e) => {
  const row = e.target.closest('.result-item');
  if (!row) return;
  await runItem(items[Number(row.dataset.idx)]);
});

function applySearchTheme(theme) {
  const norm = theme === 'glass' ? 'glass' : 'graphite';
  document.body.classList.remove('theme-glass', 'theme-graphite');
  document.body.classList.add(`theme-${norm}`);
}

window.axess.onThemeChange(applySearchTheme);

window.axess.onOpenSearch(async () => {
  input.value = '';
  const init = await window.axess.getInitialState();
  applySearchTheme(init.settings?.axTheme || 'graphite');
  esBadge.textContent = init.everythingActive ? 'Everything' : 'Indexed';
  esBadge.classList.toggle('active', init.everythingActive);
  items = await window.axess.search('');
  selectedIdx = 0;
  render();
  input.focus();
});

(async () => {
  const init = await window.axess.getInitialState();
  applySearchTheme(init.settings?.axTheme || 'graphite');
  esBadge.textContent = init.everythingActive ? 'Everything' : 'Indexed';
  esBadge.classList.toggle('active', init.everythingActive);
})();
