// Thin Google Drive v3 client: auth, retries with exponential backoff, and the few calls we need.
const API = 'https://www.googleapis.com/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';

export class DriveError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'DriveError';
    this.code = code; // AUTH | NETWORK | RATE | NOT_FOUND | FORBIDDEN | SERVER | BAD_REQUEST | FOLDER | ABORT
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function getToken(interactive = false) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (res) => {
      const err = chrome.runtime.lastError;
      const token = typeof res === 'string' ? res : res?.token;
      if (err || !token) return reject(new DriveError('AUTH', err?.message || 'Not signed in'));
      resolve(token);
    });
  });
}

export function dropToken(token) {
  return new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, () => resolve()));
}

async function request(path, { params = {}, method = 'GET' } = {}) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
  let refreshed = false;
  for (let attempt = 0; ; attempt++) {
    const token = await getToken(false);
    let res;
    try {
      res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new DriveError('NETWORK', 'Network unavailable');
    }
    if (res.ok) return res.status === 204 ? null : res.json();

    let reason = '';
    try {
      const j = await res.json();
      reason = j?.error?.errors?.[0]?.reason || j?.error?.status || '';
    } catch { /* ignore */ }

    if (res.status === 401) {
      if (!refreshed) { refreshed = true; await dropToken(token); continue; } // expired token: refresh once
      throw new DriveError('AUTH', 'Google session expired', 401);
    }
    const rate = res.status === 429 || (res.status === 403 && /rateLimit|quota/i.test(reason));
    if ((rate || res.status >= 500) && attempt < 5) {
      await sleep(Math.min(30000, 500 * 2 ** attempt) + Math.random() * 300); // exponential backoff
      continue;
    }
    const msg = `Drive API ${res.status}${reason ? ': ' + reason : ''}`;
    if (rate) throw new DriveError('RATE', 'Drive rate limit reached', res.status);
    if (res.status === 404) throw new DriveError('NOT_FOUND', msg, 404);
    if (res.status === 403) throw new DriveError('FORBIDDEN', msg, 403);
    throw new DriveError(res.status >= 500 ? 'SERVER' : 'BAD_REQUEST', msg, res.status);
  }
}

export const FILE_FIELDS =
  'id,name,mimeType,parents,md5Checksum,modifiedTime,size,trashed,capabilities(canDownload),shortcutDetails(targetId,targetMimeType)';

export const getAbout = () => request('/about', { params: { fields: 'user(emailAddress,displayName)' } });

export const getFile = (id, fields = FILE_FIELDS) =>
  request(`/files/${encodeURIComponent(id)}`, { params: { fields, supportsAllDrives: true } });

export async function searchFolders(text) {
  const safe = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `mimeType = '${FOLDER_MIME}' and name contains '${safe}' and trashed = false`;
  const r = await request('/files', {
    params: {
      q, pageSize: 10, corpora: 'allDrives', supportsAllDrives: true, includeItemsFromAllDrives: true,
      fields: 'files(id,name,parents,ownedByMe,driveId,owners(displayName))',
    },
  });
  return r.files || [];
}

export async function searchItems(text) {
  const safe = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const q = `name contains '${safe}' and trashed = false and mimeType != 'application/vnd.google-apps.shortcut'`;
  const r = await request('/files', {
    params: {
      q, pageSize: 15, corpora: 'allDrives', supportsAllDrives: true, includeItemsFromAllDrives: true,
      fields: 'files(id,name,mimeType,parents,ownedByMe,driveId,owners(displayName))',
    },
  });
  // folders first, then files
  return (r.files || []).sort((a, b) => (b.mimeType === FOLDER_MIME) - (a.mimeType === FOLDER_MIME));
}

export const listChildren = (folderId, pageToken) =>
  request('/files', {
    params: {
      q: `'${folderId}' in parents and trashed = false`,
      pageSize: 1000, pageToken, supportsAllDrives: true, includeItemsFromAllDrives: true,
      fields: `nextPageToken,files(${FILE_FIELDS})`,
    },
  });

export const getStartPageToken = () =>
  request('/changes/startPageToken', { params: { supportsAllDrives: true } }).then((r) => r.startPageToken);

export const listChanges = (pageToken) =>
  request('/changes', {
    params: {
      pageToken, pageSize: 200, includeRemoved: true, supportsAllDrives: true, includeItemsFromAllDrives: true,
      fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
    },
  });

// Chrome's downloader streams these URLs to disk, so large files never sit in memory.
export const mediaUrl = (id) => `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;
export const exportUrl = (id, mime) => `${API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(mime)}`;

export function looksLikeLink(text) {
  return /^https?:\/\//i.test(text.trim()) || /(drive|docs)\.google\.com/i.test(text);
}

export function parseDriveLink(text) {
  const s = text.trim();
  let m = s.match(/\/folders\/([\w-]{10,})/);
  if (m) return { id: m[1], kind: 'folder' };
  m = s.match(/\/(?:file|document|spreadsheets|presentation|forms|drawings)\/d\/([\w-]{10,})/);
  if (m) return { id: m[1], kind: 'file' };
  m = s.match(/[?&]id=([\w-]{10,})/);
  if (m) return { id: m[1], kind: 'unknown' };
  if (/^[\w-]{25,}$/.test(s)) return { id: s, kind: 'unknown' };
  return null;
}
