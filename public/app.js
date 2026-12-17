const DEFAULT_REPO = 'icestar01/ref-hub';
const LS_OVERRIDES = 'refhub_overrides_v1';
const LS_CUSTOM = 'refhub_custom_v1';
const LS_SETTINGS = 'refhub_settings_v1';

const state = {
  raw: null,
  items: [],
  filter: { mode: 'all', group: null, category: null, tag: null },
  view: 'card',
  sort: 'popular',
  q: '',
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function fmtNum(n) {
  if (!n) return '';
  return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
}
function toast(msg) {
  document.getElementById('toastText').textContent = msg;
  document.getElementById('toastBar').classList.remove('hidden');
  clearTimeout(window._toastT);
  window._toastT = setTimeout(() => document.getElementById('toastBar').classList.add('hidden'), 4000);
}
function getOverrides() { try { return JSON.parse(localStorage.getItem(LS_OVERRIDES) || '{}'); } catch { return {}; } }
function setOverrides(o) { localStorage.setItem(LS_OVERRIDES, JSON.stringify(o)); }
function getCustom() { try { return JSON.parse(localStorage.getItem(LS_CUSTOM) || '[]'); } catch { return []; } }
function setCustom(a) { localStorage.setItem(LS_CUSTOM, JSON.stringify(a)); }
function getSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
    return { repo: s.repo || DEFAULT_REPO, token: s.token || '' };
  } catch { return { repo: DEFAULT_REPO, token: '' }; }
}

function catMap() {
  const m = {};
  (state.raw?.categories || []).forEach(c => (m[c.id] = c));
  return m;
}

async function boot() {
  try {
    const res = await fetch('/data.json?t=' + Date.now());
    state.raw = await res.json();
    mergeAndRender();
  } catch (e) {
    toast('데이터를 불러오지 못했습니다: ' + e.message);
  }
}

function mergeAndRender() {
  const ov = getOverrides();
  const custom = getCustom();
  const byUrl = new Map();

  (state.raw.items || []).forEach(it => {
    const o = ov[it.url] || {};
    if (o.deleted) return;
    byUrl.set(it.url, { ...it, ...o });
  });
  custom.forEach(it => {
    const o = ov[it.url] || {};
    if (o.deleted) return;
    if (!byUrl.has(it.url)) byUrl.set(it.url, { ...it, ...o });
  });

  state.items = Array.from(byUrl.values());
  const updated = state.raw.generated_at ? new Date(state.raw.generated_at).toLocaleString('ko-KR') : '';
  document.getElementById('headerStats').textContent =
    `총 ${state.items.length}개 · 마지막 자동수집: ${updated}`;

  populateSelects();
  renderSidebar();
  renderItems();
}

function populateSelects() {
  const cats = state.raw?.categories || [];
  const opts = cats.map(c => `<option value="${c.id}">${c.icon} ${esc(c.name)}</option>`).join('');
  document.getElementById('bulkCategory').innerHTML = opts;
  document.getElementById('editCategory').innerHTML = opts;
}

