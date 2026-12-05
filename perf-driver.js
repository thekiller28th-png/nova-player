/* Frame-timing probe: same scroll pattern under several CSS variants. */
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const OUT = '/tmp/nova-perf';
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const js = (w, code) => w.webContents.executeJavaScript(code, true);
const say = (k, v) => console.log('PERF', k, JSON.stringify(v));

const PROBE = `(async () => {
  const raf = () => new Promise(r => requestAnimationFrame(r));
  const stat = (d) => { const s = d.slice(5).sort((a, b) => a - b); if (!s.length) return null;
    const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { frames: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), worst: +s[s.length - 1].toFixed(2),
             over16: s.filter(x => x > 16.7).length, over33: s.filter(x => x > 33.3).length,
             fps: +(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(1) }; };
  const run = async (n, step) => { const d = []; let last = performance.now();
    for (let i = 0; i < n; i++) { step && step(i); await raf(); const t = performance.now(); d.push(t - last); last = t; }
    return d; };
  const out = {};
  const view = document.getElementById('view-movies');
  out.idle = stat(await run(60));
  const measure = async () => { view.scrollTop = 0; await raf(); await raf(); return stat(await run(110, () => { view.scrollTop += 40; })); };
  out.grid = await measure();
  return out;
})()`;

const VARIANTS = [
  ['baseline', ''],
  ['border-only', '.poster-art{border:0!important}'],
  ['gradient-bg-only', '.poster-art{background:#0d1219!important}'],
  ['radius-only', '.poster-art{border-radius:0!important}'],
  ['overflow-only', '.poster-art{overflow:visible!important}'],
  ['favblur-off', '.fav-btn{backdrop-filter:none!important}'],
  ['combo-border-bg-fav', '.poster-art{border:0!important;background:#0d1219!important}.fav-btn{backdrop-filter:none!important}'],
  ['combo-all', '.poster-art{border:0!important;background:#0d1219!important;overflow:visible!important}.fav-btn{backdrop-filter:none!important}']
];

app.whenReady().then(async () => {
  await sleep(1800);
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) { say('fatal', 'no window'); return app.quit(); }
  w.setContentSize(1600, 1000);
  await sleep(5000);
  await js(w, `Nova.setView('movies')`); await sleep(3000);
  say('cards', await js(w, `document.querySelectorAll('#view-movies .poster').length`));
  for (const [name, css] of VARIANTS) {
    await js(w, `(() => { const old = document.getElementById('__v'); if (old) old.remove();
      if (${JSON.stringify(css)}.length) { const s = document.createElement('style'); s.id = '__v'; s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); } })()`);
    await sleep(500);
    say(name, await js(w, PROBE));
  }
  app.quit();
}).catch(e => { say('fatal', e && e.message); app.quit(); });
