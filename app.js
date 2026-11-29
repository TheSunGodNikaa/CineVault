/* CineVault — movie catalog powered by the open Cinemeta API (Stremio ecosystem).
   Glass surfaces carry data-glass attributes; the LiquiGlass kernel in glass.js
   builds their four-layer anatomy (see styles.css for the material model). */
'use strict';

const BASE = 'https://v3-cinemeta.strem.io';
const YEAR = new Date().getFullYear();
const el = (id) => document.getElementById(id);
const dlg = el('detail');
const sheetBody = el('sheet-body');
const sheetScroller = () => el('sheet').querySelector('.lq-content') || el('sheet');

const GENRES = ['Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary',
  'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Mystery', 'Romance', 'Sci-Fi', 'Sport',
  'Thriller', 'War', 'Western'];

const PROVIDERS = [
  { name: 'Netflix', color: '#e50914', slug: 'netflix', url: (q) => `https://www.netflix.com/search?q=${encodeURIComponent(q)}` },
  { name: 'Prime Video', color: '#00a8e1', slug: 'primevideo', url: (q) => `https://www.primevideo.com/search?phrase=${encodeURIComponent(q)}` },
  { name: 'Disney+', color: '#3e8bff', slug: 'disneyplus', url: (q) => `https://www.disneyplus.com/search?q=${encodeURIComponent(q)}` },
  { name: 'Max', color: '#8a7dff', slug: 'max', url: (q) => `https://play.max.com/search?q=${encodeURIComponent(q)}` },
  { name: 'Hulu', color: '#1ce783', slug: 'hulu', url: (q) => `https://www.hulu.com/search?q=${encodeURIComponent(q)}` },
  { name: 'Apple TV', color: '#e8e8ed', slug: 'appletv', url: (q) => `https://tv.apple.com/us/search?term=${encodeURIComponent(q)}` },
  { name: 'Paramount+', color: '#3b8bff', slug: 'paramountplus', url: (q) => `https://www.paramountplus.com/search/?q=${encodeURIComponent(q)}` },
  { name: 'Tubi', color: '#fa4616', slug: 'tubi', url: (q) => `https://tubitv.com/search/${encodeURIComponent(q)}` },
];

const state = {
  cache: {},
  view: null,
  searchSeq: 0,
  topPromise: null,
};

const ICON = {
  star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9L12 2.6z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.4v13.2L19 12 8 5.4z"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.6" r="0.6" fill="currentColor" stroke="none"/></svg>',
  ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h6"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>',
};

