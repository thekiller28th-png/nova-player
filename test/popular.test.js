'use strict';
/* Top 10 matching: unit tests plus the score report the cutoff is based on.

   Run against the mock provider so the catalogue is real data of the same
   shape the app reads:

     node test/popular.test.js
     MOCK_REAL=1 node test/popular.test.js     (32k films, numbered titles)

   What it measures:
     - the match rate over a fixture of clean titles and realistic provider
       variants (case, punctuation, article form, a typo)
     - the score distribution: the lowest clean score and the highest
       near-miss, which is where CUTOFF has to sit
     - the worst false positives and false negatives it can find
     - the remake trap and the dedupe rules, on fixtures built for them

   No network beyond the local mock, no provider credentials. */

const http = require('http');
const P = require('../lib/popular');
const Match = require('../lib/match');
const D = require('../lib/dedupe');

const BASE = process.env.MOCK_URL || 'http://127.0.0.1:8099';
const USER = process.env.MOCK_USER || 'test';
const PASS = process.env.MOCK_PASS || 'test';

let failures = 0;
const checks = [];
function check(name, cond, detail) {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) failures++;
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function loadCatalogue() {
  const q = `username=${encodeURIComponent(USER)}&password=${encodeURIComponent(PASS)}`;
  const vod = await getJson(`${BASE}/player_api.php?${q}&action=get_vod_streams`);
  const series = await getJson(`${BASE}/player_api.php?${q}&action=get_series`);
  return {
    vod: (vod || []).map((m) => ({ id: m.stream_id, stream_id: m.stream_id, name: m.name, year: Match.yearOf(m), kind: 'movie', rating: m.rating })),
    series: (series || []).map((s) => ({ id: s.series_id, series_id: s.series_id, name: s.name, year: Match.yearOf(s), kind: 'series', rating: s.rating }))
  };
}

/* Provider-style variants of a title, each of which should still match. */
function variants(name) {
  const out = [{ label: 'exact', title: name, mustMatch: true }];
  out.push({ label: 'lowercase', title: name.toLowerCase(), mustMatch: true });
  out.push({ label: 'uppercase', title: name.toUpperCase(), mustMatch: true });
  out.push({ label: 'article added', title: 'The ' + name, mustMatch: true });
  out.push({ label: 'comma article', title: name + ', The', mustMatch: true });
  out.push({ label: 'punctuation', title: name.replace(/\s+/g, ': '), mustMatch: true });
  const typo = name.length > 8 ? name.slice(0, 3) + name.slice(4) : name + 's';
  out.push({ label: 'one char dropped', title: typo, mustMatch: true });
  return out;
}

const ABSENT = ['Zephyr Protocol', 'Glass Harbour Returns', 'Nightfall Part Two', 'Iron Meridian Reborn', 'Velvet Hour 2'];

