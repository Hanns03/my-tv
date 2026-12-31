/* My TV: where am I up to? Data stays on this device (localStorage). */
'use strict';
const VERSION = '1.3.0';
const KEY = 'my-tv-db';
const API = 'https://api.tvmaze.com';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nowISO = () => new Date().toISOString();
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = d => `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : ''}`;
const fmtYmd = s => { const [y, m, d] = s.split('-').map(Number); return fmtDate(new Date(y, m - 1, d)); };
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/* ================= data =================
   item: { id, type: 'series' | 'movie', title, mins (movie), time (seconds), touched, updated, archived, archivedAt, deleted,
           mazeId, img, imgS, status, fetched, fresh, order (place in its list), wish (true = To Watch), about, info, eps: [{ s, n, t, m, d }], pos (index into eps; eps.length = finished), skip: ['s-n'] } */
const httpsPic = u => typeof u === 'string' && /^https:\/\/(static\.tvmaze\.com|image\.tmdb\.org)\/[\w./-]+$/.test(u) ? u : '';
let db = load();
function blank() { return { items: [], settings: { theme: 'dark' }, lastBackup: null }; }
function load() {
  const raw = localStorage.getItem(KEY);
  try { const d = JSON.parse(raw); if (d) return { items: (d.items || []).map(clean).filter(Boolean), settings: Object.assign(blank().settings, d.settings), lastBackup: d.lastBackup || null }; }
  catch (e) { try { localStorage.setItem(KEY + '-unreadable', raw); } catch (e2) {} } // never lose a list that won't open
  return blank();
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); return true; }
  catch (e) { toast('This phone would not save that. Make a backup from the More page.'); return false; }
}
/* Make any stored or restored item safe and complete. */
function clean(x) {
  if (!x || typeof x !== 'object' || !x.id) return null;
  const it = { id: String(x.id), type: x.type === 'movie' ? 'movie' : 'series', title: String(x.title || 'Untitled').slice(0, 200), time: int(x.time, 0, 359999) || 0,
    touched: String(x.touched || ''), updated: String(x.updated || ''), archived: !!x.archived, archivedAt: String(x.archivedAt || ''), deleted: !!x.deleted,
    wish: !!x.wish, order: Number.isFinite(x.order) ? x.order : null, about: String(x.about || '').slice(0, 1500), info: String(x.info || '').slice(0, 120) };
  if (it.type === 'movie') { it.mins = int(x.mins, 1, 5999); it.done = !!x.done; it.tmdbId = int(x.tmdbId, 1, 1e9); it.img = httpsPic(x.img); it.imgS = httpsPic(x.imgS); return it; }
  it.eps = (Array.isArray(x.eps) ? x.eps : []).map(e => ({ s: int(e.s, 0, 9999) ?? 1, n: int(e.n, 0, 9999) ?? 1, t: String(e.t || ''), m: int(e.m, 1, 5999), d: /^\d{4}-\d\d-\d\d$/.test(e.d) ? e.d : '' }));
  if (!it.eps.length) it.eps = [{ s: 1, n: 1, t: '', m: null, d: '' }];
  it.pos = int(x.pos, 0, it.eps.length) ?? 0;
  it.skip = (Array.isArray(x.skip) ? x.skip : []).map(String);
  it.mazeId = int(x.mazeId, 1, 1e9); it.img = httpsPic(x.img); it.imgS = httpsPic(x.imgS); it.status = String(x.status || ''); it.fetched = String(x.fetched || ''); it.fresh = !!x.fresh;
  return it;
}
const byTouched = (a, b) => a.touched < b.touched ? 1 : a.touched > b.touched ? -1 : 0;
const byOrder = (a, b) => a.order - b.order;
const watching = () => db.items.filter(i => !i.deleted && !i.archived && !i.wish).sort(byOrder);
const wishes = () => db.items.filter(i => !i.deleted && !i.archived && i.wish).sort(byOrder);
const bottom = () => Math.max(-1, ...db.items.map(i => i.order ?? -1)) + 1;
const top0 = () => Math.min(1, ...db.items.map(i => i.order ?? 1)) - 1;
/* Lists from version 1.0 have no order yet: keep them as they looked (last used first). */
function fixOrder() { let n = bottom(); for (const i of db.items.filter(x => x.order == null).sort(byTouched)) i.order = n++; }
fixOrder();
const archived = () => db.items.filter(i => !i.deleted && i.archived).sort((a, b) => a.archivedAt < b.archivedAt ? 1 : -1);
const get = id => db.items.find(i => i.id === id);
const ek = e => `${e.s}-${e.n}`;
const cur = it => it.type === 'series' ? it.eps[it.pos] || null : null;
const isFinished = it => it.type === 'movie' ? it.done : it.pos >= it.eps.length;
const isWatched = (it, i) => i < it.pos && !it.skip.includes(ek(it.eps[i]));
const seasons = it => [...new Set(it.eps.map(e => e.s))];
const code = e => `S${e.s} E${e.n}`;
const mins = it => it.type === 'movie' ? it.mins : cur(it)?.m || null;

/* Change one item, save, redraw, and offer Undo. */
function change(it, fn, msg, extra) {
  const before = JSON.stringify(it);
  fn(it); it.updated = nowISO();
  save(); render();
  if (msg) toast(msg, () => { const i = db.items.findIndex(x => x.id === it.id); if (i < 0) return; db.items[i] = Object.assign(JSON.parse(before), { updated: nowISO() }); save(); render(); }, extra);
}

