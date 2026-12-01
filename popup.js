const P = {
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  edit: '<path d="M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6"/><path d="m18.4 3.6 2 2L11 15H9v-2z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m4 6 .8.8L6.2 5.4M4 12l.8.8 1.4-1.4M4 18l.8.8 1.4-1.4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-5-5L5 21"/>',
  video: '<rect x="2.5" y="6.5" width="13" height="11" rx="2.5"/><path d="m15.5 11 5-3v8l-5-3"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6M9 9h2"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  audio: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
};
const svg = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s) => document.querySelector(s);
const send = (m) => chrome.runtime.sendMessage(m);
const DEFAULTS = { enabled: false, watches: [], account: null, notifications: { master: true }, interval: { value: 20, unit: 'seconds', manual: false } };

let settings = DEFAULTS, state = {}, files = [], filter = 'all', searchSeq = 0;
const counts = {}; // watch id -> 'loading' | 'error' | { count, bytes }

document.querySelectorAll('[data-i]').forEach((el) => { el.innerHTML = svg(el.dataset.i); });

function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
function fmtSecs(s) {
  if (s < 60) return s + 's';
  if (s < 3600) return Math.ceil(s / 60) + 'm';
  if (s < 86400) return Math.ceil(s / 3600) + 'h';
  return Math.ceil(s / 86400) + 'd';
}

async function load() {
  const all = await chrome.storage.local.get(null);
  const raw = all.settings || {};
  settings = {
    ...DEFAULTS, ...raw,
    notifications: { ...DEFAULTS.notifications, ...raw.notifications },
    interval: { ...DEFAULTS.interval, ...raw.interval },
    watches: Array.isArray(raw.watches) ? raw.watches
      : raw.folder ? [{ id: raw.folder.id, name: raw.folder.name, kind: 'folder', status: 'active' }] : [],
  };
  state = all.state || {};
  files = Object.entries(all).filter(([k]) => k.startsWith('f:')).map(([, v]) => v);
  render();
}
let t;
chrome.storage.onChanged.addListener(() => { clearTimeout(t); t = setTimeout(load, 120); });

const kindOf = (r) => (r.status === 'failed' ? 'failed'
  : r.status === 'skipped' || r.skipNote ? 'skipped'
  : r.status === 'downloaded' ? 'done' : 'active');

function iconFor(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (/^(jpe?g|png|gif|webp|svg|bmp|heic|tiff?)$/.test(ext)) return 'image';
  if (/^(mp4|mov|mkv|avi|webm|m4v)$/.test(ext)) return 'video';
  if (/^(mp3|wav|m4a|flac|ogg|aac)$/.test(ext)) return 'audio';
  if (/^(pdf|txt|rtf|md)$/.test(ext)) return 'doc';
  return 'file';
}

function initials() {
  const a = settings.account;
  if (!a) return '?';
  const words = (a.name || '').trim().split(/\s+/).filter(Boolean);
  const parts = words.length > 1 ? words : (a.email.split('@')[0].split(/[._-]+/).filter(Boolean));
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || '?').slice(0, 2)).toUpperCase();
}

function noteText() {
  if (state.paused) return [state.paused.message, ''];
  if (!settings.enabled) return null;
  if (state.status === 'offline') return ['Offline. Monitoring resumes automatically.', 'warn'];
  if (state.status === 'rate') return ['Drive is rate limiting requests. Retrying shortly.', 'warn'];
  if (state.status === 'error') return [state.error || 'Something went wrong. Retrying.', 'warn'];
  return null;
}

function render() {
  const on = settings.enabled;
  $('#power').classList.toggle('on', on);
  $('#power').setAttribute('aria-checked', on);
  $('#onlabel').textContent = on ? 'On' : 'Off';
  $('.onoff').classList.toggle('off', !on);
  $('#checknow').disabled = !on;

  $('#avatar').textContent = initials();
  $('#email').textContent = settings.account?.email || 'Not connected';
  $('#switch').textContent = settings.account ? 'Switch' : 'Connect';

  const n = noteText();
  $('#note').hidden = !n;
  if (n) { $('#note').textContent = n[0]; $('#note').className = 'note ' + n[1]; }

  renderWatches();

  $('#sDone').textContent = files.filter((r) => r.status === 'downloaded').length;
  $('#sFail').textContent = files.filter((r) => r.status === 'failed').length;
  $('#nswitch').classList.toggle('on', settings.notifications.master);
  $('#nswitch').setAttribute('aria-checked', settings.notifications.master);
  tickCountdown();
  renderList();
}

