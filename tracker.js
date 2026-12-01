// Persistent state. Single writer (the service worker); per-file records live under "f:<fileId>".
export const DEFAULT_SETTINGS = {
  v: 2,
  enabled: false,
  watches: [], // { id, name, kind: 'folder' | 'file', status: 'pending' | 'active', problem? }
  account: null, // { email, name }
  notifications: { master: true, failed: true, skipped: true, success: true, summary: true, updated: true },
  formats: { doc: 'pdf', sheet: 'xlsx', slide: 'pptx' },
  interval: { value: 20, unit: 'seconds', manual: false },
};
const DEFAULT_STATE = {
  pageToken: null, lastFullScan: 0, lastTick: 0, nextCheckAt: 0, lastCheck: 0,
  status: 'idle', error: null, paused: null, successBuf: [],
};

const UNIT_MS = { seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000 };
export const MIN_INTERVAL_MS = 1000; // "0" means as fast as possible; Google's request limits need a 1 s floor

// Milliseconds between automatic checks, or null when the user chose "only when I press Check now".
export function intervalMs(s) {
  const i = s.interval || DEFAULT_SETTINGS.interval;
  if (i.manual) return null;
  const v = Math.max(0, Number(i.value) || 0);
  return Math.max(MIN_INTERVAL_MS, Math.round(v * (UNIT_MS[i.unit] || 1000)));
}

function mergeSettings(s = {}) {
  const out = {
    ...DEFAULT_SETTINGS, ...s,
    notifications: { ...DEFAULT_SETTINGS.notifications, ...s.notifications },
    formats: { ...DEFAULT_SETTINGS.formats, ...s.formats },
    interval: { ...DEFAULT_SETTINGS.interval, ...s.interval },
  };
  if (!Array.isArray(s.watches)) out.watches = [];
  // Version 1.0 watched a single folder: move it into the new list.
  if (s.folder && !out.watches.length) out.watches = [{ id: s.folder.id, name: s.folder.name, kind: 'folder', status: 'active' }];
  delete out.folder;
  // Version 1.0 had "download success" notifications off by default: switch them on once.
  if ((s.v ?? 1) < 2) out.notifications.success = true;
  out.v = 2;
  return out;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return mergeSettings(settings);
}

let settingsQueue = Promise.resolve();
export function saveSettings(patch) {
  const run = settingsQueue.then(async () => {
    const cur = await getSettings();
    const next = {
      ...cur, ...patch,
      notifications: { ...cur.notifications, ...patch.notifications },
      formats: { ...cur.formats, ...patch.formats },
      interval: { ...cur.interval, ...patch.interval },
      v: 2,
    };
    delete next.folder;
    await chrome.storage.local.set({ settings: next });
    return next;
  });
  settingsQueue = run.catch(() => {});
  return run;
}

let files = null, state = null, folderCache = null, folders = null, loading = null, cacheDirty = false;
let ignoredMap = {}, ignoredSet = new Set();

function rebuildIgnored() {
  ignoredSet = new Set(Object.values(ignoredMap).flat());
}

export function loadAll() {
  if (files) return Promise.resolve();
  loading ??= chrome.storage.local.get(null).then((all) => {
    const legacyWatch = all.settings?.folder?.id || null;
    files = new Map();
    for (const [k, v] of Object.entries(all)) {
      if (!k.startsWith('f:')) continue;
      if (!v.watchId && legacyWatch) v.watchId = legacyWatch; // records from version 1.0
      files.set(v.id, v);
    }
    folderCache = all.folderCache || {};
    folders = all.folders || {};
    ignoredMap = all.ignored || {};
    rebuildIgnored();
    state = { ...DEFAULT_STATE, ...(all.state || {}) };
  });
  return loading;
}

export async function getState() { await loadAll(); return state; }
export async function patchState(p) {
  await loadAll();
  state = { ...state, ...p };
  await chrome.storage.local.set({ state });
  return state;
}

export const getFile = (id) => files.get(id);
export const allFiles = () => [...files.values()];
export const findByDownloadId = (dlId) => allFiles().find((r) => r.downloadId === dlId);
export function putFile(rec) {
  files.set(rec.id, rec);
  return chrome.storage.local.set({ ['f:' + rec.id]: rec });
}

// Removes every record that belongs to one watched folder or file; returns them.
export async function removeFilesByWatch(watchId) {
  await loadAll();
  const gone = allFiles().filter((r) => r.watchId === watchId);
  for (const r of gone) files.delete(r.id);
  if (gone.length) await chrome.storage.local.remove(gone.map((r) => 'f:' + r.id));
  return gone;
}

/* Files the user chose NOT to download when they first picked a folder. */
export const isIgnored = (id) => ignoredSet.has(id);
export async function addIgnored(watchId, ids) {
  await loadAll();
  const cur = new Set(ignoredMap[watchId] || []);
  ids.forEach((i) => cur.add(i));
  ignoredMap[watchId] = [...cur];
  rebuildIgnored();
  await chrome.storage.local.set({ ignored: ignoredMap });
}
export async function removeIgnored(ids) {
  await loadAll();
  const rm = new Set(ids);
  for (const k of Object.keys(ignoredMap)) ignoredMap[k] = ignoredMap[k].filter((i) => !rm.has(i));
  rebuildIgnored();
  await chrome.storage.local.set({ ignored: ignoredMap });
}
export async function clearIgnoredFor(watchId) {
  await loadAll();
  delete ignoredMap[watchId];
  rebuildIgnored();
  await chrome.storage.local.set({ ignored: ignoredMap });
}

export const getFolders = () => folders;
export const saveFolders = () => chrome.storage.local.set({ folders });
export const getCachedFolder = (id) => folderCache[id];
export function cacheFolder(id, info) { folderCache[id] = info; cacheDirty = true; }
export async function saveFolderCache() {
  if (!cacheDirty || !folderCache) return;
  cacheDirty = false;
  await chrome.storage.local.set({ folderCache });
}

// Used when the account changes.
export async function clearTracking() {
  await loadAll();
  const keys = [...files.keys()].map((id) => 'f:' + id);
  await chrome.storage.local.remove([...keys, 'folderCache', 'folders', 'ignored']);
  files = new Map(); folderCache = {}; folders = {}; cacheDirty = false;
  ignoredMap = {}; rebuildIgnored();
  state = { ...DEFAULT_STATE };
  await chrome.storage.local.set({ state });
}