/* ================= time ================= */
function fmtT(sec) { const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`; }
function fmtMins(m) { return m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; }
/* Digits fill from the right: 2310 is 23:10, 11240 is 1:12:40. */
function readDigits(d) {
  const p = d.padStart(6, '0'), h = +p.slice(0, 2), m = +p.slice(2, 4), s = +p.slice(4);
  return { sec: h * 3600 + m * 60 + s, bad: s > 59 || (h > 0 && m > 59) };
}
function showDigits(d) { if (!d) return '0:00'; const p = d.padStart(3, '0'), s = p.slice(-2), m = p.slice(-4, -2), h = p.slice(0, -4); return (h ? h + ':' : '') + m + ':' + s; }
const toDigits = sec => sec ? fmtT(sec).replace(/:/g, '') : '';

/* ================= theme ================= */
const mq = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const t = db.settings.theme || 'dark', eff = t === 'match' ? (mq.matches ? 'light' : 'dark') : t;
  document.documentElement.dataset.theme = eff;
  $('meta[name=theme-color]').content = eff === 'light' ? '#f3f5f9' : '#0e1117';
}
mq.addEventListener('change', applyTheme);

/* ================= pages ================= */
const ui = { page: 'watching' };
let sw = null, openSw = null; // the swipe in progress, and the row left open
function go(p) { ui.page = p; render(); $('#main').scrollTop = 0; }
function render() {
  sw = null; openSw = null;
  document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === ui.page));
  $('#main').innerHTML = `<div class="page">${{ watching: renderWatching, wish: renderWish, archive: renderArchive, more: renderMore }[ui.page]()}</div>`;
}
const TVSVG = '<svg viewBox="0 0 24 24"><rect x="2.5" y="4.5" width="19" height="13" rx="2.5"/><path d="M8.5 20.5h7M10.3 8.3v5.4l4.4-2.7z"/></svg>';
const FILMSVG = '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 4.5v15M17 4.5v15M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4"/></svg>';
const COLS = [['#1b4965', '#62b6cb'], ['#6a3d1f', '#e09f3e'], ['#2b2d6e', '#8e7dff'], ['#5c1a1b', '#e5533d'], ['#0f4c3a', '#3ecf8e'], ['#4a1942', '#c86bba'], ['#3b3a1f', '#b8b04a']];
function pic(it, big) {
  let h = 0; for (const c of it.title) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = COLS[h % COLS.length], u = big ? it.img || it.imgS : it.imgS || it.img;
  return { style: `background-image:linear-gradient(160deg,${a},${b})`, inner: (it.type === 'movie' ? FILMSVG : TVSVG) + (big && it.img && it.imgS ? `<img src="${esc(it.imgS)}" alt="" data-pic>` : '') + (u ? `<img src="${esc(u)}" alt="" data-pic>` : '') };
}
document.addEventListener('error', ev => { if (ev.target.matches?.('img[data-pic]')) ev.target.remove(); }, true);
const thumb = it => { const p = pic(it); return `<div class="pic" style="${p.style}">${p.inner}</div>`; };
const where = it => {
  const e = cur(it), a = it.type === 'movie' ? 'Movie' : e ? code(e) : 'Finished';
  return `${a} ${isFinished(it) ? '' : it.time ? `<span class="at">at ${fmtT(it.time)}</span>` : '<span class="st0">from the start</span>'}`;
};
const bar = it => { const m = mins(it); return `<div class="bar"><i style="width:${m ? Math.min(100, it.time / 60 / m * 100) : it.time ? 4 : 0}%"></i></div>`; };
function detail(it) {
  const e = cur(it), m = mins(it), out = [];
  if (e && e.t) out.push(esc(e.t));
  if (m) out.push(it.time ? (it.time < m * 60 ? `${fmtMins(Math.max(1, Math.round(m - it.time / 60)))} left` : 'at the end') : fmtMins(m));
  if (e && e.d > ymd(new Date())) out.push(`airs ${fmtYmd(e.d)}`);
  return out.join(', ');
}
const okText = it => it.type === 'movie' ? '✓ Finished' : it.pos >= it.eps.length - 1 ? (it.mazeId ? '✓ Watched, finish' : '✓ Watched') : '✓ Watched, next';

const BINSVG = '<svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.2 10.5v5.5M13.8 10.5v5.5"/></svg>';
/* Opens the sliding wrapper; the caller closes it. The buttons slide in from the right when it is swiped left. */
const swipeOpen = (it, move) => `<div class="swipe" data-w="${move ? 176 : 92}"><div class="swb" style="transform:translateX(${move ? 176 : 92}px)">${move ? `<button class="mvb" data-act="toWish" data-id="${esc(it.id)}">${BOOKSVG}To Watch</button>` : ''}<button class="dlb" data-act="del" data-id="${esc(it.id)}">${BINSVG}Delete</button></div>`;

function renderWatching() {
  const l = watching(), head = `<div class="head"><h1>Watching</h1><button class="plus" data-act="add" aria-label="Add a series or movie">+</button></div>`;
  if (!l.length) return `${head}<div class="card empty">${TVSVG}<div>Nothing on the go. Add the series or movie you're watching and My TV will remember your place.</div><button class="btn primary" data-act="add">Add a series or movie</button></div>`;
  const it = l[0], p = pic(it, true);
  let out = `${head}${swipeOpen(it, true)}<div class="hero pic" data-hold="${esc(it.id)}" style="${p.style}">${p.inner}<button class="menu" data-act="menu" data-id="${esc(it.id)}" aria-label="More options">•••</button>
    <div class="shade"><div class="t">${esc(it.title)}</div><div class="big">${where(it)}</div><div class="s">${detail(it) || '&nbsp;'}</div>${bar(it)}
    <div class="bt"><button class="ok" data-act="next" data-id="${esc(it.id)}">${okText(it)}</button><button class="tm" data-act="time" data-id="${esc(it.id)}">Set time</button></div></div></div></div>`;
  if (it.type === 'series') {
    const e = cur(it), idx = it.eps.map((x, i) => i).filter(i => it.eps[i].s === e.s), n = idx.filter(i => isWatched(it, i)).length;
    out += `<div class="lab"><span>Season ${e.s}: ${n} of ${idx.length} watched</span><button data-act="episodes" data-id="${esc(it.id)}">All episodes</button></div>
      <div class="eps">${idx.map(i => `<button class="${i === it.pos ? 'nw' : isWatched(it, i) ? 'dn' : ''}" data-act="episodes" data-id="${esc(it.id)}" data-i="${i}" aria-label="Episode ${it.eps[i].n}${isWatched(it, i) ? ', watched' : i === it.pos ? ', up to here' : ''}">${isWatched(it, i) ? '✓' : it.eps[i].n}</button>`).join('')}</div>`;
  }
  if (l.length > 1) out += `<div class="lab"><span>Next in your order</span><span class="hintr">Hold to move, swipe left for more</span></div>` + l.slice(1).map(x => `${swipeOpen(x, true)}<div class="row" data-hold="${esc(x.id)}"><button class="in" data-act="menu" data-id="${esc(x.id)}">${thumb(x)}<div class="g"><div class="t">${esc(x.title)}</div><div class="w">${where(x)}</div>${bar(x)}</div></button><button class="rt" data-act="next" data-id="${esc(x.id)}" aria-label="Watched">✓</button></div></div>`).join('');
  return out;
}

const BOOKSVG = '<svg viewBox="0 0 24 24"><path d="M6 3.5h12v17l-6-4.5-6 4.5z"/></svg>';
function infoLine(it) {
  if (it.type === 'movie') return ['Movie', it.info.split('|')[1], it.info.split('|')[0], it.mins ? fmtMins(it.mins) : ''].filter(Boolean).join(', ');
  const n = seasons(it).length, known = it.eps.length > 1 || it.eps[0].t || it.eps[0].m;
  return [it.info.split('|')[0], known ? `${n} season${n === 1 ? '' : 's'}` : '', it.info.split('|')[1]].filter(Boolean).join(', ') || 'Series';
}
function renderWish() {
  const l = wishes(), head = `<div class="head"><h1>To Watch</h1><button class="plus" data-act="add" aria-label="Add something to watch later">+</button></div>`;
  if (!l.length) return `${head}<div class="card empty">${BOOKSVG}<div>Heard about something good? Add it here and it stays out of your Watching list until you start it.</div><button class="btn primary" data-act="add">Add something to watch</button></div>`;
  return head + (l.length > 1 ? '<div class="small" style="padding-top:0">Hold and drag to change the order. Swipe left to delete.</div>' : '') + l.map((x, i) => `${swipeOpen(x)}<div class="row wl" data-hold="${esc(x.id)}"><button class="in" data-act="menu" data-id="${esc(x.id)}"><span class="no">${i + 1}</span>${thumb(x)}<div class="g"><div class="t">${esc(x.title)}</div><div class="s">${esc(infoLine(x))}</div>${x.about ? `<div class="d">${esc(x.about)}</div>` : ''}</div></button><button class="go" data-act="start" data-id="${esc(x.id)}">Start</button></div></div>`).join('');
}

function renderArchive() {
  const l = archived(), can = l.some(i => i.mazeId);
  return `<div class="head"><h1>Archive</h1></div>
    ${l.length ? '' : `<div class="card empty">Series and movies move here when you finish them.</div>`}
    ${l.map(it => `${swipeOpen(it)}<div class="row"><button class="in" data-act="archived" data-id="${esc(it.id)}">${thumb(it)}<div class="g"><div class="t">${esc(it.title)}${it.fresh ? '<span class="tag">New episodes</span>' : ''}</div>
      <div class="s">${it.type === 'movie' ? 'Movie' : `${seasons(it).length} season${seasons(it).length === 1 ? '' : 's'}`}, ${isFinished(it) ? 'finished' : it.fresh ? `next is ${code(cur(it))}, archived` : `stopped at ${it.type === 'movie' ? fmtT(it.time) : code(cur(it))}`} ${it.archivedAt ? fmtDate(new Date(it.archivedAt)) : ''}</div></div></button></div></div>`).join('')}
    ${can ? `<button class="btn wide" data-act="checkNew"><span>Check for new seasons</span><span class="small">uses the internet</span></button>` : ''}`;
}