function tickCountdown() {
  const live = settings.enabled && !state.paused && state.status !== 'offline';
  if (!live) { $('#sNext').textContent = '—'; return; }
  if (settings.interval.manual) { $('#sNext').textContent = 'Manual'; return; }
  $('#sNext').textContent = fmtSecs(Math.max(0, Math.ceil(((state.nextCheckAt || 0) - Date.now()) / 1000)));
}
setInterval(tickCountdown, 1000);

/* ---------- watched folders and files ---------- */
function ensureCounts() {
  for (const w of settings.watches) {
    if (w.status !== 'pending' || w.kind !== 'folder' || counts[w.id]) continue;
    counts[w.id] = 'loading';
    send({ type: 'previewWatch', id: w.id, countOnly: true }).then((res) => {
      counts[w.id] = res?.ok ? { count: res.count, bytes: res.bytes } : 'error';
      renderWatches();
    });
  }
}

function renderWatches() {
  ensureCounts();
  $('#watches').innerHTML = settings.watches.map((w) => {
    const icon = svg(w.kind === 'folder' ? 'folder' : 'file');
    if (w.status === 'pending') {
      const c = counts[w.id];
      const info = w.kind === 'file' ? 'Download this file and keep it up to date?'
        : `Download <b>everything</b> in this folder?<span class="count">${
          c === 'loading' || !c ? 'Counting files…' : c === 'error' ? 'Could not count the files.'
            : `${c.count.toLocaleString()} file${c.count === 1 ? '' : 's'}, ${fmtBytes(c.bytes)}`}</span>`;
      const buttons = w.kind === 'file'
        ? '<button class="btn primary" data-act="yes">Yes, download</button><button class="btn" data-act="cancel">Cancel</button>'
        : '<button class="btn primary" data-act="yes">Yes, download all</button><button class="btn" data-act="choose">No, let me choose</button><button class="btn" data-act="cancel">Cancel</button>';
      return `<div class="wcard pending" data-id="${esc(w.id)}"><div class="wrow"><span class="ic">${icon}</span><div class="wmeta"><div class="wname" title="${esc(w.name)}">${esc(w.name)}</div></div></div><div class="ask">${info}</div><div class="btnrow">${buttons}</div></div>`;
    }
    const sub = w.problem ? `<div class="wsub bad" title="${esc(w.problem)}">${esc(w.problem)}</div>`
      : `<div class="wsub">Watching ${w.kind}</div>`;
    const choose = w.kind === 'folder' ? `<button class="iconbtn" data-act="adjust" title="Choose files" aria-label="Choose files">${svg('list')}</button>` : '';
    return `<div class="wcard" data-id="${esc(w.id)}"><div class="wrow"><span class="ic">${icon}</span><div class="wmeta"><div class="wname" title="${esc(w.name)}">${esc(w.name)}</div>${sub}</div>${choose}<button class="iconbtn" data-act="remove" title="Stop watching" aria-label="Stop watching">${svg('close')}</button></div></div>`;
  }).join('');
}

function openSelect(id) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`select.html?watch=${encodeURIComponent(id)}`) });
  window.close();
}

$('#watches').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.closest('.wcard').dataset.id;
  const act = b.dataset.act;
  if (act === 'choose' || act === 'adjust') return openSelect(id);
  if (act === 'remove' && !confirm('Stop watching this and remove its history from the list? Files already saved on your computer are kept.')) return;
  b.disabled = true;
  const res = await send({ type: act === 'yes' ? 'confirmWatch' : 'removeWatch', id, mode: 'all' });
  if (res && !res.ok) showNote(res.error);
});

/* ---------- activity list ---------- */
function renderList() {
  const rows = files
    .map((r) => ({ r, k: kindOf(r) }))
    .filter(({ k }) => filter === 'all' || (filter === 'failed' && k === 'failed') || (filter === 'skipped' && k === 'skipped'))
    .sort((a, b) => b.r.ts - a.r.ts).slice(0, 80);
  if (!rows.length) {
    const active = settings.watches.some((w) => w.status === 'active');
    const msg = !settings.watches.length ? 'Add a folder or file to start. New files will appear here.'
      : !active ? 'Answer the question above to start downloading.'
      : filter !== 'all' ? 'Nothing here.' : 'Waiting for new files.';
    $('#list').innerHTML = `<li class="empty">${msg}</li>`;
    return;
  }
  $('#list').innerHTML = rows.map(({ r, k }) => {
    let sub, act;
    if (k === 'done') {
      sub = `<div class="sub">${esc(r.dir)}</div>`;
      act = `<button class="iconbtn redl" data-act="redownload" title="Download again"><span class="chk">${svg('check')}</span><span class="ref">${svg('refresh')}</span></button>`;
    } else if (k === 'failed') {
      sub = `<div class="sub bad" title="${esc(r.reason)}">${esc(r.reason || 'Download failed')}</div>`;
      act = `<button class="link" data-act="retry">Retry</button>`;
    } else if (k === 'skipped') {
      sub = `<div class="sub">${esc(r.skipNote || r.reason || 'Already downloaded')}</div>`;
      act = r.status === 'skipped' ? '' : `<button class="iconbtn" data-act="redownload" title="Download again">${svg('copy')}</button>`;
    } else {
      const label = r.status === 'pending' ? 'Downloading…' : r.status === 'queued' ? 'Waiting…' : `Retrying (${r.reason || 'error'})`;
      sub = `<div class="sub">${esc(label)}</div>`;
      act = `<button class="link" data-act="cancel">Cancel</button>`;
    }
    return `<li class="row" data-id="${esc(r.id)}"><span class="fi">${svg(iconFor(r.saveName))}</span><div class="meta"><div class="name" title="${esc(r.path)}">${esc(r.saveName)}</div>${sub}</div><div class="act">${act}</div></li>`;
  }).join('');
}

