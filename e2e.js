/* Automated playback check. Runs the real app against the local mock provider. */
require('./main.js');
const { app, BrowserWindow } = require('electron');
const path = require('path'); const fs = require('fs');
const OUT = '/tmp/nova-e2e';
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const say = (k, v) => { log.push({ k, v }); console.log('E2E', k, JSON.stringify(v)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const js = (w, code) => w.webContents.executeJavaScript(code, true);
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

  // ---- live playback
  await js(w, `document.querySelector('.chan-card').click()`); await sleep(9000);
  say('livePlayer', await js(w, `(()=>{const v=document.querySelector('#pl-video');return {rs:v.readyState, t:v.currentTime, paused:v.paused, err:v.error&&v.error.code, audio:window.Player.hls&&window.Player.hls.audioTracks?window.Player.hls.audioTracks.length:null, url:window.Player.url}})()`));
  await shot(w, '03-live-player');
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
  await shot(w, '07-sub-menu');
  await js(w, `(()=>{const b=[...document.querySelectorAll('.pl-menu button')].filter(b=>b.dataset.i!=null);if(b[0])b[0].click();return !!b[0]})()`);
  await sleep(1800);
  say('subsOn', await js(w, `(()=>{const v=document.querySelector('#pl-video');return [...v.textTracks].map(t=>({label:t.label,mode:t.mode}))})()`));
  await shot(w, '08-subs-on');
  await js(w, `document.querySelector('#pl-back').click()`); await sleep(1200);

  // ---- library + detail
  await js(w, `Nova.setView('movies')`); await sleep(3500);
  say('movies', await js(w, `document.querySelectorAll('#view-movies .poster').length`));
  await shot(w, '09-movies');
  await js(w, `document.querySelector('#view-movies .poster').click()`); await sleep(3000);
  say('detail', await js(w, `({title:(document.querySelector('.detail-body h1')||{}).textContent, facts:document.querySelectorAll('.detail-facts div').length, play:!!document.querySelector('[data-play="movie"]')})`));
  await shot(w, '10-detail');

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(log, null, 2));
  app.quit();
}).catch(e => { say('fatal', e && e.message); try { fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(log, null, 2)); } catch (_) {} app.quit(); });
