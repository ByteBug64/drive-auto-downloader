// MV3 alarms cannot fire faster than every 30 s, so this hidden page keeps its own timer.
// The interval comes from the user's settings (via the service worker). null = no automatic checks.
let interval = 20000;
let dueAt = 0;
let timer = null;
const CHUNK = 3600000; // wait in 1 hour pieces so very long intervals never overflow setTimeout

const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});

function arm() {
  clearTimeout(timer);
  if (interval === null) return;
  const wait = Math.max(0, Math.min(dueAt - Date.now(), CHUNK));
  timer = setTimeout(() => (Date.now() >= dueAt ? fire() : arm()), wait);
}
function fire() {
  send({ type: 'tick' });
  dueAt = Date.now() + (interval ?? 0);
  arm();
}
function configure(ms) {
  interval = ms;
  dueAt = Date.now() + (ms ?? 0);
  arm();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'configure') configure(msg.intervalMs);
});
window.addEventListener('online', () => { if (interval !== null) fire(); }); // resume right away after a network loss

send({ type: 'getConfig' }).then((r) => {
  interval = r?.intervalMs === undefined ? 20000 : r.intervalMs;
  if (interval !== null) fire();
});
