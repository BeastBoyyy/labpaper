// Page-speed check: loads each page in headless Chrome/Edge as an old lab PC on a busy school network would
// (empty cache, 4x slower CPU, 1.6 Mbit/s, 150 ms round trip) and reports Core Web Vitals.
// Usage: node scripts/perf.mjs [base URL]        (default https://ctlab.pages.dev)
// Fails (exit 1) if a page misses Google's "good" mark: LCP < 2.5 s, CLS < 0.1.
// ponytail: INP needs real clicks, so it is not measured here; check it by hand in DevTools if a page feels slow.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = (process.argv[2] || 'https://ctlab.pages.dev').replace(/\/$/, '');
const PAGES = ['/', '/teacher'];
const LIMIT = { lcp: 2500, cls: 0.1 };

const browser = [process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
if (!browser) { console.error('No Chrome or Edge found. Set CHROME=<path to the browser>.'); process.exit(2); }

const profile = mkdtempSync(join(tmpdir(), 'ct-perf-'));
const proc = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1366,768', 'about:blank']);
const wsUrl = await new Promise((ok, bad) => {
  let err = '';
  proc.stderr.on('data', (d) => { err += d; const m = err.match(/ws:\/\/[^\s]+/); if (m) ok(m[0]); });
  setTimeout(() => bad(new Error('Browser did not start:\n' + err)), 15000);
});
const port = new URL(wsUrl).port;

// Collected inside the page from the very first byte.
const OBSERVE = `window.__perf = { lcp: 0, cls: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) __perf.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) __perf.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });`;

async function measure(path) {
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
  let id = 0;
  const waiting = new Map(), events = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); } else events.push(msg.method);
  });
  const send = (method, params = {}) => new Promise((ok) => { const n = ++id; waiting.set(n, ok); ws.send(JSON.stringify({ id: n, method, params })); });

  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
  await send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVE });
  await send('Page.navigate', { url: base + path });
  for (let t = 0; !events.includes('Page.loadEventFired') && t < 300; t++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 3000)); // let late shifts and the API call land
  const { result } = await send('Runtime.evaluate', { returnByValue: true, expression: `({
    ...__perf,
    fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0,
    kb: performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation')).reduce((a, r) => a + r.transferSize, 0) / 1024,
    blocking: performance.getEntriesByType('resource').filter((r) => r.renderBlockingStatus === 'blocking').map((r) => r.name.split('?')[0]) })` });
  ws.close();
  await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`);
  return result.result.value;
}

let failed = false;
try {
  console.log(`${base}  (empty cache, 4x CPU slowdown, 1.6 Mbit/s, 150 ms RTT)\n`);
  for (const path of PAGES) {
    let r = await measure(path);
    if (!r.fcp) r = await measure(path); // headless now and then records no paint at all: try once more
    const bad = !r.fcp || r.lcp > LIMIT.lcp || r.cls > LIMIT.cls;
    failed ||= bad;
    console.log(`${bad ? 'FAIL' : 'ok  '} ${path.padEnd(10)} FCP ${(r.fcp / 1000).toFixed(2)} s · LCP ${(r.lcp / 1000).toFixed(2)} s · CLS ${r.cls.toFixed(3)} · ${r.kb.toFixed(0)} KB`);
    if (r.blocking.length) console.log(`     render-blocking: ${r.blocking.join(', ')}`);
  }
} finally {
  proc.kill();
  setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);
}
console.log(failed ? '\nperf FAILED' : '\nperf OK');
process.exitCode = failed ? 1 : 0;
