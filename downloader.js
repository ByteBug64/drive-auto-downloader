// Queueing, downloading (via chrome.downloads), retry/backoff and completion handling.
import * as T from './tracker.js';
import * as D from './drive-api.js';
import { notify } from './notifications.js';

const MAX_ACTIVE = 4;
const RETRY_DELAYS = [20000, 60000, 180000]; // 3 automatic retries
const GOOGLE = 'application/vnd.google-apps.';
const OOXML = 'application/vnd.openxmlformats-officedocument.';
const EXPORTS = {
  document: { pdf: ['application/pdf', 'pdf'], docx: [OOXML + 'wordprocessingml.document', 'docx'] },
  spreadsheet: { xlsx: [OOXML + 'spreadsheetml.sheet', 'xlsx'], csv: ['text/csv', 'csv'] },
  presentation: { pptx: [OOXML + 'presentationml.presentation', 'pptx'], pdf: ['application/pdf', 'pdf'] },
  drawing: { png: ['image/png', 'png'] },
};
const SETTING_KEY = { document: 'doc', spreadsheet: 'sheet', presentation: 'slide' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- names ---------- */
export function sanitizeSegment(name) {
  let s = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, (m) => '_'.repeat(m.length))
    .replace(/[. ]+$/, '')
    .trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  if (s.length > 120) {
    const i = s.lastIndexOf('.');
    const ext = i > 0 && s.length - i <= 10 ? s.slice(i) : '';
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s || '_';
}

function classifyFile(meta, formats) {
  const mt = meta.mimeType || '';
  if (mt === D.FOLDER_MIME) return { skip: 'Folder' };
  if (mt === GOOGLE + 'shortcut') return { skip: 'Shortcut skipped' };
  if (mt.startsWith(GOOGLE)) {
    const kind = mt.slice(GOOGLE.length);
    const table = EXPORTS[kind];
    if (!table) return { skip: 'Unsupported Google item' };
    const [exportMime, ext] = table[formats[SETTING_KEY[kind]]] || Object.values(table)[0];
    const saveName = meta.name.toLowerCase().endsWith('.' + ext) ? meta.name : `${meta.name}.${ext}`;
    return { native: true, exportMime, saveName };
  }
  return { native: false, saveName: meta.name };
}

/* ---------- queue ---------- */
export async function queueFile(meta, relDir, { watchName, watchId = null, isUpdate = false } = {}) {
  const settings = await T.getSettings();
  const c = classifyFile(meta, settings.formats);
  const prior = T.getFile(meta.id);
  if (prior?.status === 'pending' && prior.downloadId != null) {
    try { await chrome.downloads.cancel(prior.downloadId); } catch { /* already gone */ }
  }
  const dir = [watchName, ...relDir];
  const saveName = c.saveName || meta.name;
  const rec = {
    ...(prior || {}),
    id: meta.id, name: meta.name, mime: meta.mimeType || '',
    md5: meta.md5Checksum || null, modifiedTime: meta.modifiedTime || null,
    watchName, watchId, relDir, driveDir: relDir.join('/'), dir: dir.join(' / '),
    saveName, path: [...dir, saveName].join('/'),
    native: !!c.native, exportMime: c.exportMime || null,
    ts: Date.now(), retries: 0, retryAt: 0, reason: null, skipNote: null, downloadId: null, isUpdate,
  };
  if (c.skip) {
    rec.status = 'skipped'; rec.reason = c.skip;
    await T.putFile(rec);
    await notify('skipped', 'File skipped', `${meta.name}: ${c.skip}`);
    return;
  }
  if (meta.capabilities?.canDownload === false) {
    rec.status = 'failed'; rec.reason = 'Blocked by owner';
    await T.putFile(rec);
    await notify('failed', 'Download not allowed',
      `${meta.name}: the owner disabled downloading for this file in Drive. It was not downloaded.`);
    return;
  }
  rec.status = 'queued';
  await T.putFile(rec);
}

export async function pumpQueue() {
  const all = T.allFiles();
  let active = all.filter((r) => r.status === 'pending').length;
  const queued = all.filter((r) => r.status === 'queued').sort((a, b) => a.ts - b.ts);
  for (const rec of queued) {
    if (active >= MAX_ACTIVE) break;
    active++;
    await startDownload(rec);
  }
}

async function startDownload(rec) {
  rec.status = 'pending'; rec.ts = Date.now(); rec.downloadId = null;
  await T.putFile(rec);
  try {
    const token = await D.getToken(false);
    const url = rec.native ? D.exportUrl(rec.id, rec.exportMime) : D.mediaUrl(rec.id);
    const filename = [rec.watchName, ...rec.relDir, rec.saveName].map(sanitizeSegment).join('/');
    rec.downloadId = await chrome.downloads.download({
      url, filename, conflictAction: 'uniquify', saveAs: false,
      headers: [{ name: 'Authorization', value: `Bearer ${token}` }],
    });
    await T.putFile(rec);
  } catch (e) {
    const code = e.code === 'AUTH' ? 'SERVER_UNAUTHORIZED' : e.code === 'NETWORK' ? 'NETWORK_FAILED' : 'FATAL';
    await handleFailure(rec, code, e.message);
  }
}

/* ---------- results ---------- */
function describe(code, rec, detail) {
  if (code === 'USER_CANCELED') return ['Cancelled', 'Download cancelled.'];
  if (code === 'SERVER_FORBIDDEN') {
    return rec.native
      ? ['Export failed (10 MB limit?)', 'Google can only export files up to about 10 MB. This file may be too large, or exporting is restricted.']
      : ['Blocked or no access', 'Drive refused the download. The owner may have disabled downloading, or access was removed.'];
  }
  if (code === 'SERVER_BAD_CONTENT') return ['Not found or no access', 'The file was not found in Drive or is no longer accessible.'];
  if (code === 'SERVER_UNAUTHORIZED') return ['Sign-in expired', 'Google sign-in expired. Open the extension and reconnect.'];
  if (code.startsWith('NETWORK')) return ['Network problem', 'The network connection failed.'];
  if (code === 'FILE_NO_SPACE') return ['Disk full', 'There is not enough disk space.'];
  if (code === 'FILE_NAME_TOO_LONG') return ['Path too long', 'The file path is too long for this computer.'];
  if (code === 'FILE_ACCESS_DENIED') return ['Cannot write file', 'Chrome cannot write to the Downloads folder.'];
  if (code === 'FATAL') return ['Download failed', detail || 'The download could not be started.'];
  return ['Download failed', `Unexpected error (${code}).`];
}
const isFatal = (c) =>
  c === 'USER_CANCELED' || c === 'SERVER_BAD_CONTENT' || c === 'FATAL' ||
  (c.startsWith('FILE_') && c !== 'FILE_TRANSIENT_ERROR');

export async function handleFailure(rec, code, detail) {
  if (code === 'SERVER_UNAUTHORIZED') {
    try { await D.dropToken(await D.getToken(false)); } catch { /* will reconnect */ }
  }
  const [short, long] = describe(code, rec, detail);
  rec.downloadId = null;
  const offline = code.startsWith('NETWORK') && navigator.onLine === false;
  if (!isFatal(code) && (offline || rec.retries < RETRY_DELAYS.length)) {
    if (!offline) rec.retries++; // network loss pauses instead of burning retries
    rec.status = 'retrying';
    rec.retryAt = Date.now() + (offline ? 20000 : RETRY_DELAYS[rec.retries - 1]);
    rec.reason = short;
    await T.putFile(rec);
    return;
  }
  rec.status = 'failed'; rec.reason = short; rec.ts = Date.now();
  await T.putFile(rec);
  if (code !== 'USER_CANCELED') {
    await notify('failed', 'Download failed', `${rec.saveName}: ${long}${rec.retries ? ` (after ${rec.retries} retries)` : ''}`);
  }
  await pumpQueue();
  await flushSuccess();
}

async function markDone(rec, item) {
  rec.status = 'downloaded'; rec.reason = null; rec.retries = 0;
  rec.localPath = item?.filename || rec.localPath || null; rec.ts = Date.now(); rec.downloadId = null;
  await T.putFile(rec);
  if (rec.isUpdate) {
    await notify('updated', 'File updated', `${rec.saveName} changed in Drive. The new version was saved to ${rec.dir}.`);
  } else {
    const n = (await T.getSettings()).notifications;
    if (n.master && n.success) {
      if (n.summary) {
        const st = await T.getState();
        await T.patchState({ successBuf: [...(st.successBuf || []), rec.saveName] });
      } else {
        await notify('success', 'Downloaded', rec.path);
      }
    }
  }
  await pumpQueue();
  await flushSuccess();
}

// Sends one batch notification ("5 new files downloaded") once the queue is idle.
export async function flushSuccess() {
  const st = await T.getState();
  const buf = st.successBuf || [];
  if (!buf.length || T.allFiles().some((r) => ['queued', 'pending', 'retrying'].includes(r.status))) return;
  await T.patchState({ successBuf: [] });
  const list = buf.slice(0, 3).join(', ') + (buf.length > 3 ? '…' : '');
  await notify('success', buf.length === 1 ? 'Downloaded' : `${buf.length} new files downloaded`, list);
}

export async function onDownloadChanged(delta) {
  const st = delta.state?.current;
  if (st !== 'complete' && st !== 'interrupted') return;
  await T.loadAll();
  let rec;
  for (let i = 0; i < 5 && !rec; i++) { rec = T.findByDownloadId(delta.id); if (!rec) await sleep(300); }
  if (!rec || rec.status !== 'pending') return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  if (st === 'complete') await markDone(rec, item);
  else await handleFailure(rec, item?.error || delta.error?.current || 'UNKNOWN');
}

// Safety net in case the service worker slept through a download event.
export async function reconcilePending() {
  for (const rec of T.allFiles().filter((r) => r.status === 'pending')) {
    if (rec.downloadId == null) {
      if (Date.now() - rec.ts > 120000) await handleFailure(rec, 'NETWORK_FAILED');
      continue;
    }
    const [item] = await chrome.downloads.search({ id: rec.downloadId });
    if (!item) await handleFailure(rec, 'UNKNOWN');
    else if (item.state === 'complete') await markDone(rec, item);
    else if (item.state === 'interrupted') await handleFailure(rec, item.error || 'UNKNOWN');
  }
}

export async function processRetries() {
  for (const rec of T.allFiles()) {
    if (rec.status === 'retrying' && rec.retryAt <= Date.now()) { rec.status = 'queued'; await T.putFile(rec); }
  }
}

export async function cancelFile(id) {
  const rec = T.getFile(id);
  if (!rec) return;
  if (rec.status === 'pending' && rec.downloadId != null) {
    try { await chrome.downloads.cancel(rec.downloadId); } catch { await handleFailure(rec, 'USER_CANCELED'); }
  } else if (rec.status === 'queued' || rec.status === 'retrying') {
    await handleFailure(rec, 'USER_CANCELED');
  }
}

export async function cancelAllActive() {
  for (const rec of T.allFiles()) {
    if (rec.status === 'pending' && rec.downloadId != null) {
      try { await chrome.downloads.cancel(rec.downloadId); } catch { /* ignore */ }
    }
  }
}

// Cancels any download in progress that belongs to one watched folder or file.
export async function cancelWatch(watchId) {
  for (const rec of T.allFiles()) {
    if (rec.watchId === watchId && rec.status === 'pending' && rec.downloadId != null) {
      try { await chrome.downloads.cancel(rec.downloadId); } catch { /* ignore */ }
    }
  }
}