function renderMore() {
  const t = db.settings.theme || 'dark';
  return `<div class="head"><h1>More</h1></div>
    <div class="sec">Appearance</div>
    <div class="seg">${[['dark', 'Dark'], ['light', 'Light'], ['match', 'Match phone']].map(([k, l]) => `<button class="${t === k ? 'on' : ''}" data-act="theme" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="sec">Your data</div>
    <button class="btn wide" data-act="backup"><span>Back up now</span><span class="small">${db.lastBackup ? 'last ' + fmtDate(new Date(db.lastBackup)) : 'never'}</span></button>
    <button class="btn wide" data-act="restore"><span>Restore a backup</span><span class="small">.json</span></button>
    <div class="small">Your list is kept on this phone only. Save backups to OneDrive through the share sheet. Restoring adds and updates; it never deletes anything.</div>
    <div class="sec">Series information</div>
    <div class="small">Series names, episodes and posters come from <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a>, used under <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA</a>. TVmaze sees which series you look up, not your place in it. Your list never leaves this phone unless you back it up.</div>
    <div class="sec">Movie information</div>
    ${tmdbKey() ? `<button class="btn wide" data-act="dropKey"><span>Movie search is on</span><span class="small">key ends ${esc(tmdbKey().slice(-4))}, tap to remove</span></button>`
      : `<div class="card keyc"><div>Add your free key from <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">The Movie Database</a> and movies fill in their own poster, description and length.</div><input id="tk" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Paste your key here" aria-label="Movie key"><div class="said" id="tkMsg" role="status"></div><button class="btn primary" data-act="saveKey">Save key</button></div>`}
    <div class="small">The key stays on this phone and is not put in backups.</div>
    <div class="tmdb"><img src="https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB" width="104"><div class="small">Movie details and posters come from TMDB. This product uses the TMDB API but is not endorsed or certified by TMDB.</div></div>
    <div class="ver">My TV version ${VERSION}</div>`;
}

/* ================= TVmaze ================= */
async function maze(path) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
  try { const r = await fetch(API + path, { signal: ctl.signal }); if (!r.ok) throw new Error(String(r.status)); return await r.json(); } finally { clearTimeout(t); }
}
function epsFrom(list) {
  return (list || []).filter(e => e.number != null && e.season != null).map(e => ({ s: e.season, n: e.number, t: e.name && !/^(Episode \d+|TBA)$/.test(e.name) ? e.name : '', m: e.runtime || null, d: e.airdate || '' })).sort((a, b) => a.s - b.s || a.n - b.n);
}
const plain = h => (new DOMParser().parseFromString(String(h || ''), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
const infoFrom = show => `${(show.genres || []).slice(0, 2).join(' and ')}|${show.network?.name || show.webChannel?.name || ''}`;
async function refresh(it) { // new episodes, keeping his place
  const show = await maze(`/shows/${it.mazeId}?embed=episodes`), eps = epsFrom(show._embedded?.episodes);
  if (!eps.length) return false;
  const c = cur(it), wasEnd = !c, last = it.eps[it.eps.length - 1], old = it.eps.length;
  let pos = c ? eps.findIndex(e => e.s === c.s && e.n === c.n) : eps.findIndex(e => e.s > last.s || (e.s === last.s && e.n > last.n));
  if (pos < 0 && c && it.pos === 0) pos = 0;
  if (pos < 0) { if (c) return false; pos = eps.length; }
  Object.assign(it, { eps, pos, status: show.status || '', img: httpsPic(show.image?.original), imgS: httpsPic(show.image?.medium), fetched: nowISO(), about: plain(show.summary).slice(0, 1500), info: infoFrom(show) });
  if (wasEnd && pos < eps.length) { it.fresh = true; it.time = 0; }
  it.updated = nowISO();
  return eps.length > old || it.fresh;
}
async function quietRefresh() {
  const old = Date.now() - 3 * 864e5; let any = false;
  for (const it of watching()) if (it.mazeId && Date.parse(it.fetched || 0) < old && navigator.onLine) { try { await refresh(it); any = true; } catch (e) {} }
  if (any) { save(); if ($('#modal').hidden && !drag && !sw && !openSw && ui.page === 'watching') render(); }
}

/* ================= The Movie Database (his own key, kept on this phone) ================= */
const tmdbKey = () => db.settings.tmdb || '';
async function tmdb(path, key = tmdbKey()) { // takes either the short API key or the long access token
  const long = key.length > 40, ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch('https://api.themoviedb.org/3' + path + (long ? '' : (path.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(key)), { signal: ctl.signal, headers: long ? { Authorization: 'Bearer ' + key } : {} });
    if (r.status === 401) throw new Error('key'); if (!r.ok) throw new Error(String(r.status)); return await r.json();
  } finally { clearTimeout(t); }
}
const poster = (p, size) => p ? httpsPic(`https://image.tmdb.org/t/p/${size}${p}`) : '';
const movieFrom = m => ({ type: 'movie', title: m.title, tmdbId: m.id, mins: m.runtime || null, img: poster(m.poster_path, 'w780'), imgS: poster(m.poster_path, 'w185'), about: plain(m.overview), info: `${(m.genres || []).slice(0, 2).map(g => g.name).join(' and ')}|${(m.release_date || '').slice(0, 4)}` });

/* ================= add ================= */
const add = { type: 'series', q: '', seq: 0, show: null, wish: false, target: '' };
const forList = () => add.wish ? ' to watch later' : '';
function openAdd() { add.wish = ui.page === 'wish'; add.target = ''; add.show = null; add.q = ''; add.type = 'series'; add.hand = false; drawAdd(); }
const typeSeg = () => `<div class="seg">${[['series', 'Series'], ['movie', 'Movie']].map(([k, l]) => `<button class="${add.type === k ? 'on' : ''}" data-act="addType" data-v="${k}">${l}</button>`).join('')}</div>`;
function drawAdd() {
  if (add.type === 'movie' && !(tmdbKey() && !add.hand)) {
    modal(`<h2>Add a movie${forList()}</h2>${typeSeg()}<label for="mT">Title</label><input id="mT" type="text" autocomplete="off" value="${esc(add.q)}">
      <div class="two"><div><label for="mH">Hours (optional)</label><input id="mH" inputmode="numeric" placeholder="e.g. 2"></div><div><label for="mM">Minutes</label><input id="mM" inputmode="numeric" placeholder="e.g. 5"></div></div>
      <label for="mN">Note (optional)</label><input id="mN" type="text" autocomplete="off" placeholder="e.g. who told you about it">
      <div class="small">The length lets My TV show how much is left.${tmdbKey() ? '' : ' To have posters and details fill in by themselves, add a free movie key on the More page.'}</div><button class="save" data-act="addMovie">Add</button>`, 'tall');
    $('#mT').focus(); return;
  }
  const mv = add.type === 'movie';
  modal(`<h2>${add.target ? 'Find the poster and details' : `Add a ${mv ? 'movie' : 'series'}${forList()}`}</h2>${add.target ? '' : typeSeg()}<input id="find" type="search" placeholder="Type the ${mv ? 'movie' : 'series'} name" autocomplete="off" autocorrect="off" enterkeyhint="search" value="${esc(add.q)}"><div id="res" class="res"></div>`, 'tall');
  $('#find').focus(); if (add.q) search(add.q);
}
let findT = null;
document.addEventListener('input', ev => {
  if (ev.target.id === 'mT') add.q = ev.target.value;
  if (ev.target.id !== 'find') return;
  add.q = ev.target.value; clearTimeout(findT); findT = setTimeout(() => search(add.q), 450);
});
const byHand = () => add.target ? '' : `<button class="btn wide" data-act="byHand"><span>Add it by hand instead</span></button>`;
async function search(q) {
  const seq = ++add.seq, box = $('#res'); q = q.trim(); if (!box) return;
  if (q.length < 2) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="small">Searching…</div>`;
  if (add.type === 'movie') return searchMovie(q, seq);
  try {
    const r = await maze('/search/shows?q=' + encodeURIComponent(q));
    if (seq !== add.seq || !$('#res')) return;
    add.found = r.map(x => x.show);
    $('#res').innerHTML = add.found.map((s, i) => {
      const t = { type: 'series', title: s.name || '', imgS: httpsPic(s.image?.medium) };
      return `<button class="row" data-act="pickShow" data-i="${i}">${thumb(t)}<div class="g"><div class="t">${esc(s.name)}</div><div class="s">${esc([s.premiered?.slice(0, 4), s.network?.name || s.webChannel?.name, s.network?.country?.name].filter(Boolean).join(', '))}</div></div></button>`;
    }).join('') + (add.found.length ? '' : `<div class="small">No series found with that name.</div>`) + byHand();
  } catch (e) {
    if (seq === add.seq && $('#res')) $('#res').innerHTML = `<div class="small">Couldn't reach TVmaze. Check your internet and try again, or add it by hand.</div><button class="btn wide" data-act="retry"><span>Try again</span></button>${byHand()}`;
  }
}
const badKey = () => `<div class="small">The Movie Database didn't accept your key. Check it on the More page.</div>${byHand()}`;
async function searchMovie(q, seq) {
  try {
    const r = await tmdb('/search/movie?include_adult=false&language=en-AU&query=' + encodeURIComponent(q));
    if (seq !== add.seq || !$('#res')) return;
    add.found = (r.results || []).slice(0, 15);
    $('#res').innerHTML = add.found.map((m, i) => `<button class="row" data-act="pickMovie" data-i="${i}">${thumb({ type: 'movie', title: m.title || '', imgS: poster(m.poster_path, 'w185') })}<div class="g"><div class="t">${esc(m.title)}</div><div class="s">${esc((m.release_date || '').slice(0, 4) || 'Year not known')}</div></div></button>`).join('') + (add.found.length ? '' : `<div class="small">No movies found with that name.</div>`) + byHand();
  } catch (e) { if (seq === add.seq && $('#res')) $('#res').innerHTML = e.message === 'key' ? badKey() : `<div class="small">Couldn't reach The Movie Database. Check your internet and try again${add.target ? '' : ', or add it by hand'}.</div><button class="btn wide" data-act="retry"><span>Try again</span></button>${byHand()}`; }
}
async function pickMovie(i) {
  const m = add.found[i]; if (!m) return; const seq = ++add.seq, dup = add.target ? null : db.items.find(x => x.tmdbId === m.id && !x.deleted);
  if (dup) return modal(`<h2>${esc(m.title)}</h2><p>${dup.archived ? "It's already in your archive." : dup.wish ? "It's already in To Watch." : "It's already in your Watching list."}</p><div class="actions"><button class="btn" data-act="closeModal">Close</button>${dup.archived ? `<button class="btn primary" data-act="archived" data-id="${esc(dup.id)}">Open it</button>` : dup.wish && !add.wish ? `<button class="btn primary" data-act="start" data-id="${esc(dup.id)}">Start watching</button>` : ''}</div>`);
  $('#res').innerHTML = `<div class="small">Getting the details…</div>`;
  try {
    const d = movieFrom(await tmdb(`/movie/${m.id}?language=en-AU`)); if (seq !== add.seq || !$('#res')) return;
    add.show = d; const t = clean(Object.assign({ id: 'x' }, d));
    modal(`<div class="abt">${thumb(t)}<div><h2>${esc(t.title)}</h2><div class="small">${esc(infoLine(t))}</div></div></div><p>${esc(t.about) || 'No description yet.'}</p>${add.target ? `<button class="save" data-act="useMovie">Use this one</button>`
      : add.wish ? `<button class="save" data-act="addWish">Add to To Watch</button>` : `<button class="save" data-act="addFound">Add to Watching</button><button class="btn wide" style="margin-top:10px" data-act="addWish"><span>Save it in To Watch for later</span></button>`}`);
  } catch (e) { if (seq === add.seq && $('#res')) $('#res').innerHTML = e.message === 'key' ? badKey() : `<div class="small">Couldn't get the details. Check your internet and try again.</div><button class="btn wide" data-act="pickMovie" data-i="${i}"><span>Try again</span></button>${byHand()}`; }
}
async function pickShow(i) {
  const s = add.found[i]; if (!s) return;
  const seq = ++add.seq, dup = db.items.find(x => x.mazeId === s.id && !x.deleted);
  if (dup) {
    modal(`<h2>${esc(s.name)}</h2><p>${dup.archived ? "It's already in your archive." : dup.wish ? "It's already in To Watch." : "It's already in your Watching list."}</p><div class="actions"><button class="btn" data-act="closeModal">Close</button>${dup.archived ? `<button class="btn primary" data-act="archived" data-id="${esc(dup.id)}">Open it</button>` : dup.wish && !add.wish ? `<button class="btn primary" data-act="start" data-id="${esc(dup.id)}">Start watching</button>` : ''}</div>`); return;
  }
  $('#res').innerHTML = `<div class="small">Getting the episodes…</div>`;
  try {
    const show = await maze(`/shows/${s.id}?embed=episodes`); if (seq !== add.seq || !$('#res')) return;
    const eps = epsFrom(show._embedded?.episodes);
    if (!eps.length && !add.wish) { $('#res').innerHTML = `<div class="small">TVmaze has no episode list for this one.</div>${byHand()}`; return; }
    add.show = { title: show.name, mazeId: show.id, img: httpsPic(show.image?.original), imgS: httpsPic(show.image?.medium), status: show.status || '', fetched: nowISO(), eps, about: plain(show.summary), info: infoFrom(show) };
    if (add.wish) {
      const t = clean(Object.assign({ id: 'x', type: 'series' }, add.show));
      return modal(`<div class="abt">${thumb(t)}<div><h2>${esc(show.name)}</h2><div class="small">${esc(infoLine(t))}</div></div></div><p>${esc(t.about) || 'No description yet.'}</p><button class="save" data-act="addWish">Add to To Watch</button>`);
    }
    const ss = [...new Set(eps.map(e => e.s))];
    modal(`<h2>${esc(show.name)}</h2><p>Which episode are you up to? Everything before it counts as watched.</p>
      <label for="pS">Season</label><select id="pS">${ss.map(x => `<option value="${x}">Season ${x}</option>`).join('')}</select>
      <label for="pE">Episode</label><select id="pE"></select><button class="save" data-act="addShow">Add</button><button class="btn wide" style="margin-top:10px" data-act="addWish"><span>Save it in To Watch for later</span></button>`);
    fillEps(); $('#pS').addEventListener('change', fillEps);
  } catch (e) { if (seq === add.seq && $('#res')) $('#res').innerHTML = `<div class="small">Couldn't get the episodes. Check your internet and try again.</div><button class="btn wide" data-act="pickShow" data-i="${i}"><span>Try again</span></button>${byHand()}`; }
}
function fillEps() { const s = +$('#pS').value; $('#pE').innerHTML = add.show.eps.map((e, i) => e.s === s ? `<option value="${i}">${e.n}${e.t ? '. ' + esc(e.t) : ''}</option>` : '').join(''); }
function openByHand() {
  modal(`<h2>Add a series by hand${forList()}</h2><label for="hT">Title</label><input id="hT" type="text" autocomplete="off" value="${esc(add.q)}">
    ${add.wish ? '<label for="hN">Note (optional)</label><input id="hN" type="text" autocomplete="off" placeholder="e.g. who told you about it">' : ''}
    <div class="two"><div><label for="hS">Season</label><input id="hS" inputmode="numeric" value="1"></div><div><label for="hE">Up to episode</label><input id="hE" inputmode="numeric" value="1"></div></div>
    <div class="two"><div><label for="hC">Episodes in season</label><input id="hC" inputmode="numeric" value="10"></div><div><label for="hM">Minutes each</label><input id="hM" inputmode="numeric" placeholder="optional"></div></div>
    <button class="save" data-act="addHand">Add</button>`);
}
function putIn(o) {
  const it = clean(Object.assign({ id: rid(), touched: nowISO(), updated: nowISO(), skip: [], order: bottom(), wish: add.wish }, o));
  db.items.push(it); if (!save()) { db.items.pop(); return; }
  closeModal(); go(it.wish ? 'wish' : 'watching');
  toast(`${esc(it.title)} added${(it.wish ? wishes() : watching()).length > 1 ? ' at the bottom' : ''}.`, null, (it.wish ? wishes() : watching()).length > 1 ? { label: 'Put on top', act: 'toTop', id: it.id } : null);
}
const handEps = (s, count, m) => Array.from({ length: count }, (_, i) => ({ s, n: i + 1, t: '', m, d: '' }));

