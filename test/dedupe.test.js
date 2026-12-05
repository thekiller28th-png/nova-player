'use strict';
/* No duplicates inside one list.

   Two rules, both on the same identity: the billboard rotation and the Top 10
   row each collapse a title that arrives twice, while a remake (same name,
   different year) stays two titles and a film and a series of the same name
   stay two.

     node test/dedupe.test.js

   Reads the mock catalogue, so the duplicate cases are made of real rows of
   the same shape the app sees. The mock also carries one film twice under two
   categories, which is exactly the provider behaviour this is for. */

const http = require('http');
const D = require('../lib/dedupe');
const P = require('../lib/popular');
const Match = require('../lib/match');

const BASE = process.env.MOCK_URL || 'http://127.0.0.1:8099';
const USER = process.env.MOCK_USER || 'test';
const PASS = process.env.MOCK_PASS || 'test';

let failures = 0;
function check(name, cond, detail) {
  if (!cond) { failures++; console.log(`  FAIL  ${name} :: ${JSON.stringify(detail)}`); }
  else console.log(`  PASS  ${name}`);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

(async () => {
  const q = `username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
  const vodRaw = await getJson(`${BASE}/player_api.php?${q}&action=get_vod_streams`);
  const seriesRaw = await getJson(`${BASE}/player_api.php?${q}&action=get_series`);
  const vod = (vodRaw || []).map((m) => ({ id: m.stream_id, stream_id: m.stream_id, name: m.name, kind: 'movie', rating: Number(m.rating) || 0, year: Match.yearOf(m), stream_icon: m.stream_icon, category_id: m.category_id, art: !!m.stream_icon }));
  const series = (seriesRaw || []).map((s) => ({ id: s.series_id, series_id: s.series_id, name: s.name, kind: 'series', rating: Number(s.rating) || 0, year: Match.yearOf(s), cover: s.cover, art: !!s.cover }));
  if (!vod.length) { console.error('mock returned an empty catalogue'); process.exit(2); }

  console.log('=== the mock catalogue ===');
  const byName = new Map();
  for (const m of vod) {
    const k = D.keyOf(m);
    byName.set(k, (byName.get(k) || 0) + 1);
  }
  const repeated = [...byName.entries()].filter(([, n]) => n > 1);
  console.log(`  ${vod.length} films from the provider, ${new Set(vod.map(D.keyOf)).size} distinct titles`);
  console.log(`  titles the provider lists more than once: ${repeated.length}${repeated.length ? ' (' + repeated.map(([k, n]) => k + ' x' + n).join(', ') + ')' : ''}`);
  check('the provider duplicate collapses to one title', D.dedupe(vod).length === new Set(vod.map(D.keyOf)).size, { after: D.dedupe(vod).length });

  /* ---- billboard: same film twice, plus a remake pair ---- */
  console.log('\n=== billboard rotation ===');
  const film = vod[0];
  const pool = [
    film,
    Object.assign({}, film, { id: 9101, stream_id: 9101, category_id: '22' }),      /* same film, other category */
    Object.assign({}, film, { id: 9102, stream_id: 9102, name: film.name.toUpperCase() }), /* same film, other naming */
    { id: 9201, stream_id: 9201, name: 'Nightfall', year: 1994, kind: 'movie', rating: 7.4, art: true },
    { id: 9202, stream_id: 9202, name: 'Nightfall', year: 2021, kind: 'movie', rating: 6.0, art: true },
    { id: 9301, series_id: 9301, name: 'Nightfall', year: 2021, kind: 'series', rating: 6.0, art: true }
  ];
  const bill = D.dedupe(pool);
  console.log('  in:  ' + pool.map((m) => `${m.name}${m.year ? '@' + m.year : ''}(${m.kind})`).join(', '));
  console.log('  out: ' + bill.map((m) => `${m.name}${m.year ? '@' + m.year : ''}(${m.kind})`).join(', '));
  check('the same film from two categories and two spellings takes one slot', bill.filter((m) => D.keyOf(m) === D.keyOf(film)).length === 1, bill.length);
  const years = bill.filter((m) => m.kind === 'movie' && m.year).map((m) => m.year).sort();
  check('a remake is not collapsed', years.length === 2 && years[0] === 1994 && years[1] === 2021, years);
  check('a film and a series of the same name are not collapsed', bill.some((m) => m.kind === 'series' && m.year === 2021), bill.map((m) => m.kind));

  /* ---- Top 10: the same film twice in the trending list ---- */
  console.log('\n=== Top 10 row ===');
  const cat = D.dedupe(vod).concat(series);
  const target = cat.find((m) => m.kind === 'movie' && m.name);
  const entries = [
    { title: target.name, year: target.year, kind: 'movie' },
    { title: 'The ' + target.name, year: target.year, kind: 'movie' },   /* same film, other naming */
    { title: target.name.toUpperCase(), year: target.year, kind: 'movie' }
  ];
  const res = P.matchCatalogue(entries, cat);
  console.log(`  ${entries.length} trending entries -> ${res.matched} matched, ${res.duplicates || 0} recognised as already in the row`);
  check('a film reached through three trending names takes one slot', res.matched === 1, res.matches.map((m) => m.item.name));

  const row = P.buildRow({ entries, catalogue: cat, fallback: cat, limit: 10 });
  const keys = row.items.map(D.keyOf);
  check('the row itself carries no duplicate title', keys.length === new Set(keys).size, keys);

  /* ---- across the page: repeats are allowed ---- */
  const hero = cat[0];
  const rowWithHero = P.buildRow({ entries: [{ title: hero.name, year: hero.year, kind: hero.kind }], catalogue: cat, fallback: cat, limit: 10 });
  check('the Top 10 may repeat the billboard title', rowWithHero.items.some((m) => D.keyOf(m) === D.keyOf(hero)), D.keyOf(hero));

  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('test crashed: ' + (e && e.message)); process.exit(2); });
