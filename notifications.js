import { getSettings } from './tracker.js';

// kind: 'failed' | 'skipped' | 'success' | 'updated'. The master switch silences everything.
export async function notify(kind, title, message) {
  const n = (await getSettings()).notifications;
  if (!n.master || !n[kind]) return;
  chrome.notifications.create(`dad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, {
    type: 'basic', iconUrl: 'icons/icon128.png', title, message,
  });
}
