const N = ['master', 'failed', 'skipped', 'updated', 'success', 'summary'];
const F = ['doc', 'sheet', 'slide'];
const $ = (id) => document.getElementById(id);
const D = { master: true, failed: true, skipped: true, updated: true, success: true, summary: true };
const I = { value: 20, unit: 'seconds', manual: false };

function hint(i) {
  if (i.manual) return 'Automatic checks are off. Press “Check now” in the popup whenever you want to look for new files.';
  const v = Number(i.value);
  if (!(v > 0)) return '0 means as fast as possible: a new check starts about 1 second after the last one finishes. Very short times use more of Google’s request limit and can cause rate-limit errors.';
  return `Checks for new files every ${v} ${v === 1 ? i.unit.replace(/s$/, '') : i.unit}.`;
}
function readInterval() {
  const raw = $('ivalue').value.trim();
  const v = raw === '' ? 0 : Math.max(0, Number(raw));
  return { value: Number.isFinite(v) ? v : 0, unit: $('iunit').value, manual: $('imanual').checked };
}
function paintInterval(i) {
  $('ivalue').disabled = $('iunit').disabled = i.manual;
  $('irow').classList.toggle('dim', i.manual);
  $('ihint').textContent = hint(i);
}

async function load() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const n = { ...D, ...settings.notifications };
  if ((settings.v ?? 1) < 2) n.success = true; // version 1.0 stored "off" by default
  const f = { doc: 'pdf', sheet: 'xlsx', slide: 'pptx', ...settings.formats };
  const i = { ...I, ...settings.interval };
  N.forEach((k) => ($(k).checked = n[k]));
  F.forEach((k) => ($(k).value = f[k]));
  $('ivalue').value = i.value; $('iunit').value = i.unit; $('imanual').checked = i.manual;
  $('subs').classList.toggle('dim', !n.master);
  paintInterval(i);
}
async function save() {
  const notifications = Object.fromEntries(N.map((k) => [k, $(k).checked]));
  const formats = Object.fromEntries(F.map((k) => [k, $(k).value]));
  const interval = readInterval();
  $('subs').classList.toggle('dim', !notifications.master);
  paintInterval(interval);
  await chrome.runtime.sendMessage({ type: 'saveSettings', patch: { notifications, formats, interval } });
  $('saved').textContent = 'Saved.';
  setTimeout(() => ($('saved').textContent = ''), 1500);
}
[...N, ...F, 'iunit', 'imanual'].forEach((k) => $(k).addEventListener('change', save));
let deb; $('ivalue').addEventListener('input', () => { paintInterval(readInterval()); clearTimeout(deb); deb = setTimeout(save, 500); });
$('test').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'testNotification' });
  $('thint').textContent = res?.ok
    ? 'Sent. If nothing appeared, check that Chrome is allowed to show notifications in your system settings (on Windows: Settings → System → Notifications) and that Focus assist or Do Not Disturb is off.'
    : `Chrome could not show it: ${res?.error || 'unknown error'}`;
});
load();