function renderSidebar() {
  const f = state.filter;
  const allCnt = state.items.length;
  const favCnt = state.items.filter(x => x.is_favorite).length;
  const mineCnt = state.items.filter(x => x.is_mine).length;
  document.getElementById('count-all').textContent = allCnt;
  document.getElementById('count-fav').textContent = favCnt;
  document.getElementById('count-mine').textContent = mineCnt;

  const setNav = (id, active, cls) => {
    document.getElementById(id).className = active
      ? `nav-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition ${cls}`
      : 'nav-btn w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-slate-300 hover:bg-slate-800/70 transition';
  };
  setNav('nav-all', f.mode === 'all' && !f.group && !f.category, 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30');
  setNav('nav-favorite', f.mode === 'favorite', 'bg-amber-500/15 text-amber-300 border border-amber-500/30');
  setNav('nav-mine', f.mode === 'mine', 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30');

  const counts = {};
  state.items.forEach(i => (counts[i.category] = (counts[i.category] || 0) + 1));

  document.getElementById('categoryTree').innerHTML = (state.raw.groups || []).map(g => {
    const gCats = (state.raw.categories || []).filter(c => c.group === g.id);
    const gTotal = gCats.reduce((acc, c) => acc + (counts[c.id] || 0), 0);
    const gActive = f.group === g.id && !f.category;
    return `
      <div class="space-y-1">
        <button onclick="selectFilter({mode:'group', group:'${g.id}'})"
          class="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] font-bold tracking-wide transition ${gActive ? 'bg-indigo-600/20 text-indigo-300' : 'text-slate-400 hover:text-white hover:bg-slate-800/50'}">
          <span>${g.icon} ${esc(g.name)}</span><span class="text-[10px] opacity-75">${gTotal}</span>
        </button>
        <div class="space-y-0.5">
          ${gCats.map(c => {
            const active = f.category === c.id;
            return `<button onclick="selectFilter({mode:'cat', group:'${g.id}', category:'${c.id}'})"
              class="w-full flex items-center justify-between pl-5 pr-2.5 py-1.5 rounded-lg text-xs transition ${active ? 'bg-indigo-600/25 text-white font-semibold border border-indigo-500/30' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'}">
              <span class="truncate">${c.icon} ${esc(c.name)}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded-md ${active ? 'bg-indigo-500/30 text-indigo-200' : 'bg-slate-800/80 text-slate-500'}">${counts[c.id] || 0}</span>
            </button>`;
          }).join('')}
        </div>
      </div>`;
  }).join('');

  const tagFreq = {};
  state.items.forEach(i => (i.tags || []).forEach(t => (tagFreq[t] = (tagFreq[t] || 0) + 1)));
  const topTags = Object.entries(tagFreq).sort((a, b) => b[1] - a[1]).slice(0, 16);
  document.getElementById('tagCloud').innerHTML = topTags.map(([t, cnt]) => {
    const active = f.tag === t;
    return `<button onclick="selectTag('${esc(t)}')" class="px-2 py-1 rounded-lg text-[11px] transition ${active ? 'bg-indigo-600 text-white font-semibold' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}">#${esc(t)} <span class="opacity-60">${cnt}</span></button>`;
  }).join('');
}

function selectFilter(next) {
  state.filter = { mode: next.mode || 'all', group: next.group || null, category: next.category || null, tag: state.filter.tag };
  const cm = catMap();
  const h = document.getElementById('currentHeading');
  if (state.filter.category && cm[state.filter.category]) h.textContent = `${cm[state.filter.category].icon} ${cm[state.filter.category].name}`;
  else if (state.filter.group) {
    const g = (state.raw.groups || []).find(x => x.id === state.filter.group);
    h.textContent = g ? `${g.icon} ${g.name} (대분류 전체)` : '카테고리';
  } else if (state.filter.mode === 'favorite') h.textContent = '⭐ 즐겨찾기';
  else if (state.filter.mode === 'mine') h.textContent = '📌 내 링크 (엑셀·직접등록)';
  else h.textContent = '🌐 전체 레퍼런스';
  renderSidebar();
  renderItems();
}

function selectTag(tag) {
  state.filter.tag = state.filter.tag === tag ? null : tag;
  const bar = document.getElementById('activeTagBar');
  if (state.filter.tag) {
    document.getElementById('activeTagLabel').textContent = '#' + state.filter.tag;
    bar.classList.remove('hidden');
  } else bar.classList.add('hidden');
  renderSidebar();
  renderItems();
}
function clearTag() { selectTag(state.filter.tag); }

function setView(v) {
  state.view = v;
  document.getElementById('viewCardBtn').className = v === 'card' ? 'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-white' : 'px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white';
  document.getElementById('viewListBtn').className = v === 'list' ? 'px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-white' : 'px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white';
  renderItems();
}

function getFilteredItems() {
  const f = state.filter;
  const q = state.q.trim().toLowerCase();
  const cm = catMap();
  let list = state.items.filter(i => {
    if (f.mode === 'favorite' && !i.is_favorite) return false;
    if (f.mode === 'mine' && !i.is_mine) return false;
    if (f.category && i.category !== f.category) return false;
    if (f.group && !f.category && cm[i.category]?.group !== f.group) return false;
    if (f.tag && !(i.tags || []).includes(f.tag)) return false;
    if (q) {
      const hay = `${i.title} ${i.description} ${i.url} ${i.memo} ${(i.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.sort === 'popular') {
    list.sort((a, b) => (b.is_favorite ? 1 : 0) - (a.is_favorite ? 1 : 0) || (b.stars || 0) - (a.stars || 0));
  } else if (state.sort === 'latest') {
    list.sort((a, b) => String(b.published_at || b.updated_at || '').localeCompare(String(a.published_at || a.updated_at || '')));
  } else if (state.sort === 'title') {
    list.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
  }
  return list;
}

function renderItems() {
  const list = getFilteredItems();
  window._visible = list;
  const container = document.getElementById('itemsContainer');
  const empty = document.getElementById('emptyState');
  const cm = catMap();
  document.getElementById('currentSub').textContent = `현재 ${list.length}개의 레퍼런스가 표시되고 있습니다.`;

  if (!list.length) {
    container.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  if (state.view === 'list') {
    container.className = 'space-y-2.5';
    container.innerHTML = list.map((item, idx) => {
      const cat = cm[item.category] || { icon: '📦', name: item.category };
      const host = (() => { try { return new URL(item.url).hostname.replace('www.', ''); } catch { return ''; } })();
      return `
        <div class="bg-[#0f1626] border border-slate-800/90 hover:border-indigo-500/50 rounded-xl p-3 flex items-center gap-3.5 transition">
          ${item.thumbnail ? `<img src="${esc(item.thumbnail)}" loading="lazy" onerror="this.style.display='none'" class="w-20 h-14 object-cover rounded-lg bg-slate-900 shrink-0 hidden sm:block" />` : ''}
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 rounded-md bg-slate-800 text-[10px] font-semibold text-slate-200">${cat.icon} ${esc(cat.name)}</span>
              <a href="${esc(item.url)}" target="_blank" rel="noopener" class="font-semibold text-sm text-white hover:text-indigo-400 truncate">${esc(item.title)}</a>
              ${item.stars ? `<span class="text-[11px] text-amber-300 font-semibold">⭐ ${fmtNum(item.stars)}</span>` : ''}
            </div>
            <p class="text-xs text-slate-400 truncate mt-0.5">${esc(item.description || item.url)}</p>
            ${item.memo ? `<p class="text-[11px] text-amber-300 mt-0.5">📝 ${esc(item.memo)}</p>` : ''}
          </div>
          <div class="flex items-center gap-2 shrink-0 text-xs">
            <span class="hidden md:inline text-[11px] text-slate-500">${esc(host)}</span>
            <button onclick="copyForAI(${idx})" class="px-2 py-1 rounded-lg bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 text-[11px]">📋 AI용</button>
            <button onclick="toggleFav(${idx})">${item.is_favorite ? '⭐' : '☆'}</button>
            <button onclick="openEdit(${idx})" class="text-slate-400 hover:text-white">✏️</button>
          </div>
        </div>`;
    }).join('');
    return;
  }

  container.className = 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5';
  container.innerHTML = list.map((item, idx) => {
    const cat = cm[item.category] || { icon: '📦', name: item.category };
    const host = (() => { try { return new URL(item.url).hostname.replace('www.', ''); } catch { return ''; } })();
    const isHot = (item.stars || 0) >= 1000;
    const thumb = item.thumbnail
      ? `<img src="${esc(item.thumbnail)}" loading="lazy" alt="" onerror="this.parentElement.innerHTML='<div class=\\'w-full h-44 bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950 flex flex-col items-center justify-center gap-1 text-slate-500\\'><span class=\\'text-3xl\\'>${cat.icon}</span><span class=\\'text-[11px]\\'>${esc(host)}</span></div>'" class="w-full h-44 object-cover bg-slate-900" />`
      : `<div class="w-full h-44 bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950 flex flex-col items-center justify-center gap-1.5 text-slate-400"><span class="text-3xl">${cat.icon}</span><span class="text-[11px] opacity-70">${esc(host)}</span></div>`;

    return `
      <article class="card-hover bg-[#0f1626] border border-slate-800/90 rounded-2xl overflow-hidden flex flex-col">
        <div class="relative">
          <a href="${esc(item.url)}" target="_blank" rel="noopener" class="block overflow-hidden bg-slate-900">${thumb}</a>
          <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-950/85 text-white border border-slate-700/80 backdrop-blur-sm">${cat.icon} ${esc(cat.name)}</span>
            ${isHot ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/90 text-white shadow">🔥 인기</span>` : ''}
          </div>
          <button onclick="toggleFav(${idx})" class="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-slate-950/80 hover:bg-slate-900 border border-slate-700/80 flex items-center justify-center text-xs">${item.is_favorite ? '⭐' : '☆'}</button>
          ${item.stars ? `<div class="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-slate-950/85 border border-amber-500/40 text-amber-300 text-[11px] font-semibold">⭐ ${fmtNum(item.stars)}</div>` : ''}
        </div>
        <div class="p-4 flex-1 flex flex-col">
          <div class="flex items-start gap-2 mb-1.5">
            ${item.favicon ? `<img src="${esc(item.favicon)}" class="w-4 h-4 rounded mt-0.5 shrink-0" onerror="this.style.display='none'" />` : ''}
            <a href="${esc(item.url)}" target="_blank" rel="noopener" class="font-semibold text-sm text-white hover:text-indigo-400 transition line-clamp-2 leading-snug">${esc(item.title)}</a>
          </div>
          <p class="text-xs text-slate-400 line-clamp-2 leading-relaxed mb-2.5">${esc(item.description || item.url)}</p>
          ${item.memo ? `<div onclick="openEdit(${idx})" class="cursor-pointer text-xs bg-amber-500/10 hover:bg-amber-500/15 border border-amber-500/30 text-amber-200 rounded-xl px-2.5 py-1.5 mb-2.5">📝 ${esc(item.memo)}</div>` : ''}
          <div class="flex flex-wrap gap-1 mt-auto pt-1">
            ${item.language ? `<span class="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 border border-indigo-500/25 text-[10px] font-medium">${esc(item.language)}</span>` : ''}
            ${(item.tags || []).slice(0, 4).map(t => `<button onclick="selectTag('${esc(t)}')" class="px-2 py-0.5 rounded-md bg-slate-800/90 hover:bg-slate-700 text-slate-300 text-[10px]">#${esc(t)}</button>`).join('')}
          </div>
          <div class="flex items-center justify-between mt-3 pt-2.5 border-t border-slate-800/80 text-[11px] text-slate-500">
            <span class="truncate max-w-[100px]">${esc(host || item.source_name)}</span>
            <div class="flex items-center gap-2 shrink-0">
              <button onclick="openPreview(${idx})" class="text-emerald-400 hover:text-emerald-300 font-medium">🔍 크게보기</button>
              <button onclick="copyForAI(${idx})" class="text-indigo-400 hover:text-indigo-300 font-medium">📋 AI용</button>
              <button onclick="openEdit(${idx})" class="hover:text-white">✏️</button>
            </div>
          </div>
        </div>
      </article>`;
  }).join('');
}

// ---------- Actions ----------

function toggleFav(idx) {
  const item = window._visible[idx];
  const ov = getOverrides();
  ov[item.url] = { ...(ov[item.url] || {}), is_favorite: !item.is_favorite };
  setOverrides(ov);
  mergeAndRender();
}

function copyForAI(idx) {
  const item = window._visible[idx];
  const txt = `[${item.title}]\nURL: ${item.url}\n설명: ${item.description || '없음'}${item.memo ? '\n내 메모: ' + item.memo : ''}\n\n이 링크의 정보를 찾아서 분석/작업해줘.`;
  navigator.clipboard.writeText(txt).then(() => toast('📋 AI에게 바로 붙여넣을 수 있도록 링크와 정보가 복사되었습니다!'));
}

let _pvItem = null;
let _pvLive = false;
function openPreview(idx) {
  const item = window._visible[idx];
  _pvItem = item;
  _pvLive = false;
  document.getElementById('pvTitle').textContent = item.title || item.url;
  document.getElementById('pvUrl').textContent = item.url;
  document.getElementById('pvOpenLink').href = item.url;
  document.getElementById('pvCopyAi').onclick = () => copyForAI(idx);
  const hiResThumb = item.thumbnail || `https://image.thum.io/get/width/1200/crop/750/noanimate/${item.url}`;
  document.getElementById('pvImg').src = hiResThumb;
  document.getElementById('pvDesc').textContent = item.description || '설명이 없습니다.';
  const memoEl = document.getElementById('pvMemo');
  if (item.memo) { memoEl.textContent = '📝 ' + item.memo; memoEl.classList.remove('hidden'); }
  else memoEl.classList.add('hidden');
  document.getElementById('pvTags').innerHTML = (item.tags || []).map(t => `<span class="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">#${esc(t)}</span>`).join('');
  document.getElementById('pvImageWrap').classList.remove('hidden');
  document.getElementById('pvIframeWrap').classList.add('hidden');
  document.getElementById('pvIframe').src = '';
  document.getElementById('pvToggleLive').textContent = '🌐 라이브 창으로 보기';
  document.getElementById('previewModal').classList.remove('hidden');
}
function toggleLiveIframe() {
  if (!_pvItem) return;
  _pvLive = !_pvLive;
  document.getElementById('pvImageWrap').classList.toggle('hidden', _pvLive);
  document.getElementById('pvIframeWrap').classList.toggle('hidden', !_pvLive);
  document.getElementById('pvIframe').src = _pvLive ? _pvItem.url : '';
  document.getElementById('pvToggleLive').textContent = _pvLive ? '🖼️ 대표 이미지로 보기' : '🌐 라이브 창으로 보기';
}

function openEdit(idx) {
  const item = window._visible[idx];
  document.getElementById('editUrl').value = item.url;
  document.getElementById('editCategory').value = item.category || 'etc';
  document.getElementById('editMemo').value = item.memo || '';
  document.getElementById('editModal').classList.remove('hidden');
}
function saveEdit() {
  const url = document.getElementById('editUrl').value;
  const ov = getOverrides();
  ov[url] = {
    ...(ov[url] || {}),
    category: document.getElementById('editCategory').value,
    memo: document.getElementById('editMemo').value.trim(),
  };
  setOverrides(ov);
  closeModal('editModal');
  mergeAndRender();
  toast('✅ 저장되었습니다.');
}

function addLocalLink(url, category = 'etc', memo = '') {
  if (!url.startsWith('http://') && !url.startsWith('https://')) url = 'https://' + url;
  const host = (() => { try { return new URL(url).hostname; } catch { return ''; } })();
  const custom = getCustom();
  custom.unshift({
    url,
    title: url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''),
    description: memo || '직접 추가한 링크',
    category,
    tags: ['직접등록'],
    source_name: '내 추가 링크',
    thumbnail: `https://image.thum.io/get/width/640/crop/400/noanimate/${url}`,
    favicon: host ? `https://www.google.com/s2/favicons?domain=${host}&sz=64` : '',
    stars: 0,
    language: '',
    memo,
    is_favorite: false,
    is_mine: true,
    updated_at: new Date().toISOString(),
  });
  setCustom(custom);
}

document.getElementById('quickAddForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('quickUrlInput');
  const url = input.value.trim();
  if (!url) return;
  addLocalLink(url, state.filter.category || 'etc', '');
  input.value = '';
  mergeAndRender();
  toast('✅ 링크가 내 목록에 추가되었습니다!');
});

function openBulkModal() {
  const { repo } = getSettings();
  document.getElementById('editMyLinksGh').href = `https://github.com/${repo}/edit/main/data/my_links.json`;
  document.getElementById('bulkModal').classList.remove('hidden');
}

function submitBulkAdd() {
  const raw = document.getElementById('bulkText').value;
  const cat = document.getElementById('bulkCategory').value;
  let cnt = 0;
  raw.split(/\r?\n/).forEach(line => {
    const m = line.match(/https?:\/\/[^\s\t"'<>]+/);
    if (!m) return;
    const url = m[0].replace(/[.,);]+$/, '');
    const memo = line.replace(m[0], '').replace(/^[\s\t\-|]+|[\s\t\-|]+$/g, '');
    addLocalLink(url, cat, memo);
    cnt++;
  });
  document.getElementById('bulkText').value = '';
  closeModal('bulkModal');
  mergeAndRender();
  toast(`✅ ${cnt}개 링크가 등록되었습니다!`);
}

function openCrawlModal() {
  const { repo } = getSettings();
  document.getElementById('actionsPageLink').href = `https://github.com/${repo}/actions/workflows/crawl.yml`;
  document.getElementById('sourceStatusList').innerHTML = (state.raw?.sources || []).map(s => `
    <div class="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
      <span class="text-slate-200 truncate">${esc(s.name)}</span>
      <span class="${s.ok ? 'text-emerald-400' : 'text-rose-400'} shrink-0 ml-2">${s.ok ? `✅ ${s.count}건` : '⚠️ 오류'}</span>
    </div>`).join('');
  document.getElementById('crawlModal').classList.remove('hidden');
}

async function triggerGithubWorkflow() {
  const { repo, token } = getSettings();
  if (!token) {
    window.open(`https://github.com/${repo}/actions/workflows/crawl.yml`, '_blank');
    toast('GitHub Actions 페이지를 열었습니다. 「Run workflow」 버튼을 누르면 1분 내로 자동 반영됩니다!');
    return;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/crawl.yml/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.ok) {
      closeModal('crawlModal');
      toast('⚡ GitHub Actions 크롤링이 시작되었습니다! 약 1분 뒤 새로고침하면 최신 자료가 반영됩니다.');
    } else {
      throw new Error('HTTP ' + res.status);
    }
  } catch (e) {
    toast('실행 실패: ' + e.message + ' (토큰 권한 확인 필요)');
  }
}

function openSettingsModal() {
  const s = getSettings();
  document.getElementById('ghRepoInput').value = s.repo;
  document.getElementById('ghTokenInput').value = s.token;
  document.getElementById('settingsModal').classList.remove('hidden');
}
function saveSettings() {
  localStorage.setItem(LS_SETTINGS, JSON.stringify({
    repo: document.getElementById('ghRepoInput').value.trim() || DEFAULT_REPO,
    token: document.getElementById('ghTokenInput').value.trim(),
  }));
  closeModal('settingsModal');
  toast('✅ GitHub 연동 설정이 저장되었습니다.');
}
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

document.getElementById('searchInput').addEventListener('input', (e) => { state.q = e.target.value; renderItems(); });
document.getElementById('sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; renderItems(); });

boot();
