/* Automated playback check driver (loaded by main.js when NOVA_E2E_DRIVER is set). */
const { app, BrowserWindow } = require('electron');
const path = require('path'); const fs = require('fs');
const OUT = '/tmp/nova-e2e';
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const say = (k, v) => { log.push({ k, v }); console.log('E2E', k, JSON.stringify(v)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const js = (w, code) => w.webContents.executeJavaScript(code, true);
const http = require('http');
function fetchText(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { const c = []; r.on('data', d => c.push(d)); r.on('end', () => res(Buffer.concat(c).toString('utf8'))); }).on('error', rej);
  });
}
function xmltvNow(text) {
  const out = {};
  const re = /<programme\s+start="(\d{14})\s*\+0000"\s+stop="(\d{14})\s*\+0000"\s+channel="([^"]+)"[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/g;
  const now = Date.now();
  let m;
  while ((m = re.exec(text))) {
    const toMs = s => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));
    const s = toMs(m[1]), e = toMs(m[2]);
    if (s <= now && e > now) out[m[3]] = m[4].trim();
  }
  return out;
}
async function shot(w, name) { const img = await w.webContents.capturePage(); fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG()); console.log('shot', name); }

app.whenReady().then(async () => {
  await sleep(1800);
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) { say('fatal', 'no window'); return app.quit(); }
  w.setContentSize(1600, 1000);
  await sleep(5000);
  say('shell', await js(w, `({boot:document.getElementById('boot').className, shell:document.getElementById('shell').className, acct:document.getElementById('account-text').textContent, posters:document.querySelectorAll('.poster').length, nav:[...document.querySelectorAll('.nav-item')].map(b=>b.dataset.view)})`));
  await shot(w, '01-home');

  // ---- live wall
  await js(w, `Nova.setView('live')`); await sleep(4500);
  say('live', await js(w, `({cards:document.querySelectorAll('.chan-card').length, now:document.querySelector('[data-now]').textContent, next:document.querySelector('[data-next]').textContent, later:document.querySelectorAll('.later-card').length, bill:(document.querySelector('[data-bill-now]')||{}).textContent})`));
  await shot(w, '02-live');

  // ---- assertion: every card's now/next must be that channel's own programme
  const truth = xmltvNow(await fetchText('http://127.0.0.1:8099/xmltv.php?username=test&password=test'));
  const shown = await js(w, `[...document.querySelectorAll('.chan-card')].slice(0,6).map(c=>({key:c.querySelector('[data-now]').dataset.now, title:c.querySelector('[data-now]').textContent.trim()}))`);
  const mismatches = shown.filter(s => truth[s.key] && truth[s.key] !== s.title);
  say('epgMatch', { checked: shown.length, mismatches, sample: shown.slice(0,3).map(s=>({key:s.key, shown:s.title, truth:truth[s.key]||null})) });

  // ---- live playback
  await js(w, `document.querySelector('.chan-card').click()`); await sleep(9000);
  say('livePlayer', await js(w, `(()=>{const v=document.querySelector('#pl-video');return {rs:v.readyState, t:v.currentTime, paused:v.paused, err:v.error&&v.error.code, hlsSupported:window.Hls&&window.Hls.isSupported(), novaErr:window.__novaErr||null, audio:window.Player.hls&&window.Player.hls.audioTracks?window.Player.hls.audioTracks.length:null, url:window.Player.url}})()`));
  await shot(w, '03-live-player');
  await js(w, `document.querySelector('#pl-audio').click()`); await sleep(700);
  say('audioMenu', await js(w, `[...document.querySelectorAll('.pl-menu button')].map(b=>b.textContent.trim())`));
  await shot(w, '03b-audio-menu');
  await js(w, `(()=>{const b=[...document.querySelectorAll('.pl-menu button')].filter(b=>b.dataset.i!=null);if(b[1])b[1].click();return !!b[1]})()`);
  await sleep(2000);
  say('audioSwitched', await js(w, `({track:window.Player.hls&&window.Player.hls.audioTrack, tracks:window.Player.tracks.audio.map(t=>t.name), playing:!document.querySelector('#pl-video').paused, t:document.querySelector('#pl-video').currentTime})`));
  await shot(w, '03c-audio-switched');
  await js(w, `document.querySelector('#pl-back').click()`); await sleep(1200);

  // ---- movie playback + seek + audio + subtitles
  await js(w, `Nova.resolvePlay('movie','101')`); await sleep(9000);
  say('movieStart', await js(w, `(()=>{const v=document.querySelector('#pl-video');return {rs:v.readyState, t:v.currentTime, d:v.duration, paused:v.paused, err:v&&v.error&&v.error.code, audio:window.Player.hls&&window.Player.hls.audioTracks?window.Player.hls.audioTracks.length:null}})()`));
  await shot(w, '04-movie-playing');
  await js(w, `document.querySelector('#pl-video').currentTime=40`); await sleep(2500);
  say('movieSeek', await js(w, `(()=>{const v=document.querySelector('#pl-video');return {t:v.currentTime, d:v.duration, rs:v.readyState}})()`));
  await shot(w, '05-movie-seeked');

  await js(w, `document.querySelector('#pl-audio').click()`); await sleep(700);
  say('audioMenu', await js(w, `[...document.querySelectorAll('.pl-menu button')].map(b=>b.textContent.trim())`));
  await shot(w, '06-audio-menu');
  await js(w, `(()=>{const b=[...document.querySelectorAll('.pl-menu button')].filter(b=>b.dataset.i!=null);if(b[1])b[1].click();return !!b[1]})()`);
  await sleep(1800);
  say('audioSwitched', await js(w, `({track:window.Player.hls&&window.Player.hls.audioTrack, tracks:window.Player.tracks.audio.map(t=>t.name)})`));

  await js(w, `document.querySelector('#pl-cc').click()`); await sleep(700);
  say('subMenu', await js(w, `[...document.querySelectorAll('.pl-menu button')].map(b=>b.textContent.trim())`));
say('subTracks', await js(w, `window.Player.tracks.subs.map(t=>t.name)`));
  await shot(w, '07-sub-menu');
  await js(w, `(()=>{const b=[...document.querySelectorAll('.pl-menu button')].filter(b=>b.dataset.i!=null);if(b[0])b[0].click();return !!b[0]})()`);
  await sleep(1800);
  say('subsOn', await js(w, `(()=>{const v=document.querySelector('#pl-video');return [...v.textTracks].map(t=>({label:t.label,mode:t.mode}))})()`));
  await shot(w, '08-subs-on');
  await js(w, `document.querySelector('#pl-back').click()`); await sleep(1200);

  // ---- hover preview
  await js(w, `Nova.setView('home')`); await sleep(3000);
  await js(w, `(()=>{const c=document.querySelector('#view-home .poster');c.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));return true})()`);
  await sleep(5000);
  say('preview', await js(w, `(()=>{const v=document.querySelector('.preview-video');return v?{rs:v.readyState,t:v.currentTime,paused:v.paused,muted:v.muted}:null})()`));
  await shot(w, '11-preview');
  await js(w, `document.querySelector('#view-home .poster').dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body}))`);
  await sleep(1000);
  say('previewStopped', await js(w, `!document.querySelector('.preview-video')`));

  // ---- library + detail
  await js(w, `Nova.setView('movies')`); await sleep(3500);
  say('movies', await js(w, `document.querySelectorAll('#view-movies .poster').length`));
  await shot(w, '09-movies');
  await js(w, `document.querySelector('#view-movies .poster').click()`); await sleep(3000);
  say('detail', await js(w, `({title:(document.querySelector('.detail-body h1')||{}).textContent, facts:document.querySelectorAll('.detail-facts div').length, play:!!document.querySelector('[data-play="movie"]')})`));
  await shot(w, '10-detail');


  // ---- performance: scripted scroll and hover over a large catalogue
  await js(w, `Nova.setView('movies')`); await sleep(2500);
  say('perfCatalogue', await js(w, `({sub:(document.querySelector('#view-movies .sub')||{}).textContent, cards:document.querySelectorAll('#view-movies .poster').length, nodes:document.querySelectorAll('*').length})`));
  const perf = await js(w, `(async () => {
    const raf = () => new Promise(r => requestAnimationFrame(r));
    const sleep = ms => new Promise(r => setTimeout(r, ms));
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
    out.images = window.UI && UI.Img ? UI.Img.stats() : null;
    // 1. vertical scroll through the catalogue at ~2400px/s
    view.scrollTop = 0; await raf(); await raf();
    out.scrollGrid = stat(await run(150, () => { view.scrollTop += 40; }));
    out.cardsAfterScroll = document.querySelectorAll('#view-movies .poster').length;
    out.nodesAfterScroll = document.querySelectorAll('*').length;
    out.imgDuringScroll = window.UI && UI.Img ? UI.Img.stats() : null;
    // 2. horizontal scroll on a home row
    Nova.setView('home'); await sleep(900);
    const row = document.querySelector('#view-home .row');
    if (row) { out.scrollRow = stat(await run(120, (i) => { row.scrollLeft = i * 30; })); }
    // 3. hover sweep across posters
    const cards = [...document.querySelectorAll('#view-home .poster')].slice(0, 14);
    out.hover = stat(await run(cards.length * 4, (i) => {
      const c = cards[Math.floor(i / 4)];
      if (!c) return;
      c.dispatchEvent(new MouseEvent(i % 4 === 0 ? 'mouseover' : 'mousemove', { bubbles: true }));
      if (i % 4 === 3) c.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    }));
    return out;
  })()`);
  say('perf', perf);
  await js(w, `Nova.setView('movies'); (function(){var v=document.getElementById('view-movies'); v.scrollTop=1500;})()`); await sleep(900);
  await shot(w, '12-grid-scrolled');

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(log, null, 2));
  app.quit();
}).catch(e => { say('fatal', e && e.message); try { fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(log, null, 2)); } catch (_) {} app.quit(); });
