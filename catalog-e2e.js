/* Catalogue driver: first-launch sync state, launch-from-disk timing, windowed
   grid behaviour, frame timing on the real list, poster request counts. */
const { app, BrowserWindow } = require('electron');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const js = (w, c) => w.webContents.executeJavaScript(c, true);
const say = (k, v) => console.log('CAT ' + k + ' ' + JSON.stringify(v));
const WAIT = Number(process.env.CAT_WAIT || 180000);
const T0 = Date.now();

const PROBE = `(async () => {
  const raf = () => new Promise(r => requestAnimationFrame(r));
  const stat = (d) => { const s = d.slice(5).sort((a, b) => a - b); if (!s.length) return null;
    const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { frames: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), worst: +s[s.length - 1].toFixed(2),
             over33: s.filter(x => x > 33.3).length, fps: +(1000 / (s.reduce((a, b) => a + b, 0) / s.length)).toFixed(1) }; };
  const run = async (n, step) => { const d = []; let last = performance.now();
    for (let i = 0; i < n; i++) { step && step(i); await raf(); const t = performance.now(); d.push(t - last); last = t; }
    return d; };
  const view = document.getElementById('view-movies');
  const prev = view.style.scrollBehavior;
  view.style.scrollBehavior = 'auto';
  view.scrollTop = 0; await raf(); await raf();
  const out = { idle: stat(await run(40)) };
  out.scroll = stat(await run(120, (i) => { view.scrollTop = i * 260; }));
  out.deep = { at: Math.round(view.scrollTop), posters: document.querySelectorAll('#view-movies .poster').length,
               first: (document.querySelector('#view-movies .poster-cap b') || {}).textContent };
  out.back = stat(await run(60, (i) => { view.scrollTop = 31200 - i * 520; }));
  out.backTo = { at: Math.round(view.scrollTop), posters: document.querySelectorAll('#view-movies .poster').length };
  view.style.scrollBehavior = prev;
  return out;
})()`;

app.whenReady().then(async () => {
  await sleep(500);
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) { say('fatal', 'no window'); return app.quit(); }
  w.setContentSize(1600, 1000);
  let st = null, last = 0, sawSync = null;
  for (let i = 0; i < WAIT / 250; i++) {
    st = await js(w, `({ready: UI.App.ready, vod: (UI.App.data.vod||[]).length, series: (UI.App.data.series||[]).length, live: (UI.App.data.live||[]).length, phase: UI.App.sync && UI.App.sync.phase, cards: document.querySelectorAll('#view-home .poster').length, shell: !document.getElementById('shell').classList.contains('hidden'), screen: !document.getElementById('syncscreen').classList.contains('hidden'), sstext: (document.getElementById('ss-line')||{}).textContent, sscount: (document.getElementById('ss-count')||{}).textContent, bar: (document.getElementById('syncbar')||{}).textContent})`).catch(() => null);
    if (st && st.screen && !sawSync) sawSync = { at: Date.now() - T0, line: st.sstext, count: st.sscount };
    else if (st && st.screen && st.sscount) sawSync = Object.assign(sawSync || {}, { line: st.sstext, count: st.sscount, atEnd: Date.now() - T0 });
    if (st && st.ready && st.ready.vod && st.ready.series && st.ready.live && !st.screen) break;
    if (Date.now() - last > 6000) { last = Date.now(); say('wait', { ms: Date.now() - T0, st }); }
    await sleep(250);
  }
  say('ready', { ms: Date.now() - T0, st });
  if (sawSync) say('syncscreen', sawSync);

  await js(w, `Nova.setView('movies')`); await sleep(2500);
  say('movies', await js(w, `({sub: (document.querySelector('#view-movies .sub')||{}).textContent, posters: document.querySelectorAll('#view-movies .poster').length, nodes: document.querySelectorAll('*').length, spacer: (document.querySelector('#view-movies .vgrid')||{}).style && document.querySelector('#view-movies .vgrid').style.height})`));
  say('perf', await js(w, PROBE));
  say('vgstats', await js(w, `(() => { const h = document.getElementById('movies-body'); return h && h._vg ? h._vg.stats() : null; })()`));
  // isolate what the repaint costs: same pattern with the image pipeline idle
  await js(w, `(() => { window.__scan = UI.Img.scan; UI.Img.scan = () => {}; return true; })()`);
  say('perfNoImg', await js(w, PROBE));
  await js(w, `(() => { UI.Img.scan = window.__scan; return true; })()`);
  // and a realistic wheel speed rather than a 260px jump every frame
  say('perfWheel', await js(w, `(async () => {
    const raf = () => new Promise(r => requestAnimationFrame(r));
    const view = document.getElementById('view-movies');
    view.style.scrollBehavior = 'auto'; view.scrollTop = 0; await raf(); await raf();
    const d = []; let last = performance.now();
    for (let i = 0; i < 90; i++) { view.scrollTop += 100; await raf(); const t = performance.now(); d.push(t - last); last = t; }
    const s = d.slice(5).sort((a,b)=>a-b); const q = p => s[Math.min(s.length-1, Math.floor(p*s.length))];
    return { frames: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), worst: +s[s.length-1].toFixed(2), over33: s.filter(x=>x>33.3).length, fps: +(1000/(s.reduce((a,b)=>a+b,0)/s.length)).toFixed(1) };
  })()`));
  say('mem', process.memoryUsage());

  await js(w, `Nova.setView('home')`); await sleep(1200);
  say('home', await js(w, `({cards: document.querySelectorAll('#view-home .poster').length, chan: document.querySelectorAll('#view-home .chan-card').length, shelves: document.querySelectorAll('#view-home .shelf').length, nodes: document.querySelectorAll('*').length})`));
  try {
    const s = await js(w, `fetch('http://127.0.0.1:8099/__stats').then(r => r.json())`);
    say('mock', s);
  } catch (e) { say('mock', { error: e.message }); }
  app.quit();
}).catch(e => { say('fatal', e && e.message); app.quit(); });