/* ================= watched / finished ================= */
function next(it) {
  if (it.type === 'movie') return change(it, x => { x.done = true; x.time = 0; archive(x); }, `${esc(it.title)} finished and archived.`);
  const e = cur(it); if (!e) return;
  if (it.pos >= it.eps.length - 1 && !it.mazeId) return handEnd(it);
  change(it, x => { x.pos++; x.time = 0; x.skip = x.skip.filter(k => k !== ek(e)); x.touched = nowISO(); if (x.pos >= x.eps.length) archive(x); },
    it.pos >= it.eps.length - 1 ? `Last episode watched. ${esc(it.title)} is in the archive.` : `${code(e)} watched. Next is ${code(it.eps[it.pos + 1])}.`);
}
function archive(x) { x.archived = true; x.archivedAt = nowISO(); x.fresh = false; }
function handEnd(it) {
  const e = cur(it);
  modal(`<h2>End of season ${e.s}</h2><p>Is there another season to watch?</p><label for="nC">Episodes in season ${e.s + 1}</label><input id="nC" inputmode="numeric" value="${it.eps.filter(x => x.s === e.s).length}">
    <button class="save" data-act="nextSeason" data-id="${esc(it.id)}">Start season ${e.s + 1}</button><button class="btn wide" style="margin-top:10px" data-act="endSeries" data-id="${esc(it.id)}"><span>No, I've finished the series</span></button>`);
}