/* ---------- events ---------- */
$('#list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const res = await send({ type: b.dataset.act, id: b.closest('.row').dataset.id });
  if (res && !res.ok) showNote(res.error);
});
$('#pills').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-f]'); if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('#pills button[data-f]').forEach((x) => x.classList.toggle('on', x === b));
  renderList();
});
function showNote(msg) {
  $('#note').hidden = false; $('#note').className = 'note'; $('#note').textContent = msg;
  setTimeout(render, 4000);
}
$('#power').addEventListener('click', async () => {
  const res = await send({ type: 'setEnabled', enabled: !settings.enabled });
  if (res && !res.ok) showNote(res.error);
});
$('#checknow').addEventListener('click', async () => {
  const res = await send({ type: 'checkNow' });
  if (res && !res.ok) showNote(res.error);
});
$('#nswitch').addEventListener('click', () => send({ type: 'saveSettings', patch: { notifications: { master: !settings.notifications.master } } }));
$('#gear').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('#switch').addEventListener('click', async () => {
  const res = await send({ type: settings.account ? 'switchAccount' : 'connect' });
  if (res && !res.ok) showNote(res.error);
});

/* ---------- add a folder or file ---------- */
const input = $('#finput'), drop = $('#drop'), ferr = $('#ferr');
const looksLikeLink = (s) => /^https?:\/\//i.test(s) || /(drive|docs)\.google\.com/i.test(s);
const setErr = (m, info) => { ferr.hidden = !m; ferr.textContent = m || ''; ferr.classList.toggle('info', !!info); };
const hideDrop = () => { drop.hidden = true; drop.innerHTML = ''; };

async function choose(item) {
  hideDrop(); setErr('');
  const res = await send({ type: 'addWatch', ...item });
  input.value = '';
  if (res && !res.ok) setErr(res.error);
}

async function onInput() {
  const text = input.value.trim(), seq = ++searchSeq;
  hideDrop(); setErr('');
  if (!text) return;
  if (looksLikeLink(text) || /^[\w-]{25,}$/.test(text)) {
    setErr('Checking link…', true);
    const res = await send({ type: 'resolveInput', text });
    if (seq !== searchSeq) return;
    if (res?.ok) return choose(res.item);
    return setErr(res?.error || 'Could not check that link.');
  }
  if (text.length < 2) return;
  setErr('Searching…', true);
  const res = await send({ type: 'searchFolders', text });
  if (seq !== searchSeq) return;
  setErr(res?.ok ? '' : res?.error || 'Search failed.');
  if (!res?.ok) return;
  drop.hidden = false;
  drop.innerHTML = res.results.length
    ? res.results.map((f, i) => `<li tabindex="0" data-i="${i}"><span class="ic">${svg(f.kind === 'folder' ? 'folder' : 'file')}</span><div class="t"><div class="n">${esc(f.name)}</div><div class="l">${esc(f.location)}</div></div></li>`).join('')
    : '<li class="none">Nothing matches.</li>';
  drop._results = res.results;
}
let deb; input.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(onInput, 350); });
input.addEventListener('paste', () => setTimeout(onInput, 0));
input.addEventListener('keydown', (e) => { if (e.key === 'Enter') onInput(); if (e.key === 'Escape') hideDrop(); if (e.key === 'ArrowDown') drop.querySelector('li[tabindex]')?.focus(); });
drop.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) choose(drop._results[li.dataset.i]); });
drop.addEventListener('keydown', (e) => {
  const li = e.target.closest('li[data-i]'); if (!li) return;
  if (e.key === 'Enter') choose(drop._results[li.dataset.i]);
  if (e.key === 'ArrowDown') li.nextElementSibling?.focus();
  if (e.key === 'ArrowUp') (li.previousElementSibling || input).focus();
});
document.addEventListener('click', (e) => { if (!e.target.closest('#field')) hideDrop(); });

load();
