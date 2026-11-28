const input = document.getElementById('searchInput');
const resultsEl = document.getElementById('results');
const esBadge = document.getElementById('esBadge');

let items = [];
let selectedIdx = 0;
let debounceTimer = null;

const KIND_ICONS = {
  app: '🚀',
  file: '📄',
  folder: '📁',
  calc: '🧮',
  shell: '💻',
  process: '⚡',
  system: '⚙️',
  url: '🌐',
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  if (!items.length || !input.value.trim()) {
    resultsEl.classList.add('hidden');
    return;
  }
  resultsEl.classList.remove('hidden');
  resultsEl.innerHTML = items
    .map(
      (item, i) => `
      <div class="result-item ${i === selectedIdx ? 'selected' : ''}" data-idx="${i}">
        <div class="result-kind">${KIND_ICONS[item.kind] || '🔎'}</div>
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
  if (!q.trim()) {
    items = [];
    render();
    return;
  }
  debounceTimer = setTimeout(async () => {
    items = await window.axess.search(q);
    selectedIdx = 0;
    render();
  }, 70);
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

window.axess.onOpenSearch(() => {
  input.value = '';
  items = [];
  render();
  input.focus();
});

(async () => {
  const init = await window.axess.getInitialState();
  esBadge.textContent = init.everythingActive ? 'Everything' : 'Indexed';
  esBadge.classList.toggle('active', init.everythingActive);
})();