/* ================= number pad ================= */
const np = { id: '', d: '', fresh: true };
function openTime(it) {
  np.id = it.id; np.d = toDigits(it.time); np.fresh = true;
  modal(`<div class="pt"><h2>Where did you stop?</h2><div class="small">${esc(it.title)}${it.type === 'series' ? ', ' + code(cur(it)) : ''}${mins(it) ? ` (${fmtMins(mins(it))})` : ''}</div>
    <div class="dig" id="dig" aria-live="polite"></div><div class="said" id="said"></div></div>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(k => `<button data-key="${k}">${k}</button>`).join('')}<button class="wd" data-key="c">Clear</button><button data-key="0">0</button><button data-key="b" aria-label="Delete last digit">⌫</button></div>
    <button class="save" id="npSave" data-act="timeOk">Save</button>`);
  drawTime();
}
function drawTime() {
  const it = get(np.id), r = readDigits(np.d), m = mins(it), over = m && r.sec > m * 60;
  $('#dig').textContent = showDigits(np.d); $('#dig').classList.toggle('ghost', !np.d);
  const s = $('#said'); s.className = 'said' + (r.bad ? ' bad' : over ? ' warn' : '');
  const h = Math.floor(r.sec / 3600), mm = Math.floor(r.sec / 60) % 60;
  s.textContent = !np.d ? 'Type the time on the screen, e.g. 2 3 1 0 for 23:10' : r.bad ? 'Seconds and minutes only go up to 59' : over ? `That's past the listed length (${fmtMins(m)})` : [h ? `${h} hr` : '', mm ? `${mm} min` : '', `${r.sec % 60} sec`].filter(Boolean).join(' ') + ' in';
  $('#npSave').disabled = r.bad; $('#npSave').textContent = np.d ? 'Save' : 'Save (from the start)';
}
function key(k) {
  if (k === 'c') np.d = ''; else if (k === 'b') np.d = np.d.slice(0, -1);
  else { const d = (np.fresh ? '' : np.d) + k; if (d.length <= 6) np.d = d.replace(/^0+/, ''); }
  np.fresh = false; drawTime();
}
document.addEventListener('keydown', ev => {
  if ($('#modal').hidden) return;
  if (ev.key === 'Escape') return closeModal();
  if (!$('#dig')) return;
  if (/^\d$/.test(ev.key)) key(ev.key); else if (ev.key === 'Backspace') key('b'); else if (ev.key === 'Enter' && !$('#npSave').disabled) { ev.preventDefault(); acts.timeOk(); }
});