/* ---------- helpers ---------- */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const up = (url, size) => (url ? url.replace(/\/(small|medium|large)\//, `/${size}/`) : '');
const genresOf = (m) => (m.genres || m.genre || []).filter(Boolean);
const trailerOf = (m) => m?.trailerStreams?.[0]?.ytId || m?.trailers?.[0]?.source || null;

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

async function api(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getCatalog(id, extras = {}) {
  const q = Object.entries(extras)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  const data = await api(`/catalog/movie/${id}${q ? `/${q}` : ''}.json`);
  return Array.isArray(data.metas) ? data.metas : [];
}

const getMeta = (id) => api(`/meta/movie/${encodeURIComponent(id)}.json`).then((d) => d.meta || null);

function getTop() {
  if (!state.topPromise) {
    state.topPromise = getCatalog('top').catch((err) => {
      state.topPromise = null;
      throw err;
    });
  }
  return state.topPromise;
}

function cacheList(list) {
  list.forEach((m) => { if (m && m.id) state.cache[m.id] = m; });
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((m) => {
    if (!m || !m.id || seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

/* ---------- templates ---------- */
function cardHTML(m) {
  const poster = up(m.poster, 'medium');
  const rating = m.imdbRating
    ? `<span class="rating">${ICON.star}${esc(m.imdbRating)}</span>` : '';
  const sub = [m.year, m.runtime].filter(Boolean).map(esc).join(' · ');
  return `<article class="card" data-id="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(m.name)}">
    <div class="poster">
      <div class="poster-fallback"><span>${esc(m.name)}</span></div>
      ${poster ? `<img src="${esc(poster)}" alt="" loading="lazy" decoding="async" onload="this.previousElementSibling.remove()" onerror="this.remove()">` : ''}
      ${rating}
      <div class="poster-fade"></div>
      <div class="poster-info">
        <div class="poster-title">${esc(m.name)}</div>
        <div class="poster-sub">${sub}</div>
      </div>
    </div>
  </article>`;
}

function rowHTML(key, title, items) {
  return `<section class="row" id="row-${key}">
    <div class="container">
      <div class="row-head">
        <h2>${title}</h2>
        <div class="row-ctrl">
          <button class="row-btn" data-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
          <button class="row-btn" data-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
        </div>
      </div>
      <div class="row-track">${items.map(cardHTML).join('')}</div>
    </div>
  </section>`;
}

function skeletonRow() {
  return `<section class="row"><div class="container">
    <div class="skel skel-title"></div>
    <div class="row-track">${'<div class="card"><div class="skel skel-card"></div></div>'.repeat(8)}</div>
  </div></section>`;
}

const skeletonCards = (n) => '<div class="skel skel-card"></div>'.repeat(n);

const emptyState = (term) => `<div class="empty-state">${ICON.film}
  <p>No movies found for “${esc(term)}”.<br>Try a different title or genre.</p></div>`;

const errorBlock = (msg = 'Something went wrong loading movies.') =>
  `<div class="error-state"><p>${msg}</p><button class="btn btn-wash" data-retry>Try again</button></div>`;

/* ---------- hero ---------- */
async function loadHero() {
  const hero = el('hero');
  hero.innerHTML = `<div class="hero-bg hero-bg-skel"></div><div class="hero-vignette"></div>`;
  try {
    const list = await getTop();
    cacheList(list);
    const pool = list.slice(0, 40).filter((m) => m.background);
    const rated = pool.filter((m) => parseFloat(m.imdbRating) >= 7);
    const pick = (rated.length ? rated : pool).slice()
      .sort((a, b) => (parseFloat(b.imdbRating) || 0) - (parseFloat(a.imdbRating) || 0))[0]
      || list[0];
    if (!pick) throw new Error('empty');
    renderHero(pick);
  } catch {
    hero.innerHTML = `<div class="container hero-inner">${errorBlock()}</div>`;
  }
}

function renderHero(m) {
  const genres = genresOf(m).slice(0, 3);
  const yt = trailerOf(m);
  const bg = up(m.background, 'large');
  const logo = up(m.logo, 'medium');
  el('hero').innerHTML = `
    <div class="hero-bg" data-backdrop-image style="background-image:url('${esc(bg)}')"></div>
    <div class="hero-vignette"></div>
    <div class="container hero-inner">
      <div class="hero-panel lq" data-glass data-radius="24" data-bezel="26" data-refraction="40" data-frost="0.45" data-blur="6" data-finish="prism" data-copy>
        <div class="hero-kicker"><span class="kicker-dot"></span>Featured today</div>
        ${logo
          ? `<img class="hero-logo" src="${esc(logo)}" alt="${esc(m.name)}" onerror="this.style.display='none';this.nextElementSibling.style.display='block'">
             <h1 class="hero-title" style="display:none">${esc(m.name)}</h1>`
          : `<h1 class="hero-title">${esc(m.name)}</h1>`}
        <div class="hero-meta">
          ${m.imdbRating ? `<span class="imdb-pill">${ICON.star}${esc(m.imdbRating)}</span>` : ''}
          ${m.year ? `<span class="meta-text">${esc(m.year)}</span>` : ''}
          ${m.runtime ? `<span class="meta-text">${esc(m.runtime)}</span>` : ''}
          ${genres.map((g) => `<span class="genre-chip">${esc(g)}</span>`).join('')}
        </div>
        <p class="hero-desc">${esc(m.description)}</p>
        <div class="hero-actions">
          <button class="btn btn-accent" data-id="${esc(m.id)}">${ICON.info} More info</button>
          ${yt ? `<button class="btn btn-wash" data-trailer="${esc(yt)}">${ICON.play} Trailer</button>` : ''}
        </div>
      </div>
    </div>`;
}

/* ---------- rows ---------- */
async function loadRows() {
  const browse = el('browse');
  browse.innerHTML = skeletonRow() + skeletonRow() + skeletonRow();

  const [topR, featR, yearR] = await Promise.allSettled([
    getTop(),
    getCatalog('imdbRating'),
    getCatalog('year', { genre: String(YEAR) }),
  ]);

  const popular = topR.status === 'fulfilled' ? topR.value : [];
  const featured = featR.status === 'fulfilled' ? featR.value : [];
  let newest = yearR.status === 'fulfilled' ? yearR.value : [];

  let page2 = [];
  try { page2 = await getCatalog('top', { skip: 50 }); } catch { /* optional */ }

  if (!popular.length && !featured.length && !newest.length) {
    browse.innerHTML = `<div class="container">${errorBlock()}</div>`;
    return;
  }

  if (!newest.length) {
    try { newest = await getCatalog('year', { genre: String(YEAR - 1) }); } catch { /* optional */ }
  }

  cacheList([...popular, ...featured, ...newest, ...page2]);

  const topRated = dedupe([...popular, ...page2])
    .filter((m) => parseFloat(m.imdbRating) >= 7.4)
    .sort((a, b) => parseFloat(b.imdbRating) - parseFloat(a.imdbRating))
    .slice(0, 60);

  browse.innerHTML = [
    rowHTML('popular', 'Popular now', popular),
    topRated.length ? rowHTML('top-rated', 'Top rated', topRated) : '',
    featured.length ? rowHTML('featured', 'Featured', featured) : '',
    newest.length ? rowHTML('new', 'New releases', newest) : '',
  ].filter(Boolean).join('');
}

/* ---------- genres ---------- */
function renderGenres() {
  el('genre-scroll').innerHTML =
    `<button class="chip active" data-genre="">All</button>` +
    GENRES.map((g) => `<button class="chip" data-genre="${g}">${g}</button>`).join('');
}

/* ---------- results / search ---------- */
function openResults(type, term, titleHTML) {
  state.view = { type, term, items: [], loading: false };
  el('hero').hidden = true;
  el('browse').hidden = true;
  el('results').hidden = false;
  document.body.classList.add('results-mode');
  el('results-title').innerHTML = titleHTML;
  el('results-count').textContent = '';
  const btn = el('load-more');
  btn.hidden = true;
  btn.disabled = false;
  btn.textContent = 'Load more';
  el('results-grid').innerHTML = skeletonCards(12);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showBrowse() {
  const wasResults = !el('results').hidden;
  state.searchSeq += 1;
  state.view = null;
  el('search').value = '';
  el('hero').hidden = false;
  el('browse').hidden = false;
  el('results').hidden = true;
  document.body.classList.remove('results-mode');
  document.querySelectorAll('.chip[data-genre]').forEach((c) =>
    c.classList.toggle('active', !c.dataset.genre));
  if (wasResults) window.scrollTo({ top: 0, behavior: 'instant' });
}

async function runSearch(q) {
  const seq = ++state.searchSeq;
  openResults('search', q, `Results for <span class="hl">“${esc(q)}”</span>`);
  try {
    const items = await getCatalog('top', { search: q });
    if (seq !== state.searchSeq || !state.view) return;
    state.view.items = items;
    cacheList(items);
    el('results-count').textContent = `${items.length} title${items.length === 1 ? '' : 's'}`;
    el('results-grid').innerHTML = items.length ? items.map(cardHTML).join('') : emptyState(q);
    el('load-more').hidden = true; /* search returns a single page */
  } catch {
    if (seq !== state.searchSeq) return;
    el('results-grid').innerHTML = errorBlock('Search is unavailable right now.');
  }
}

async function selectGenre(g) {
  document.querySelectorAll('.chip[data-genre]').forEach((c) =>
    c.classList.toggle('active', (c.dataset.genre || '') === g));
  if (!g) { showBrowse(); return; }

  const seq = ++state.searchSeq;
  openResults('genre', g, `${esc(g)} <span class="hl">movies</span>`);
  try {
    const items = await getCatalog('top', { genre: g });
    if (seq !== state.searchSeq || !state.view) return;
    state.view.items = items;
    cacheList(items);
    el('results-count').textContent = `${items.length}${items.length >= 50 ? '+' : ''} titles`;
    el('results-grid').innerHTML = items.length ? items.map(cardHTML).join('') : emptyState(g);
    el('load-more').hidden = items.length < 50;
  } catch {
    if (seq !== state.searchSeq) return;
    el('results-grid').innerHTML = errorBlock('Could not load this genre.');
  }
}

async function loadMore() {
  const v = state.view;
  if (!v || v.loading) return;
  v.loading = true;
  const btn = el('load-more');
  btn.disabled = true;
  btn.textContent = 'Loading…';
  try {
    const extras = v.type === 'genre'
      ? { genre: v.term, skip: v.items.length }
      : { search: v.term, skip: v.items.length };
    const more = await getCatalog('top', extras);
    v.items = v.items.concat(more);
    cacheList(more);
    el('results-grid').insertAdjacentHTML('beforeend', more.map(cardHTML).join(''));
    el('results-count').textContent = `${v.items.length} titles`;
    if (more.length < 50) btn.hidden = true;
  } catch { /* leave button so the user can retry */ }
  finally {
    v.loading = false;
    btn.disabled = false;
    btn.textContent = 'Load more';
  }
}

/* ---------- detail sheet ---------- */

/* Animated close: native dialog dismissal is instant, so play the exit
   first (transform only — see styles.css) and close when it ends. */
function closeDetail() {
  if (!dlg.open || dlg.classList.contains('closing')) return;
  const sheet = el('sheet');
  let timer = 0;
  const finish = () => {
    clearTimeout(timer);
    sheet.removeEventListener('animationend', onEnd);
    dlg.classList.remove('closing');
    dlg.close();
  };
  const onEnd = (e) => { if (e.target === sheet) finish(); };
  sheet.addEventListener('animationend', onEnd);
  timer = setTimeout(finish, 420); /* safety if the event never fires */
  dlg.classList.add('closing');
}

async function openDetail(id) {
  if (!id || dlg.open) return;
  const cached = state.cache[id] || null;
  sheetBody.innerHTML = `<div class="sheet-loading"><span class="spinner"></span><p>Loading details…</p></div>`;
  dlg.showModal();
  document.body.classList.add('lock');
  sheetScroller().scrollTop = 0;

  let m = null;
  try { m = await getMeta(id); } catch { /* fall back to catalog data */ }
  if (!dlg.open) return;
  if (!m) m = cached;
  if (!m) {
    sheetBody.innerHTML = `<div class="sheet-loading"><p>Could not load this title.</p></div>`;
    return;
  }
  cacheList([m]);
  renderSheet(m);
  sheetScroller().scrollTop = 0;
}

function renderSheet(m) {
  const poster = up(m.poster, 'large');
  const bg = up(m.background, 'large') || poster;
  const genres = genresOf(m);
  const yt = trailerOf(m);

  const facts = [
    m.director?.length && ['Director', m.director.join(', ')],
    m.writer?.length && ['Writers', m.writer.slice(0, 3).join(', ')],
    m.cast?.length && ['Cast', m.cast.slice(0, 6).join(', ')],
    m.awards && ['Awards', m.awards],
    m.country && ['Country', m.country],
  ].filter(Boolean);

  sheetBody.innerHTML = `
    <div class="sheet-hero" style="background-image:url('${esc(bg)}')"></div>
    <div class="sheet-content">
      <div class="sheet-poster">${poster ? `<img src="${esc(poster)}" alt="${esc(m.name)} poster">` : ''}</div>
      <div class="sheet-main">
        <h2 class="sheet-title">${esc(m.name)}</h2>
        <div class="sheet-meta">
          ${m.imdbRating
            ? `<span class="imdb-pill">${ICON.star} IMDb ${esc(m.imdbRating)}</span>`
            : `<span class="imdb-pill neutral">No IMDb rating</span>`}
          ${m.year ? `<span class="meta-text">${esc(m.year)}</span>` : ''}
          ${m.runtime ? `<span class="meta-text">${esc(m.runtime)}</span>` : ''}
          ${m.released ? `<span class="meta-text">${esc(fmtDate(m.released))}</span>` : ''}
        </div>
        ${genres.length ? `<div class="sheet-genres">${genres.map((g) => `<span class="genre-chip">${esc(g)}</span>`).join('')}</div>` : ''}
        <p class="sheet-plot">${esc(m.description) || 'No synopsis available.'}</p>
        ${facts.length ? `<dl class="facts">${facts.map(([k, v]) =>
          `<div class="fact"><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
        <div class="sheet-actions">
          ${yt ? `<button class="btn btn-accent" data-trailer="${esc(yt)}">${ICON.play} Watch trailer</button>` : ''}
          ${m.imdb_id ? `<a class="btn btn-wash" href="https://www.imdb.com/title/${esc(m.imdb_id)}/" target="_blank" rel="noopener">IMDb page ${ICON.ext}</a>` : ''}
        </div>
      </div>
    </div>
    ${watchHTML(m)}`;
}

function watchHTML(m) {
  const title = m.name || '';
  const justwatch = `https://www.justwatch.com/us/search?q=${encodeURIComponent(title)}`;
  const tmdb = m.moviedb_id
    ? `https://www.themoviedb.org/movie/${encodeURIComponent(m.moviedb_id)}/watch?locale=US` : '';
  const providers = PROVIDERS.map((p) => `<a class="provider" href="${p.url(title)}" target="_blank" rel="noopener" title="Search ${p.name} for this movie">
    <span class="provider-dot" style="--c:${p.color}" hidden></span>
    <img class="provider-logo" src="https://cdn.simpleicons.org/${p.slug}/${p.color.slice(1)}" alt="" width="18" height="18" loading="lazy" decoding="async" onerror="this.previousElementSibling.hidden = false; this.remove()">
    <span>${p.name}</span></a>`).join('');

  return `<section class="sheet-watch">
    <div class="watch-panel">
      <div class="watch-eyebrow">Where to watch</div>
      <p class="watch-sub">US streaming links — each opens that service's search</p>
      <div class="providers">${providers}</div>
      <div class="watch-cta">
        <a class="btn btn-accent" href="${justwatch}" target="_blank" rel="noopener">Check availability on JustWatch ${ICON.ext}</a>
        ${tmdb ? `<a class="btn btn-wash" href="${tmdb}" target="_blank" rel="noopener">TMDB watch page ${ICON.ext}</a>` : ''}
      </div>
    </div>
  </section>`;
}

/* ---------- events ---------- */
function goRow(key) {
  showBrowse();
  setTimeout(() => {
    const row = el(`row-${key}`);
    if (row) row.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 80);
}

function wireEvents() {
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip[data-genre]');
    if (chip) { selectGenre(chip.dataset.genre || ''); return; }

    const nav = e.target.closest('[data-nav]');
    if (nav) {
      e.preventDefault();
      const key = nav.dataset.nav;
      if (key === 'home') {
        showBrowse();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else goRow(key);
      return;
    }

    const rowBtn = e.target.closest('.row-btn');
    if (rowBtn) {
      const track = rowBtn.closest('.row').querySelector('.row-track');
      track.scrollBy({ left: Number(rowBtn.dataset.dir) * track.clientWidth * 0.8, behavior: 'smooth' });
      return;
    }

    const trailerBtn = e.target.closest('[data-trailer]');
    if (trailerBtn) {
      window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(trailerBtn.dataset.trailer)}`, '_blank', 'noopener');
      return;
    }

    const idEl = e.target.closest('[data-id]');
    if (idEl) { openDetail(idEl.dataset.id); return; }

    if (e.target.closest('[data-retry]')) location.reload();
  });

  document.addEventListener('keydown', (e) => {
    const input = el('search');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      input.focus();
      input.select();
      return;
    }
    if (e.key === '/' && document.activeElement !== input) {
      e.preventDefault();
      input.focus();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement?.classList?.contains('card')) {
      e.preventDefault();
      openDetail(document.activeElement.dataset.id);
    }
  });
}

function wireSearch() {
  const input = el('search');
  let timer;
  input.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(timer);
    if (!q) { showBrowse(); return; }
    timer = setTimeout(() => runSearch(q), 320);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      input.blur();
      showBrowse();
    }
  });
}

/* ---------- init ---------- */
function init() {
  renderGenres();
  wireSearch();
  wireEvents();

  el('load-more').addEventListener('click', loadMore);
  el('sheet-close').addEventListener('click', closeDetail);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDetail(); });
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeDetail(); });
  dlg.addEventListener('close', () => document.body.classList.remove('lock'));

  loadHero();
  loadRows();
}

init();
