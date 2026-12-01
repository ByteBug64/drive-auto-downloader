// Service worker: lifecycle, the timed check, Drive scanning, and popup/options/selection-page messages.
import * as D from './drive-api.js';
import * as T from './tracker.js';
import * as DL from './downloader.js';
import { notify } from './notifications.js';

const FULL_SCAN_MS = 10 * 60 * 1000;
const ALARM = 'dad-revive';
const FILES_DIR = 'Drive files'; // where single watched files are saved
const MAX_PREVIEW = 50000;
let running = false;
const misses = new Set();

const dirName = (w) => (w.kind === 'file' ? FILES_DIR : w.name);
const activeOf = (s) => s.watches.filter((w) => w.status === 'active');

/* ---------- loop (offscreen timer + 30 s alarm backup) ---------- */
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['WORKERS'], justification: 'Runs the timer that checks Google Drive.',
    });
  } catch (e) { if (!/single|exist/i.test(e.message)) console.warn(e); }
}
async function startLoop() {
  const ms = T.intervalMs(await T.getSettings());
  if (ms === null) return stopLoop(); // manual mode: no timer at all
  await ensureOffscreen();
  await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  chrome.runtime.sendMessage({ type: 'configure', intervalMs: ms }).catch(() => {});
}
async function stopLoop() {
  await chrome.alarms.clear(ALARM);
  try { await chrome.offscreen.closeDocument(); } catch { /* not open */ }
}
async function init() {
  const s = await T.getSettings();
  if (s.enabled && activeOf(s).length) await startLoop(); else await stopLoop();
}

async function onTick() {
  const s = await T.getSettings();
  if (!s.enabled) return stopLoop();
  const ms = T.intervalMs(s);
  await T.patchState({ lastTick: Date.now(), nextCheckAt: ms === null ? 0 : Date.now() + ms });
  runCheck();
}

chrome.runtime.onInstalled.addListener(async () => {
  await T.saveSettings({}); // saves defaults and migrates version 1.0 settings
  init();
});
chrome.runtime.onStartup.addListener(init);
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== ALARM) return;
  const s = await T.getSettings();
  if (!s.enabled) return stopLoop();
  const ms = T.intervalMs(s);
  if (ms === null) return;
  await ensureOffscreen();
  const st = await T.getState();
  if (Date.now() - st.lastTick > ms * 2.5 + 60000) onTick(); // loop stalled: revive
});
chrome.downloads.onChanged.addListener((d) => DL.onDownloadChanged(d));