/* ================= episode list ================= */
const el = { id: '', s: 1, open: -1 };
function openEpisodes(it, i) { el.id = it.id; el.open = i ?? -1; el.s = i != null ? it.eps[i].s : (cur(it) || it.eps[it.eps.length - 1]).s; drawEpisodes(); }
function drawEpisodes() {
  const it = get(el.id), ss = seasons(it), today = ymd(new Date());
  modal(`<h2>${esc(it.title)}</h2>${ss.length > 1 ? `<div class="seas">${ss.map(s => `<button class="${s === el.s ? 'on' : ''}" data-act="season" data-s="${s}">S${s}</button>`).join('')}</div>` : ''}
    <div class="small">Tap an episode to change it.</div>
    ${it.eps.map((e, i) => {
      if (e.s !== el.s) return '';
      const w = isWatched(it, i), now = i === it.pos;
      return `<div class="ep ${now ? 'nw' : w ? 'dn' : ''}" data-row="${i}"><button data-act="ep" data-i="${i}"><span class="n">${w ? '✓' : e.n}</span><span class="nm">${w ? e.n + '. ' : ''}${esc(e.t || 'Episode ' + e.n)}${now ? `<div class="mm">${it.time ? 'Up to ' + fmtT(it.time) : 'Up to here'}</div>` : i < it.pos && !w ? '<div class="mm">Not watched</div>' : ''}</span><span class="mm">${e.d > today ? fmtYmd(e.d) : e.m ? e.m + ' min' : ''}</span></button>
        ${el.open === i ? `<div class="do">${now ? `<button class="btn" data-act="time" data-id="${esc(it.id)}">Set time</button>` : `<button class="btn primary" data-act="upTo" data-i="${i}">I'm up to this one</button>`}${i < it.pos ? `<button class="btn" data-act="skip" data-i="${i}">${w ? 'Mark not watched' : 'Mark watched'}</button>` : ''}</div>` : ''}</div>`;
    }).join('')}`, 'tall');
  const r = document.querySelector(`[data-row="${el.open >= 0 && it.eps[el.open].s === el.s ? el.open : it.pos}"]`); if (r) r.scrollIntoView({ block: 'center' });
}

/* ================= item menus ================= */
function openMenu(it) {
  const id = `data-id="${esc(it.id)}"`, list = it.wish ? wishes() : watching(), first = list[0] === it;
  const topBtn = first ? '' : `<button class="btn wide" data-act="toTop" ${id}><span>Move to the top</span></button>`;
  modal(`<div class="abt">${thumb(it)}<div><h2>${esc(it.title)}</h2>${it.wish ? `<div class="small">${esc(infoLine(it))}</div>` : `<div class="w">${where(it)}</div><div class="small">${detail(it)}</div>`}</div></div>
    ${it.wish ? `${it.about ? `<p>${esc(it.about)}</p>` : ''}<button class="save" style="margin:10px 0" data-act="start" ${id}>Start watching</button>${topBtn}`
      : `<div class="bt" style="margin:12px 0"><button class="ok" data-act="next" ${id}>${okText(it)}</button><button class="tm" data-act="time" ${id}>Set time</button></div>${topBtn}
    ${it.type === 'series' ? `<button class="btn wide" data-act="episodes" ${id}><span>All episodes</span></button>` : ''}
    <button class="btn wide" data-act="toWish" ${id}><span>Move to To Watch</span><span class="small">keeps your place</span></button>
    <button class="btn wide" data-act="toArchive" ${id}><span>Move to the archive</span><span class="small">keeps your place</span></button>`}
    ${it.type === 'movie' && !it.tmdbId && tmdbKey() ? `<button class="btn wide" data-act="findPoster" ${id}><span>Find the poster and details</span></button>` : ''}
    <button class="btn wide" data-act="edit" ${id}><span>Change the details</span></button>
    <button class="btn wide danger" data-act="del" ${id}><span>Delete</span></button>`);
}
function openArchived(it) {
  const fin = isFinished(it);
  modal(`<h2>${esc(it.title)}</h2>${fin ? '' : `<button class="btn wide primary" data-act="back" data-id="${esc(it.id)}"><span>${it.fresh ? `Start the new episodes (${code(cur(it))})` : 'Bring it back where I stopped'}</span></button>`}
    ${it.mazeId && !it.fresh ? `<button class="btn wide" data-act="checkOne" data-id="${esc(it.id)}"><span>Check for new episodes</span></button>` : ''}
    ${it.type === 'series' && !it.mazeId && fin ? `<button class="btn wide" data-act="newSeason" data-id="${esc(it.id)}"><span>Add a new season</span></button>` : ''}
    <button class="btn wide" data-act="again" data-id="${esc(it.id)}"><span>Watch it again from the start</span></button>
    <button class="btn wide danger" data-act="del" data-id="${esc(it.id)}"><span>Delete</span></button>`);
}
function bringBack(it, fn) { closeModal(); ui.page = 'watching'; change(it, x => { fn && fn(x); x.archived = false; x.fresh = false; x.wish = false; x.order = bottom(); x.touched = nowISO(); }, `${esc(it.title)} is back in Watching.`, watching().length ? { label: 'Put on top', act: 'toTop', id: it.id } : null); $('#main').scrollTop = 0; }

/* ================= backup ================= */
async function saveFile(name, blob) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
async function backup() {
  const obj = { app: 'my-tv', kind: 'backup', format: 1, exported: nowISO(), version: VERSION, items: db.items };
  if (await saveFile(`my-tv-backup-${ymd(new Date())}.json`, new Blob([JSON.stringify(obj)], { type: 'application/json' }))) { db.lastBackup = nowISO(); save(); render(); toast('Backup made. Keep it in your OneDrive folder.'); }
}
function mergeIn(data) {
  if (!data || data.app !== 'my-tv' || !Array.isArray(data.items)) throw new Error('This is not a My TV backup. Choose a file whose name starts with my-tv-backup.');
  let n = 0;
  for (const x of data.items) {
    const it = clean(x); if (!it) continue;
    const i = db.items.findIndex(y => y.id === it.id);
    if (i < 0) { db.items.push(it); if (!it.deleted) n++; } else if (it.updated > db.items[i].updated && !(it.deleted && !db.items[i].deleted)) { db.items[i] = it; n++; }
  }
  fixOrder(); return n;
}
const note = (h, p) => modal(`<h2>${h}</h2><p>${p}</p><div class="actions"><button class="btn primary" data-act="closeModal">OK</button></div>`);
function pickRestore() {
  document.querySelectorAll('input.restore-pick').forEach(x => x.remove());
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json'; inp.className = 'restore-pick'; inp.hidden = true;
  document.body.appendChild(inp);
  inp.addEventListener('change', async () => {
    const f = inp.files && inp.files[0]; inp.remove(); if (!f) return;
    try {
      const text = (await f.text()).replace(/^\uFEFF/, '').trim();
      if (!text) throw new Error('The file is empty. If it is in OneDrive, it may not have finished downloading yet.');
      let data; try { data = JSON.parse(text); } catch (e) { throw new Error('That file is not a My TV backup. Choose a file that ends in .json.'); }
      const n = mergeIn(data); if (!save()) return; render(); note('Restored', `${n} series and movies added or updated. Nothing was deleted.`);
    } catch (e) { note('Could not load that file', esc(e.message)); }
  });
  inp.click();
}

/* ================= pop-ups ================= */
function modal(html, cls = '') { $('#toast').hidden = true; const m = $('#modal'); m.innerHTML = `<div class="modal ${cls}" role="dialog"><button class="x" data-act="closeModal" aria-label="Close">✕</button>${html}</div>`; m.hidden = false; }
function closeModal() { add.seq++; $('#modal').hidden = true; $('#modal').innerHTML = ''; }
$('#modal').addEventListener('click', ev => { if (ev.target.id === 'modal') closeModal(); });
let toastT = null, toastUndo = null;
function toast(html, undo, extra) { // extra: { label, act, id } adds a button before Undo
  const t = $('#toast'); toastUndo = undo || null;
  t.innerHTML = `<span>${html}</span>${extra ? `<button data-act="${extra.act}" data-id="${esc(extra.id)}">${extra.label}</button>` : ''}${undo ? '<button data-act="undo">Undo</button>' : ''}`; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; toastUndo = null; }, undo || extra ? 8000 : 3500);
}
const need = (id, msg) => { const x = $('#' + id); x.focus(); x.style.borderColor = 'var(--red)'; let s = $('#needMsg'); if (!s) { s = document.createElement('div'); s.id = 'needMsg'; s.className = 'said bad'; s.style.marginTop = '10px'; $('.modal .save').before(s); } s.textContent = msg; };

/* ================= hold and drag to reorder =================
   Holding an item opens a slim list over the page with that item under the finger. The page underneath
   is left alone, so the iPhone keeps sending the touch. */
const HOLD = 380, RH = 84;
let hold = null, drag = null, eatClick = 0;
function holdStart(ev, x, y) {
  const el = ev.target.closest?.('[data-hold]'); if (!el || openSw || drag || !$('#modal').hidden || (ui.page !== 'watching' && ui.page !== 'wish')) return;
  if ((ui.page === 'wish' ? wishes() : watching()).length < 2) return;
  holdEnd(); hold = { x, y, t: setTimeout(() => dragStart(el.dataset.hold, y), HOLD) };
}
function holdEnd() { if (hold) clearTimeout(hold.t); hold = null; }
function dragStart(id, y) {
  hold = null; sw = null; const list = (ui.page === 'wish' ? wishes() : watching()), i = list.findIndex(x => x.id === id); if (i < 0) return;
  $('#toast').hidden = true;
  const box = document.createElement('div'); box.id = 'sort';
  box.innerHTML = `<div class="sin">${list.map(x => `<div class="row" data-s="${esc(x.id)}">${x.id === id ? '<span class="mv">Moving</span>' : ''}<span class="no"></span>${thumb(x)}<div class="g"><div class="t">${esc(x.title)}</div><div class="${x.wish ? 's' : 'w'}">${x.wish ? esc(infoLine(x)) : where(x)}</div></div></div>`).join('')}</div>`;
  document.body.appendChild(box);
  drag = { id, y, list, from: i, at: i, off: y - (i + .5) * RH, box, rows: [...box.querySelectorAll('[data-s]')], raf: 0 };
  drag.rows[i].classList.add('lift'); dragDraw(); requestAnimationFrame(() => box.classList.add('mvg')); drag.raf = requestAnimationFrame(dragScroll);
}
function dragDraw() {
  const d = drag, n = d.list.length; d.at = Math.max(0, Math.min(n - 1, Math.round((d.y - d.off) / RH - .5)));
  d.rows.forEach((r, i) => {
    const p = i === d.from ? d.at : i < d.from ? (i >= d.at ? i + 1 : i) : (i <= d.at ? i - 1 : i);
    r.querySelector('.no').textContent = p + 1;
    r.style.top = (i === d.from ? d.y - RH / 2 : d.off + p * RH) + 'px';
  });
}
function dragScroll() { // near the top or bottom edge, bring more of the list into view
  const d = drag; if (!d) return; const h = innerHeight, n = d.list.length; let v = 0;
  if (d.y < 130 && d.off < 70) v = Math.min(9, (130 - d.y) / 9 + 1); else if (d.y > h - 130 && d.off + n * RH > h - 60) v = -Math.min(9, (d.y - h + 130) / 9 + 1);
  if (v) { d.off += v; dragDraw(); }
  d.raf = requestAnimationFrame(dragScroll);
}
function dragEnd(keep) {
  holdEnd(); const d = drag; if (!d) return; drag = null; cancelAnimationFrame(d.raf); d.box.remove();
  if (!keep || d.at === d.from) return;
  const was = d.list.map(x => [x.id, x.order]), slots = d.list.map(x => x.order).sort((a, b) => a - b), now = d.list.slice();
  now.splice(d.at, 0, now.splice(d.from, 1)[0]);
  now.forEach((x, i) => { if (x.order !== slots[i]) { x.order = slots[i]; x.updated = nowISO(); } });
  save(); render();
  toast(`${esc(now[d.at].title)} is now number ${d.at + 1}.`, () => { for (const [id, o] of was) { const x = get(id); if (x) { x.order = o; x.updated = nowISO(); } } save(); render(); });
}
document.addEventListener('touchstart', ev => { if (ev.touches.length > 1) { holdEnd(); return dragEnd(false); } holdStart(ev, ev.touches[0].clientX, ev.touches[0].clientY); }, { passive: true });
document.addEventListener('touchmove', ev => {
  const t = ev.touches[0];
  if (drag) { if (ev.cancelable) ev.preventDefault(); drag.y = t.clientY; dragDraw(); } else if (hold && Math.hypot(t.clientX - hold.x, t.clientY - hold.y) > 10) holdEnd();
}, { passive: false });
document.addEventListener('touchend', ev => { if (drag && ev.cancelable) ev.preventDefault(); dragEnd(true); }, { passive: false });
document.addEventListener('touchcancel', () => dragEnd(false));
document.addEventListener('mousedown', ev => { if (ev.button === 0) holdStart(ev, ev.clientX, ev.clientY); });
document.addEventListener('mousemove', ev => { if (drag) { drag.y = ev.clientY; dragDraw(); } else if (hold && Math.hypot(ev.clientX - hold.x, ev.clientY - hold.y) > 10) holdEnd(); });
document.addEventListener('mouseup', () => { if (drag) eatClick = Date.now(); dragEnd(true); }); // a mouse still sends a click after a drag; touch does not
document.addEventListener('visibilitychange', () => { if (document.hidden) dragEnd(false); });
document.addEventListener('contextmenu', ev => { if (ev.target.closest?.('[data-hold], #sort')) ev.preventDefault(); });
document.addEventListener('dragstart', ev => ev.preventDefault());
document.addEventListener('click', ev => { if (Date.now() - eatClick < 350) { ev.stopPropagation(); ev.preventDefault(); } eatClick = 0; }, true);

/* ================= swipe left for Delete and To Watch =================
   Touch events for the finger (the iPhone takes pointer swipes for itself), mouse events for the PC. */
function slide(w, x) { // the buttons slide in over the right side; the item only nudges, so its name stays readable
  w.lastElementChild.style.transform = x ? `translateX(${w.querySelector(".hero") ? 0 : x * .15}px)` : ''; w.firstElementChild.style.transform = `translateX(${+w.dataset.w + x}px)`; w.classList.toggle('show', !!x);
}
function closeSw() { const w = openSw; openSw = null; if (w) slide(w, 0); }
function swStart(ev, x, y) { const w = ev.target.closest?.('.swipe'); sw = w && !drag && !ev.target.closest('.swb') ? { w, x, y, base: openSw === w ? -w.dataset.w : 0, dx: 0, on: false } : null; }
function swMove(x, y) { // true while a sideways swipe is under way
  if (!sw || drag) return false;
  const dx = x - sw.x, dy = y - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { sw = null; return false; }
    if (Math.abs(dx) < 10 || (dx > 0 && !sw.base)) return false;
    sw.on = true; holdEnd(); if (openSw && openSw !== sw.w) closeSw(); sw.w.classList.add('moving');
  }
  sw.dx = Math.max(-sw.w.dataset.w, Math.min(0, sw.base + dx)); slide(sw.w, sw.dx); return true;
}
function swEnd(cancel) {
  const d = sw; sw = null; if (!d || !d.on) return false;
  const W = +d.w.dataset.w, open = cancel ? !!d.base : d.base ? d.dx < -W * .75 : d.dx < -W * .35;
  d.w.classList.remove('moving'); slide(d.w, open ? -W : 0); openSw = open ? d.w : null; return true;
}
document.addEventListener('touchstart', ev => { if (ev.touches.length > 1) swEnd(true); else swStart(ev, ev.touches[0].clientX, ev.touches[0].clientY); }, { passive: true });
document.addEventListener('touchmove', ev => { if (swMove(ev.touches[0].clientX, ev.touches[0].clientY) && ev.cancelable) ev.preventDefault(); }, { passive: false });
document.addEventListener('touchend', ev => { if (swEnd() && ev.cancelable) ev.preventDefault(); }, { passive: false });
document.addEventListener('touchcancel', () => swEnd(true));
document.addEventListener('mousedown', ev => { if (ev.button === 0) swStart(ev, ev.clientX, ev.clientY); });
document.addEventListener('mousemove', ev => { if (ev.buttons & 1) swMove(ev.clientX, ev.clientY); });
document.addEventListener('mouseup', () => { if (swEnd()) eatClick = Date.now(); });
/* A tap anywhere else on the page just closes an open row. */
document.addEventListener('click', ev => { if (openSw && !ev.defaultPrevented && !ev.target.closest('.swb')) { closeSw(); if (ev.target.closest('#main')) { ev.stopPropagation(); ev.preventDefault(); } } }, true);

/* ================= actions ================= */
const acts = {
  closeModal, add: openAdd, backup, restore: pickRestore, byHand() { if (add.type === 'movie') { add.hand = true; drawAdd(); } else openByHand(); },
  undo() { const u = toastUndo; $('#toast').hidden = true; toastUndo = null; u && u(); },
  addType(b) { add.type = b.dataset.v; add.hand = false; drawAdd(); },
  pickMovie(b) { if ($('#res')) pickMovie(+b.dataset.i); },
  addFound() { putIn(add.show); },
  findPoster(b) { const it = get(b.dataset.id); Object.assign(add, { type: 'movie', q: it.title, target: it.id, hand: false, wish: !!it.wish }); drawAdd(); },
  useMovie() { const it = get(add.target), d = add.show; closeModal(); change(it, x => { const { type, title, about, mins, ...rest } = d; Object.assign(x, rest, { title, mins: mins || x.mins, about: x.about || about }); }, `Details added to ${esc(it.title)}.`); },
  async saveKey() {
    const k = $('#tk').value.replace(/^Bearer\s+/i, '').trim(), s = $('#tkMsg'); if (!k) { s.textContent = 'Paste your key first.'; return; }
    if (!/^[\w.-]{20,1000}$/.test(k)) { s.textContent = "That doesn't look like a key. Copy it again from The Movie Database."; return; }
    s.textContent = 'Checking the key…';
    try { await tmdb('/configuration', k); } catch (e) { if ($('#tkMsg')) $('#tkMsg').textContent = e.message === 'key' ? "The Movie Database didn't accept that key. Copy it again and check nothing is missing." : "Couldn't check the key. Check your internet and try again."; return; }
    db.settings.tmdb = k; save(); if (ui.page === 'more') render(); toast('Key saved. Movie search is on.');
  },
  dropKey() { const k = tmdbKey(); delete db.settings.tmdb; save(); render(); toast('Key removed from this phone.', () => { db.settings.tmdb = k; save(); render(); }); },
  retry() { search(add.q); },
  pickShow(b) { if ($('#res')) pickShow(+b.dataset.i); },
  addShow() { const i = +$('#pE').value; putIn(Object.assign({ type: 'series', pos: i }, add.show)); },
  addWish() { add.wish = true; putIn(Object.assign({ type: 'series', pos: 0 }, add.show)); },
  addHand() {
    const t = $('#hT').value.trim(), s = int($('#hS').value, 1, 99), e = int($('#hE').value, 1, 400), c = int($('#hC').value, 1, 400), m = $('#hM').value.trim() ? int($('#hM').value, 1, 999) : null;
    if (!t) return need('hT', 'Type a title.'); if (!s) return need('hS', 'Type a season number.'); if (!c) return need('hC', 'Type how many episodes the season has.'); if (!e || e > c) return need('hE', `Choose an episode from 1 to ${c}.`);
    if ($('#hM').value.trim() && !m) return need('hM', 'Type the minutes as a number.');
    putIn({ type: 'series', title: t, eps: handEps(s, c, m), pos: e - 1, about: $('#hN')?.value.trim() || '' });
  },
  addMovie() {
    const t = $('#mT').value.trim(), len = readLen('mH', 'mM'); if (!t) return need('mT', 'Type a title.'); if (len === false) return need('mM', 'Type the length as numbers, or leave it empty.');
    putIn({ type: 'movie', title: t, mins: len, about: $('#mN').value.trim() });
  },
  next(b) { closeModal(); next(get(b.dataset.id)); },
  toTop(b) { const it = get(b.dataset.id); closeModal(); change(it, x => { x.order = top0(); }, `${esc(it.title)} is on top.`); $('#main').scrollTop = 0; },
  toWish(b) { const it = get(b.dataset.id); closeModal(); change(it, x => { x.wish = true; x.order = bottom(); }, `${esc(it.title)} moved to To Watch.`); },
  start(b) {
    const it = get(b.dataset.id), any = watching().length; closeModal(); ui.page = 'watching';
    change(it, x => { x.wish = false; x.order = bottom(); x.touched = nowISO(); }, `${esc(it.title)} is in Watching.`, any ? { label: 'Put on top', act: 'toTop', id: it.id } : null);
    $('#main').scrollTop = 0; quietRefresh();
  },
  time(b) { openTime(get(b.dataset.id)); },
  timeOk() { const it = get(np.id), r = readDigits(np.d); if (r.bad) return; closeModal(); change(it, x => { x.time = r.sec; x.touched = nowISO(); }, r.sec ? `Saved at ${fmtT(r.sec)}.` : 'Set to the start.'); },
  episodes(b) { openEpisodes(get(b.dataset.id), b.dataset.i != null ? +b.dataset.i : null); },
  season(b) { el.s = +b.dataset.s; el.open = -1; drawEpisodes(); },
  ep(b) { const i = +b.dataset.i; el.open = el.open === i ? -1 : i; const y = $('.modal').scrollTop; drawEpisodes(); $('.modal').scrollTop = y; },
  upTo(b) { const it = get(el.id), i = +b.dataset.i; closeModal(); change(it, x => { x.pos = i; x.time = 0; x.skip = x.skip.filter(k => x.eps.findIndex(e => ek(e) === k) < i); x.touched = nowISO(); }, `Now up to ${code(it.eps[i])}.`); },
  skip(b) { const it = get(el.id), k = ek(it.eps[+b.dataset.i]); change(it, x => { x.skip = x.skip.includes(k) ? x.skip.filter(y => y !== k) : [...x.skip, k]; }); el.open = -1; const y = $('.modal').scrollTop; drawEpisodes(); $('.modal').scrollTop = y; },
  menu(b) { openMenu(get(b.dataset.id)); },
  edit(b) {
    const it = get(b.dataset.id);
    modal(`<h2>Change details</h2><label for="eT">Title</label><input id="eT" type="text" value="${esc(it.title)}">${it.type === 'movie' ? `<div class="two"><div><label for="eH">Hours</label><input id="eH" inputmode="numeric" value="${it.mins ? Math.floor(it.mins / 60) : ''}"></div><div><label for="eM">Minutes</label><input id="eM" inputmode="numeric" value="${it.mins ? it.mins % 60 : ''}"></div></div>` : ''}${it.mazeId || it.tmdbId ? '' : `<label for="eN">Note</label><input id="eN" type="text" value="${esc(it.about)}">`}<button class="save" data-act="editOk" data-id="${esc(it.id)}">Save</button>`);
  },
  editOk(b) {
    const it = get(b.dataset.id), t = $('#eT').value.trim(), len = it.type === 'movie' ? readLen('eH', 'eM') : null; if (!t) return need('eT', 'Type a title.'); if (len === false) return need('eM', 'Type the length as numbers, or leave it empty.');
    const nt = $('#eN')?.value.trim(); closeModal(); change(it, x => { x.title = t; if (nt != null) x.about = nt; if (x.type === 'movie') x.mins = len; }, 'Changed.');
  },
  toArchive(b) { const it = get(b.dataset.id); closeModal(); change(it, archive, `${esc(it.title)} moved to the archive.`); },
  del(b) { const it = get(b.dataset.id); closeModal(); change(it, x => { x.deleted = true; }, `${esc(it.title)} deleted.`); },
  nextSeason(b) { const it = get(b.dataset.id), c = int($('#nC').value, 1, 400), last = it.eps[it.eps.length - 1]; if (!c) return need('nC', 'Type how many episodes it has.'); const watchedLast = it.pos === it.eps.length - 1;
    const grow = x => { if (watchedLast) x.skip = x.skip.filter(k => k !== ek(last)); x.pos = x.eps.length; x.eps = x.eps.concat(handEps(last.s + 1, c, last.m)); x.time = 0; x.touched = nowISO(); };
    if (it.archived) return bringBack(it, grow); closeModal(); change(it, grow, `Season ${last.s} watched. Now on season ${last.s + 1}.`); },
  endSeries(b) { const it = get(b.dataset.id); closeModal(); change(it, x => { x.pos = x.eps.length; x.time = 0; archive(x); }, `${esc(it.title)} finished and archived.`); },
  archived(b) { openArchived(get(b.dataset.id)); },
  newSeason(b) { const it = get(b.dataset.id), last = it.eps[it.eps.length - 1]; modal(`<h2>Season ${last.s + 1}</h2><label for="nC">How many episodes?</label><input id="nC" inputmode="numeric" value="${it.eps.filter(x => x.s === last.s).length}"><button class="save" data-act="nextSeason" data-id="${esc(it.id)}">Start season ${last.s + 1}</button>`); },
  back(b) { bringBack(get(b.dataset.id)); },
  again(b) { bringBack(get(b.dataset.id), x => { x.time = 0; if (x.type === 'movie') x.done = false; else { x.pos = 0; x.skip = []; } }); },
  async checkOne(b) {
    const it = get(b.dataset.id); b.disabled = true; b.firstElementChild.textContent = 'Checking…';
    try { await refresh(it); save(); render(); const m = $('#modal'); if (m.hidden) return; if (it.fresh) openArchived(it); else note(esc(it.title), it.status === 'Ended' ? 'No new episodes. The series has ended.' : 'No new episodes listed yet.'); }
    catch (e) { if (!$('#modal').hidden) note("Couldn't check", 'TVmaze could not be reached. Check your internet and try again.'); }
  },
  async checkNew(b) {
    b.disabled = true; b.firstElementChild.textContent = 'Checking…'; let bad = 0, n = 0;
    for (const it of archived().filter(i => i.mazeId && !i.fresh)) { try { await refresh(it); if (it.fresh) n++; } catch (e) { bad++; if (bad > 2) break; } await new Promise(r => setTimeout(r, 550)); }
    save(); if (ui.page === 'archive') render();
    toast(bad ? "Some couldn't be checked. Check your internet and try again." : n ? `${n} series ${n === 1 ? 'has' : 'have'} new episodes.` : 'No new episodes yet.');
  },
  theme(b) { db.settings.theme = b.dataset.v; save(); applyTheme(); render(); },
  dismissInstall() { $('#installNote').hidden = true; sessionStorage.setItem('tv-noinstall', '1'); }
};
/* hours and minutes boxes: total minutes, null if both empty, false if not numbers */
function readLen(h, m) { const a = $('#' + h).value.trim(), b = $('#' + m).value.trim(); if (!a && !b) return null; const x = a ? int(a, 0, 20) : 0, y = b ? int(b, 0, 999) : 0; return x == null || y == null || !(x * 60 + y) ? false : x * 60 + y; }
document.addEventListener('click', ev => {
  const k = ev.target.closest('[data-key]'); if (k) return key(k.dataset.key);
  const nav = ev.target.closest('[data-nav]'); if (nav) return go(nav.dataset.nav);
  const b = ev.target.closest('[data-act]'); if (b && acts[b.dataset.act]) acts[b.dataset.act](b);
});

/* ================= starter screen ================= */
/* Shows about 2.1 s from launch, then fades in 0.3 s. A tap skips it. */
function hideSplash() {
  const s = $('#splash'); if (!s) return;
  const out = () => { s.classList.add('out'); setTimeout(() => { s.remove(); $('#splashCss')?.remove(); }, 320); };
  s.addEventListener('click', out, { once: true });
  setTimeout(out, Math.max(0, 2100 - performance.now()));
}

/* ================= start ================= */
applyTheme(); render(); hideSplash(); quietRefresh();
if (!(matchMedia('(display-mode: standalone)').matches || navigator.standalone) && !sessionStorage.getItem('tv-noinstall') && matchMedia('(pointer: coarse)').matches) {
  const n = $('#installNote');
  n.innerHTML = `<span>Open My TV from its Home Screen icon so your list is kept safely.</span><button data-act="dismissInstall">OK</button>`; n.hidden = false;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
