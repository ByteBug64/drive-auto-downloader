// Lets the user tick exactly which files to download from a watched folder.
const $ = (s) => document.querySelector(s);
const send = (m) => chrome.runtime.sendMessage(m);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const watchId = new URLSearchParams(location.search).get('watch');

let files = [], watch = null, firstTime = true;
const selected = new Set();
let query = '', typeFilter = 'all';

function fmtBytes(n) {
  if (!n) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}
function typeOf(f) {
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  if (f.mime.startsWith('image/') || /^(jpe?g|png|gif|webp|svg|bmp|heic|tiff?)$/.test(ext)) return 'image';
  if (f.mime.startsWith('video/') || /^(mp4|mov|mkv|avi|webm|m4v)$/.test(ext)) return 'video';
  if (f.mime === 'application/pdf' || f.mime.startsWith('application/vnd.google-apps.') || /^(pdf|docx?|xlsx?|pptx?|txt|rtf|csv|md|odt)$/.test(ext)) return 'doc';
  return 'other';
}
const locked = (f) => f.status === 'downloaded' || f.blocked;

function visible() {
  const q = query.toLowerCase();
  return files.filter((f) => (typeFilter === 'all' || typeOf(f) === typeFilter)
    && (!q || f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)));
}

function render() {
  const vis = visible();
  const groups = new Map();
  for (const f of vis) {
    if (!groups.has(f.path)) groups.set(f.path, []);
    groups.get(f.path).push(f);
  }
  const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  if (!keys.length) { $('#list').innerHTML = '<div class="empty">No files match.</div>'; updateSummary(); return; }
  $('#list').innerHTML = keys.map((k) => {
    const list = groups.get(k);
    const pickable = list.filter((f) => !locked(f));
    const n = pickable.filter((f) => selected.has(f.id)).length;
    const state = pickable.length && n === pickable.length ? 'all' : n ? 'some' : 'none';
    const rows = list.map((f) => {
      const tag = f.status === 'downloaded' ? '<span class="tag">Already downloaded</span>'
        : f.blocked ? '<span class="tag bad">Blocked by owner</span>' : '';
      const on = f.status === 'downloaded' || selected.has(f.id);
      return `<label class="frow${locked(f) ? ' dis' : ''}" data-id="${esc(f.id)}"><input type="checkbox" data-file="${esc(f.id)}" ${on ? 'checked' : ''} ${locked(f) ? 'disabled' : ''}><span class="fname" title="${esc(f.name)}">${esc(f.name)}</span>${tag}<span class="size">${fmtBytes(f.size)}</span></label>`;
    }).join('');
    return `<section class="group"><label class="ghead"><input type="checkbox" data-group="${esc(k)}" data-state="${state}" ${state === 'all' ? 'checked' : ''} ${pickable.length ? '' : 'disabled'}><span class="gname">${esc(k || watch.name)}</span><span class="gcount">${list.length} file${list.length === 1 ? '' : 's'}</span></label>${rows}</section>`;
  }).join('');
  document.querySelectorAll('input[data-group]').forEach((el) => { el.indeterminate = el.dataset.state === 'some'; });
  updateSummary();
}

function updateSummary() {
  let bytes = 0;
  for (const f of files) if (selected.has(f.id) && !locked(f)) bytes += f.size;
  const n = [...selected].filter((id) => !locked(files.find((f) => f.id === id) || {})).length;
  $('#summary').textContent = `${n.toLocaleString()} of ${files.filter((f) => !locked(f)).length.toLocaleString()} selected${bytes ? ` (${fmtBytes(bytes)})` : ''}`;
  $('#go').disabled = false;
}

$('#list').addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.file) { el.checked ? selected.add(el.dataset.file) : selected.delete(el.dataset.file); }
  else if (el.dataset.group !== undefined) {
    for (const f of visible()) if (f.path === el.dataset.group && !locked(f)) el.checked ? selected.add(f.id) : selected.delete(f.id);
  }
  render();
});
$('#q').addEventListener('input', (e) => { query = e.target.value.trim(); render(); });
$('#type').addEventListener('change', (e) => { typeFilter = e.target.value; render(); });
$('#selAll').addEventListener('click', () => { visible().forEach((f) => { if (!locked(f)) selected.add(f.id); }); render(); });
$('#clear').addEventListener('click', () => { visible().forEach((f) => selected.delete(f.id)); render(); });

function closeTab() { chrome.tabs.getCurrent((t) => (t ? chrome.tabs.remove(t.id) : window.close())); }
$('#cancel').addEventListener('click', closeTab);

$('#go').addEventListener('click', async () => {
  const pick = files.filter((f) => selected.has(f.id) && !locked(f)).map((f) => f.id);
  if (firstTime && !pick.length &&
    !confirm('Nothing is ticked. No existing files will be downloaded, only files added to this folder from now on. Continue?')) return;
  $('#go').disabled = true; $('#go').textContent = 'Starting…';
  const ignore = firstTime ? files.filter((f) => !selected.has(f.id) && f.status !== 'downloaded').map((f) => f.id) : [];
  const res = await send({ type: 'confirmWatch', id: watchId, mode: firstTime ? 'selected' : 'adjust', selected: pick, ignore });
  if (res?.ok) {
    $('#sub').textContent = 'Done. Your files are being downloaded. You can close this tab.';
    setTimeout(closeTab, 900);
  } else {
    $('#go').disabled = false; $('#go').textContent = 'Continue';
    $('#warn').hidden = false; $('#warn').textContent = res?.error || 'Something went wrong. Try again.';
  }
});

(async () => {
  const res = await send({ type: 'previewWatch', id: watchId });
  if (!res?.ok) { $('#sub').textContent = res?.error || 'Could not load the list.'; return; }
  watch = res.watch; files = res.files;
  firstTime = watch.status === 'pending';
  $('#title').textContent = `Choose what to download from “${watch.name}”`;
  $('#sub').textContent = firstTime
    ? `${res.count.toLocaleString()} files found. Nothing is ticked: tick the ones you want, then press Continue. Files you leave unticked are skipped. Files added later are still downloaded automatically.`
    : `${res.count.toLocaleString()} files. Tick any file you also want to download now, then press Continue.`;
  if (res.truncated) {
    $('#warn').hidden = false;
    $('#warn').textContent = 'This folder is very large, so only the first files are listed. Files that are not listed will be downloaded automatically.';
  }
  $('#tools').hidden = false;
  render();
})();
