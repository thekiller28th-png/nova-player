/* The chart fetch itself: the shape it hands the hero, and what it says when
   TMDB does not answer. A local server stands in for TMDB, so the URL it builds
   and the merge it does are both measured rather than assumed. */
const assert = require('assert');
const http = require('http');

const hits = [];
let mode = 'ok';
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  hits.push(u.pathname + '?' + (u.searchParams.get('page') || ''));
  const page = Number(u.searchParams.get('page') || 1);
  if (!u.searchParams.get('api_key')) { res.writeHead(401); return res.end('{}'); }
  if (mode === 'tv-down' && u.pathname === '/tv/top_rated') { res.writeHead(500); return res.end('{}'); }
  if (mode === 'down') { res.writeHead(503); return res.end('nope'); }
  const movie = u.pathname === '/movie/top_rated';
  const rows = movie
    ? [{ title: 'Film ' + page + 'A', release_date: '1999-05-01', vote_average: 8.6, vote_count: 21000 },
       { title: 'Film ' + page + 'B', release_date: '2001-01-01', vote_average: 8.2, vote_count: 9000 }]
    : [{ name: 'Show ' + page + 'A', first_air_date: '2010-02-02', vote_average: 9.1, vote_count: 15000 },
       { name: 'Show ' + page + 'B', first_air_date: '', vote_average: 8.9, vote_count: 4000 }];
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ page, results: rows }));
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.NOVA_TMDB_BASE = 'http://127.0.0.1:' + server.address().port;
  const charts = require('../lib/charts');

  /* No key is a reason, not an empty list. */
  let r = await charts.charts({ key: '' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'no-key');

  charts.__clearCache();
  hits.length = 0;
  r = await charts.charts({ key: 'k', pages: 2 });
  assert.strictEqual(r.ok, true, 'the charts answer');
  assert.strictEqual(hits.length, 4, 'two charts times two pages, got ' + hits.length);
  assert.ok(hits.some((h) => h === '/movie/top_rated?1'), 'it asks for the movie chart page 1: ' + hits.join(' '));
  assert.ok(hits.some((h) => h === '/tv/top_rated?2'), 'it asks for the tv chart page 2: ' + hits.join(' '));
  /* Interleaved by rank: film 1, series 1, film 2, series 2, ... */
  assert.deepStrictEqual(r.entries.slice(0, 4).map((e) => e.title), ['Film 1A', 'Show 1A', 'Film 1B', 'Show 1B']);
  assert.deepStrictEqual(r.entries.map((e) => e.kind).slice(0, 4), ['movie', 'series', 'movie', 'series']);
  assert.deepStrictEqual(r.entries.map((e) => e.rank).slice(0, 4), [1, 1, 2, 2], 'rank is the position inside its own chart');
  assert.deepStrictEqual(r.entries.map((e) => e.order), [1, 2, 3, 4, 5, 6, 7, 8], 'order is the position in the merged list');
  assert.strictEqual(r.entries[0].year, 1999, 'the release date becomes a year');
  assert.strictEqual(r.entries[3].year, null, 'a show with no date carries no year rather than a wrong one');
  assert.strictEqual(r.entries[0].vote_count, 21000, 'the vote count is kept for the caller to trust or not');

  /* Cached: a second call does not ask again. */
  hits.length = 0;
  const again = await charts.charts({ key: 'k', pages: 2 });
  assert.strictEqual(hits.length, 0, 'the second call is answered from the cache');
  assert.strictEqual(again.entries.length, r.entries.length);

  /* One chart down: the other still answers. */
  charts.__clearCache();
  mode = 'tv-down';
  r = await charts.charts({ key: 'k', pages: 1 });
  assert.strictEqual(r.ok, true, 'a dead tv chart does not lose the film chart');
  assert.ok(r.entries.every((e) => e.kind === 'movie'), 'and nothing is invented for it');

  /* Both down: a reason. */
  charts.__clearCache();
  mode = 'down';
  r = await charts.charts({ key: 'k', pages: 1 });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.reason, 'unreachable');

  server.close();
  console.log('charts: all cases pass');
})().catch((e) => { server.close(); console.error(e); process.exit(1); });