/* ---------- Drive helpers ---------- */
async function folderInfo(id) {
  const c = T.getCachedFolder(id);
  if (c) return c;
  if (misses.has(id)) return null;
  try {
    const f = await D.getFile(id, 'id,name,parents,trashed');
    if (f.trashed) { misses.add(id); return null; }
    const info = { name: f.name, parents: f.parents || [] };
    T.cacheFolder(id, info);
    return info;
  } catch (e) {
    if (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN') { misses.add(id); return null; }
    throw e;
  }
}

// Walks up from a folder until it reaches one of the watched folders.
// Returns { watch, rel } (rel = folder names below the watch), or null when outside every watch.
async function locate(parentId, watches) {
  const names = [];
  let id = parentId;
  for (let i = 0; i < 60 && id; i++) {
    const w = watches.find((x) => x.kind === 'folder' && x.id === id);
    if (w) return { watch: w, rel: names.reverse() };
    const info = await folderInfo(id);
    if (!info) return null;
    names.push(info.name);
    id = info.parents?.[0];
  }
  return null;
}

async function assertEnabled() {
  if (!(await T.getSettings()).enabled) throw new D.DriveError('ABORT', 'Monitoring switched off');
}
async function assertActive(watchId) {
  const s = await T.getSettings();
  if (!s.enabled || !s.watches.some((w) => w.id === watchId && w.status === 'active')) {
    throw new D.DriveError('ABORT', 'Watch list changed');
  }
}
async function patchWatch(id, patch) {
  const s = await T.getSettings();
  await T.saveSettings({ watches: s.watches.map((w) => (w.id === id ? { ...w, ...patch } : w)) });
}
async function markProblem(w, message) {
  if (w.problem === message) return;
  await patchWatch(w.id, { problem: message });
  await notify('failed', 'Drive Auto Downloader', `${w.name}: ${message}`);
}

function contentChanged(rec, f) {
  if (f.md5Checksum && rec.md5) return f.md5Checksum !== rec.md5;
  if (rec.native) return f.modifiedTime !== rec.modifiedTime && f.name === rec.name; // renames also bump modifiedTime
  return false;
}

// fileWatch is set when the file itself is a watched item (not found through a folder).
async function handleFile(f, source, watches, fileWatch = null) {
  let watch, rel;
  if (fileWatch) { watch = fileWatch; rel = []; }
  else {
    const loc = await locate(f.parents?.[0], watches);
    if (!loc) return; // outside every watch: never touched
    ({ watch, rel } = loc);
  }
  if (T.isIgnored(f.id)) return; // the user chose not to download this one
  const opts = { watchName: dirName(watch), watchId: watch.id };
  const rec = T.getFile(f.id);
  if (!rec) return DL.queueFile(f, rel, opts);
  if (contentChanged(rec, f)) return DL.queueFile(f, rel, { ...opts, isUpdate: true });
  if (rec.status !== 'downloaded') return; // in progress, failed (use Retry) or skipped
  const key = rel.join('/');
  if (source === 'change' && (rec.name !== f.name || rec.driveDir !== key)) {
    // Renamed or moved in Drive: keep the local copy as it is.
    rec.name = f.name; rec.driveDir = key;
    if (rec.native) rec.modifiedTime = f.modifiedTime;
    rec.skipNote = 'Already downloaded'; rec.ts = Date.now();
    await T.putFile(rec);
    await notify('skipped', 'Already downloaded',
      `${rec.saveName} was renamed or moved in Drive. The local copy was left as it is.`);
  }
}

async function scanTree(startId, watch, map, watches) {
  const queue = [startId];
  while (queue.length) {
    await assertActive(watch.id);
    const id = queue.shift();
    let pt;
    do {
      const r = await D.listChildren(id, pt);
      for (const f of r.files || []) {
        if (f.mimeType === D.FOLDER_MIME) {
          map[f.id] = id;
          T.cacheFolder(f.id, { name: f.name, parents: [id] });
          queue.push(f.id);
        } else await handleFile({ ...f, parents: [id] }, 'scan', watches);
      }
      pt = r.nextPageToken;
    } while (pt);
  }
}

// Fetches a watched item and turns "gone" situations into a FOLDER error for that one watch.
async function checkWatchItem(w) {
  const what = w.kind === 'folder' ? 'folder' : 'file';
  try {
    const f = await D.getFile(w.id);
    if (f.trashed) throw new D.DriveError('FOLDER', `This ${what} is in the Drive trash.`);
    return f;
  } catch (e) {
    if (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN') {
      throw new D.DriveError('FOLDER', `This ${what} was deleted or is no longer accessible.`);
    }
    throw e;
  }
}

async function fullScan(s) {
  const watches = activeOf(s);
  const st = await T.getState();
  const startToken = st.pageToken ? null : await D.getStartPageToken(); // taken before scanning so nothing is missed
  const map = {};
  for (const w of watches) {
    try {
      await assertActive(w.id);
      const f = await checkWatchItem(w);
      if (w.kind === 'folder') await scanTree(w.id, w, map, watches);
      else await handleFile(f, 'scan', watches, w);
      if (w.problem) await patchWatch(w.id, { problem: null });
    } catch (e) {
      if (e.code === 'FOLDER') { await markProblem(w, e.message); continue; }
      throw e;
    }
  }
  const folders = T.getFolders();
  Object.keys(folders).forEach((k) => delete folders[k]);
  Object.assign(folders, map);
  await T.saveFolders();
  await T.patchState({ lastFullScan: Date.now(), ...(startToken ? { pageToken: startToken } : {}) });
}

async function handleChange(ch, watches, map) {
  const f = ch.file;
  const direct = watches.find((w) => w.id === ch.fileId);
  if (direct) {
    if (ch.removed || f?.trashed) {
      await markProblem(direct, `This ${direct.kind} was deleted or is no longer accessible.`);
      return;
    }
    if (direct.problem) { await patchWatch(direct.id, { problem: null }); await T.patchState({ lastFullScan: 0 }); }
    if (direct.kind === 'file') await handleFile(f, 'change', watches, direct);
    return;
  }
  if (ch.removed || !f || f.trashed) return;
  if (f.mimeType === D.FOLDER_MIME) {
    T.cacheFolder(f.id, { name: f.name, parents: f.parents || [] });
    const parent = f.parents?.[0];
    if (!(await locate(parent, watches))) { delete map[f.id]; return; }
    if (map[f.id] !== parent) {
      map[f.id] = parent;
      const loc = await locate(f.id, watches);
      if (loc) await scanTree(f.id, loc.watch, map, watches); // new or moved-in subfolder
    }
    return;
  }
  await handleFile(f, 'change', watches);
}

async function processChanges(s) {
  let token = (await T.getState()).pageToken;
  const map = T.getFolders();
  const watches = activeOf(s);
  for (;;) {
    await assertEnabled();
    let r;
    try { r = await D.listChanges(token); }
    catch (e) {
      if ([400, 404, 410].includes(e.status)) { await T.patchState({ pageToken: null }); return; } // stale token: rescan next time
      throw e;
    }
    for (const ch of r.changes || []) await handleChange(ch, watches, map);
    await T.saveFolders();
    if (r.nextPageToken) { token = r.nextPageToken; await T.patchState({ pageToken: token }); }
    else { await T.patchState({ pageToken: r.newStartPageToken }); break; }
  }
}

/* ---------- the check ---------- */
async function runCheck() {
  if (running) return; // lock: never overlap
  running = true;
  try {
    const s = await T.getSettings();
    const st0 = await T.getState();
    if (!s.enabled || !activeOf(s).length || st0.paused) return;
    if (navigator.onLine === false) { await T.patchState({ status: 'offline' }); return; }
    misses.clear();
    await DL.reconcilePending();
    await DL.processRetries();
    const st = await T.getState();
    if (!st.pageToken || Date.now() - st.lastFullScan > FULL_SCAN_MS) await fullScan(s);
    else await processChanges(s);
    await DL.pumpQueue();
    await DL.flushSuccess();
    await T.patchState({ status: 'ok', lastCheck: Date.now(), error: null });
  } catch (e) {
    await onCheckError(e);
  } finally {
    running = false;
    await T.saveFolderCache();
  }
}

async function pause(reason, message) {
  await T.patchState({ paused: { reason, message }, status: 'paused' });
  await notify('failed', 'Drive Auto Downloader paused', message);
}
async function onCheckError(e) {
  console.warn('Drive check failed:', e);
  switch (e.code) {
    case 'ABORT': return;
    case 'NETWORK': return T.patchState({ status: 'offline' }); // resumes automatically
    case 'RATE': return T.patchState({ status: 'rate' });
    case 'AUTH': return pause('auth', 'Google sign-in is needed. Open the extension and press Connect.');
    default: return T.patchState({ status: 'error', error: e.message });
  }
}

/* ---------- account + messages ---------- */
async function ensureAuth() {
  try { await D.getToken(false); } catch { await D.getToken(true); }
  const s = await T.getSettings();
  if (!s.account) await refreshAccount();
}
async function refreshAccount() {
  try {
    const { user } = await D.getAbout();
    await T.saveSettings({ account: { email: user.emailAddress, name: user.displayName } });
    return user;
  } catch { return null; }
}

async function searchItemResults(text) {
  const out = [];
  for (const f of await D.searchItems(text)) {
    const kind = f.mimeType === D.FOLDER_MIME ? 'folder' : 'file';
    let location;
    if (f.driveId) location = 'Shared drive';
    else if (f.ownedByMe) {
      const info = f.parents?.[0] ? await folderInfo(f.parents[0]).catch(() => null) : null;
      location = info && info.name !== 'My Drive' ? `My Drive / ${info.name}` : 'My Drive';
    } else location = f.owners?.[0]?.displayName ? `Shared with me (${f.owners[0].displayName})` : 'Shared with me';
    out.push({ id: f.id, name: f.name, kind, location });
  }
  return out;
}

async function setEnabled({ enabled }) {
  const s = await T.getSettings();
  if (enabled) {
    if (!activeOf(s).length) return { ok: false, error: 'Add a folder or file first, then choose what to download.' };
    try { await ensureAuth(); } catch { return { ok: false, error: 'Google sign-in was not completed.' }; }
    await T.saveSettings({ enabled: true });
    const ms = T.intervalMs(await T.getSettings());
    await T.patchState({ paused: null, status: 'idle', error: null, nextCheckAt: ms === null ? 0 : Date.now() + ms });
    await startLoop();
    runCheck();
  } else {
    await T.saveSettings({ enabled: false });
    await T.patchState({ status: 'idle', nextCheckAt: 0 });
    await stopLoop();
  }
  return { ok: true };
}

async function redownload({ id }) {
  const s = await T.getSettings();
  const rec = T.getFile(id);
  const watches = activeOf(s);
  if (!watches.length) return { ok: false, error: 'No watched folder or file.' };
  let meta;
  try { meta = await D.getFile(id); }
  catch (e) { return { ok: false, error: e.code === 'NOT_FOUND' ? 'This file no longer exists in Drive.' : e.message }; }
  if (meta.trashed) return { ok: false, error: 'This file is in the Drive trash.' };
  const direct = watches.find((w) => w.kind === 'file' && w.id === id) || (rec && watches.find((w) => w.id === rec.watchId && w.kind === 'file'));
  let watch, rel;
  if (direct) { watch = direct; rel = []; }
  else {
    const loc = await locate(meta.parents?.[0], watches);
    if (!loc) return { ok: false, error: 'This file is no longer in a watched folder.' };
    ({ watch, rel } = loc);
  }
  await DL.queueFile(meta, rel, { watchName: dirName(watch), watchId: watch.id });
  await DL.pumpQueue();
  return { ok: true };
}

// Lists a watched folder (or file) so the user can see what is in it.
async function previewWatch({ id, countOnly = false }) {
  const s = await T.getSettings();
  const w = s.watches.find((x) => x.id === id);
  if (!w) return { ok: false, error: 'That item is no longer in your list.' };
  await ensureAuth();
  const files = [];
  let count = 0, bytes = 0, truncated = false;
  const add = (f, path) => {
    count++; bytes += Number(f.size) || 0;
    if (countOnly) return;
    const rec = T.getFile(f.id);
    files.push({
      id: f.id, name: f.name, path, mime: f.mimeType || '', size: Number(f.size) || 0,
      blocked: f.capabilities?.canDownload === false,
      status: rec?.status === 'downloaded' ? 'downloaded' : T.isIgnored(f.id) ? 'ignored' : 'new',
    });
  };
  if (w.kind === 'file') add(await D.getFile(id), '');
  else {
    const queue = [{ id, path: '' }];
    scan: while (queue.length) {
      const cur = queue.shift();
      let pt;
      do {
        const r = await D.listChildren(cur.id, pt);
        for (const f of r.files || []) {
          if (f.mimeType === D.FOLDER_MIME) queue.push({ id: f.id, path: cur.path ? `${cur.path}/${f.name}` : f.name });
          else if (f.mimeType !== 'application/vnd.google-apps.shortcut') add(f, cur.path);
          if (count >= MAX_PREVIEW) { truncated = true; break scan; }
        }
        pt = r.nextPageToken;
      } while (pt);
    }
  }
  return { ok: true, watch: { id: w.id, name: w.name, kind: w.kind, status: w.status }, files, count, bytes, truncated };
}

async function confirmWatch({ id, mode, selected = [], ignore = [] }) {
  const s = await T.getSettings();
  const w = s.watches.find((x) => x.id === id);
  if (!w) return { ok: false, error: 'That item is no longer in your list.' };
  if (mode === 'selected') await T.addIgnored(id, ignore); // everything the user did not tick
  if (mode === 'adjust') await T.removeIgnored(selected); // files ticked later are no longer skipped
  await patchWatch(id, { status: 'active', problem: null });
  await T.patchState({ lastFullScan: 0 }); // make the next check scan everything
  if (!s.enabled) {
    const res = await setEnabled({ enabled: true });
    if (!res.ok) return res;
  } else {
    await startLoop();
    runCheck();
  }
  return { ok: true };
}

async function removeWatch({ id }) {
  const s = await T.getSettings();
  await DL.cancelWatch(id);
  await T.removeFilesByWatch(id);
  await T.clearIgnoredFor(id);
  const watches = s.watches.filter((w) => w.id !== id);
  await T.saveSettings({ watches });
  if (!watches.some((w) => w.status === 'active') && s.enabled) await setEnabled({ enabled: false });
  return { ok: true };
}

const NOT_FOUND_MSG = "Can't open that. Check the link and your access.";
const handlers = {
  setEnabled,
  redownload,
  retry: redownload,
  previewWatch,
  confirmWatch,
  removeWatch,
  async cancel({ id }) { await DL.cancelFile(id); return { ok: true }; },
  async saveSettings({ patch }) {
    await T.saveSettings(patch);
    if (patch.interval) {
      const s = await T.getSettings();
      if (s.enabled) {
        const ms = T.intervalMs(s);
        await T.patchState({ nextCheckAt: ms === null ? 0 : Date.now() + ms });
        await startLoop();
      }
    }
    return { ok: true };
  },
  async connect() { await ensureAuth(); return { ok: true }; },
  async getConfig() { return { ok: true, intervalMs: T.intervalMs(await T.getSettings()) }; },
  async checkNow() {
    const s = await T.getSettings();
    if (!s.enabled) return { ok: false, error: 'Switch the extension on first.' };
    await T.patchState({ lastTick: Date.now() });
    runCheck();
    return { ok: true };
  },
  async testNotification() {
    const err = await new Promise((res) => chrome.notifications.create(
      'dad-test-' + Date.now(),
      { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Test notification', message: 'If you can see this, notifications are working.' },
      () => res(chrome.runtime.lastError?.message || null),
    ));
    return err ? { ok: false, error: err } : { ok: true };
  },
  async resolveInput({ text }) {
    const p = D.parseDriveLink(text);
    if (!p) return { ok: false, error: "That doesn't look like a Drive link. Paste a folder or file link." };
    try {
      await ensureAuth();
      let f = await D.getFile(p.id, 'id,name,mimeType,trashed,shortcutDetails(targetId,targetMimeType)');
      if (f.mimeType === 'application/vnd.google-apps.shortcut' && f.shortcutDetails?.targetId) {
        f = await D.getFile(f.shortcutDetails.targetId, 'id,name,mimeType,trashed');
      }
      if (f.trashed) return { ok: false, error: 'That item is in the Drive trash.' };
      return { ok: true, item: { id: f.id, name: f.name, kind: f.mimeType === D.FOLDER_MIME ? 'folder' : 'file' } };
    } catch (e) {
      if (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN') return { ok: false, error: NOT_FOUND_MSG };
      throw e;
    }
  },
  async searchFolders({ text }) {
    await ensureAuth();
    return { ok: true, results: await searchItemResults(text) };
  },
  async addWatch({ id, name, kind }) {
    const s = await T.getSettings();
    if (s.watches.some((w) => w.id === id)) return { ok: false, error: 'You are already watching that.' };
    await T.saveSettings({ watches: [...s.watches, { id, name, kind, status: 'pending' }] });
    return { ok: true };
  },
  async switchAccount() {
    const old = (await T.getSettings()).account?.email;
    try {
      const t = await D.getToken(false);
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), { method: 'POST' }).catch(() => {});
      await D.dropToken(t);
    } catch { /* no token yet */ }
    try { await chrome.identity.clearAllCachedAuthTokens?.(); } catch { /* older Chrome */ }
    try { await D.getToken(true); } catch { return { ok: false, error: 'Account change was cancelled.' }; }
    const user = await refreshAccount();
    if (old && user && user.emailAddress !== old) { // different account: the old list no longer applies
      await setEnabled({ enabled: false });
      await DL.cancelAllActive();
      await T.clearTracking();
      await T.saveSettings({ watches: [] });
    }
    return { ok: true };
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (msg?.type === 'tick') { onTick(); return; }
  const h = handlers[msg?.type];
  if (!h) return;
  (async () => { await T.loadAll(); return h(msg); })()
    .then(respond, (e) => respond({ ok: false, error: e.message || String(e) }));
  return true;
});