(async () => {
  const cat = await loadCatalogue();
  const all = D.dedupe(cat.vod.concat(cat.series));
  if (!all.length) { console.error('mock returned an empty catalogue at ' + BASE); process.exit(2); }

  const t0 = Date.now();
  const prepared = P.prep(cat.vod.concat(cat.series));
  const prepMs = Date.now() - t0;

  /* ---- fixture 1: clean titles and provider variants ---- */
  const sample = all.slice(0, 8);
  const entries = [];
  const expected = [];
  for (const item of sample) {
    for (const v of variants(item.name)) {
      entries.push({ title: v.title, year: item.year, kind: item.kind });
      expected.push({ label: v.label, want: item.id });
    }
  }
  for (const t of ABSENT) {
    entries.push({ title: t, year: null, kind: 'movie' });
    expected.push({ label: 'not in catalogue', want: null });
  }

  /* Each variant is measured on its own: in one list the first variant of a
     title claims it and the rest are correctly rejected as repeats. */
  const t1 = Date.now();
  const perEntry = entries.map((e) => P.matchCatalogue([e], all, { prepared }));
  const matchMs = Date.now() - t1;
  const res = {
    considered: entries.length,
    matched: perEntry.filter((r) => r.matched).length,
    rate: perEntry.filter((r) => r.matched).length / entries.length
  };

  const got = new Map();
  perEntry.forEach((r, i) => {
    if (!r.matches.length) return;
    const e = entries[i];
    got.set(e.title + '|' + (e.year || ''), r.matches[0]);
  });

  const clean = [];
  const near = [];
  const fps = [];
  const fns = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const want = expected[i].want;
    const hit = got.get(e.title + '|' + (e.year || '')) || null;
    const best = P.bestMatch(e, prepared, 0);
    const sim = best ? best.sim : 0;
    const ok = want == null ? !hit : (hit && hit.item.id === want);
    if (!ok) {
      if (want == null) fps.push({ entry: e.title, label: expected[i].label, got: hit ? hit.item.name : null, sim });
      else fns.push({ entry: e.title, label: expected[i].label, want: (all.find((x) => x.id === want) || {}).name, got: hit ? hit.item.name : null, sim });
    }
    if (want == null) near.push({ entry: e.title, sim, got: best ? best.item.name : null });
    else clean.push({ entry: e.title, sim, ok });
  }

  const cleanSims = clean.map((c) => c.sim).sort((a, b) => a - b);
  const nearSims = near.map((n) => n.sim).sort((a, b) => b - a);
  const minClean = cleanSims.length ? cleanSims[0] : 0;
  const maxNear = nearSims.length ? nearSims[0] : 0;

  console.log('=== mock catalogue ===');
  console.log(`catalogue: ${all.length} titles (${cat.vod.length} film rows, ${cat.series.length} series rows, ${cat.vod.length + cat.series.length - all.length} collapsed as duplicates)`);
  console.log(`prep ${prepMs} ms, matching ${entries.length} entries ${matchMs} ms`);
  const present = expected.filter((x) => x.want != null).length;
  const absent = expected.length - present;
  const presentHits = expected.filter((x, i) => x.want != null && got.has(entries[i].title + '|' + (entries[i].year || ''))).length;
  const absentRejected = expected.filter((x, i) => x.want == null && !got.has(entries[i].title + '|' + (entries[i].year || ''))).length;
  console.log(`titles that exist locally: ${presentHits}/${present} matched = ${((presentHits / present) * 100).toFixed(1)}%`);
  console.log(`titles that do not exist locally: ${absentRejected}/${absent} correctly rejected`);
  console.log(`overall: ${res.matched}/${res.considered} = ${(res.rate * 100).toFixed(1)}%`);
  console.log(`lowest score on a true match: ${minClean.toFixed(3)}`);
  console.log(`highest score on a title that is not in the catalogue: ${maxNear.toFixed(3)}`);
  console.log(`cutoff ${P.CUTOFF}: ${(P.CUTOFF - maxNear).toFixed(3)} above the best near-miss, ${(minClean - P.CUTOFF).toFixed(3)} below the worst clean match`);

  console.log('\n=== false negatives ===');
  if (!fns.length) console.log('  none');
  for (const f of fns.slice(0, 10)) console.log(`  ${JSON.stringify(f.entry)} (${f.label}) wanted ${JSON.stringify(f.want)}, got ${JSON.stringify(f.got)}, best score ${f.sim.toFixed(3)}`);

  console.log('\n=== false positives ===');
  if (!fps.length) console.log('  none');
  for (const f of fps.slice(0, 10)) console.log(`  ${JSON.stringify(f.entry)} (${f.label}) wrongly matched ${JSON.stringify(f.got)} at ${f.sim.toFixed(3)}`);

  console.log('\n=== closest near-misses ===');
  for (const n of near.slice().sort((a, b) => b.sim - a.sim).slice(0, 6)) console.log(`  ${JSON.stringify(n.entry)} best local ${JSON.stringify(n.got)} at ${n.sim.toFixed(3)}`);

  check('every provider variant matched its own title', fns.length === 0, fns.slice(0, 3));
  check('no title outside the catalogue was matched', fps.length === 0, fps.slice(0, 3));
  check('the cutoff sits in the gap between clean matches and near-misses', P.CUTOFF > maxNear && P.CUTOFF <= minClean, { minClean, maxNear });

  /* ---- fixture 2: the remake trap ---- */
  const remakeCat = [
    { id: 'a', name: 'The Thing', year: 1982, kind: 'movie', rating: 8.1 },
    { id: 'b', name: 'The Thing', year: 2011, kind: 'movie', rating: 6.2 },
    { id: 'c', name: 'Nightfall', year: 1994, kind: 'movie', rating: 7.4 },
    { id: 'd', name: 'Nightfall', year: 2021, kind: 'movie', rating: 6.0 }
  ];
  const remakeEntries = [
    { title: 'The Thing', year: 2011, kind: 'movie' },
    { title: 'The Thing', year: 1982, kind: 'movie' },
    { title: 'Nightfall', year: 2021, kind: 'movie' },
    { title: 'Nightfall', year: 1994, kind: 'movie' }
  ];
  const rm = P.matchCatalogue(remakeEntries, remakeCat);
  const picks = rm.matches.map((m) => `${m.entry.title}@${m.entry.year}->${m.item.year}`);
  console.log('\n=== remake trap ===');
  console.log('  ' + picks.join(', '));
  check('a remake picks the copy with the matching year, not the first or the best rated',
    rm.matches.length === 4 && rm.matches[0].item.year === 2011 && rm.matches[1].item.year === 1982 && rm.matches[2].item.year === 2021 && rm.matches[3].item.year === 1994,
    picks);

  /* no year on the entry: the newer release wins, then rating */
  const noYear = P.matchCatalogue([{ title: 'Nightfall', kind: 'movie' }], remakeCat);
  console.log(`  entry with no year -> picked the ${noYear.matches[0] && noYear.matches[0].item.year} copy`);
  check('with no year on the entry the newer release wins', noYear.matched === 1 && noYear.matches[0].item.year === 2021, noYear.matches.map((m) => m.item.year));

  const sameYear = [{ id: 'p', name: 'Harbour Lights', year: 2019, kind: 'movie', rating: 6.1 }, { id: 'q', name: 'Harbour Lights', year: 2019, kind: 'movie', rating: 7.8 }];
  const byRating = P.matchCatalogue([{ title: 'Harbour Lights', kind: 'movie' }], sameYear);
  check('with equal years the higher rating wins', byRating.matched === 1 && byRating.matches[0].item.id === 'q', byRating.matches.map((m) => m.item.id));

  /* year is a bonus, not a gate: a title whose year is three off still matches */
  const off = P.matchCatalogue([{ title: 'Nightfall', year: 2024, kind: 'movie' }], remakeCat);
  check('a title with no year nearby still matches on name alone', off.matched === 1, off.matches.map((m) => m.item.year));

  /* ---- fixture 3: dedupe inside the row ---- */
  console.log('\n=== dedupe ===');
  const dupCat = [
    { id: 'x1', name: 'Nightfall', year: 2021, kind: 'movie', rating: 7.1 },
    { id: 'x2', name: 'Nightfall', year: 2021, kind: 'movie', rating: 7.4 }   /* same film, other category/quality */
  ];
  const dupRow = P.buildRow({ entries: [{ title: 'Nightfall', year: 2021, kind: 'movie' }], catalogue: dupCat, fallback: dupCat, limit: 10 });
  console.log(`  catalogue lists the film twice -> row shows ${dupRow.items.length} card(s), kept the ${dupRow.items[0] && dupRow.items[0].rating} rated copy`);
  check('a film the provider lists twice takes one slot, keeping the better copy', dupRow.items.length === 1 && dupRow.items[0].id === 'x2', dupRow.items.map((i) => i.id));

  const twice = P.matchCatalogue([
    { title: 'Nightfall', year: 2021, kind: 'movie' },
    { title: 'The Nightfall', year: 2021, kind: 'movie' },
    { title: 'NIGHTFALL', year: 2021, kind: 'movie' }
  ], dupCat);
  console.log(`  three trending entries for the same film -> ${twice.matched} matched, ${twice.duplicates} counted as repeats`);
  check('the same film reached through three trending names takes one slot', twice.matched === 1 && twice.duplicates === 2, { matched: twice.matched, duplicates: twice.duplicates });

  /* ---- fixture 4: the build and the label ---- */
  const row = P.buildRow({ entries: [{ title: 'Nightfall', year: 2021, kind: 'movie' }], catalogue: remakeCat, fallback: remakeCat });
  console.log(`\n=== row build ===\n  driving=${row.driving} label=${JSON.stringify(row.label)} sub=${JSON.stringify(row.sub)} pool=${row.items.length} shown=${row.display}`);
  check('a single match fills the row from the rating order and says so', row.driving === 'trending+rating' && row.items.length === remakeCat.length, row.driving);
  const emptyRow = P.buildRow({ entries: [], catalogue: remakeCat, fallback: remakeCat });
  check('no source data labels the row as rating-driven', emptyRow.driving === 'rating', emptyRow.label);

  console.log('\n=== checks ===');
  for (const c of checks) console.log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.pass ? '' : ' :: ' + JSON.stringify(c.detail)}`);
  console.log(failures ? `\n${failures} FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error('test crashed: ' + (e && e.message)); process.exit(2); });
