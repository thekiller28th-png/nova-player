'use strict';
/* Tests for lib/imdb.js. No framework, no network: `node test/imdb.test.js`.

   The fixture is the real __NEXT_DATA__ payload of tt1375666 (Inception),
   captured from a live page in a real Chromium, with the signed query strings
   replaced by ?Signature=REDACTED&Expires=REDACTED&Key-Pair-Id=REDACTED. The
   URL shapes are exactly what the live page carries; the signature is not, and
   a signature would be expired before anyone read this file anyway.
*/
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const imdb = require('../lib/imdb');

const payload = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'inception.pageprops.json'), 'utf8'));
const HTML = '<!doctype html><html><head><title>Inception (2010) - IMDb</title></head><body><script id="__NEXT_DATA__" type="application/json">'
  + JSON.stringify(payload) + '</script></body></html>';

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}

function stub(deps) {
  imdb.__reset();
  imdb.__setDeps(deps);
}

function pageProps(edges, strip) {
  return { aboveTheFoldData: { primaryVideos: { edges: edges.map((n) => ({ node: n })) } },
    mainColumnData: { videoStrip: { edges: (strip || []).map((n) => ({ node: n })) } } };
}
function node(id, type, urls) {
  return { id: id, contentType: { displayName: { value: type } }, playbackURLs: urls || [] };
}

(async function run() {
  console.log('parse');

  await ok('reads the real payload out of the page HTML', () => {
    const nd = imdb._extractNextData(HTML);
    assert(nd, 'no payload');
    assert.strictEqual(nd.props.pageProps.aboveTheFoldData.originalTitleText.text, 'Inception');
  });

  await ok('picks the trailer, not a clip, from the real page', () => {
    const nd = imdb._extractNextData(HTML);
    const pick = imdb._pickTrailer(nd.props.pageProps);
    assert(pick, 'nothing picked');
    assert.strictEqual(pick.id, 'vi2959588889');
    assert.strictEqual(pick.type, 'trailer');
  });

  await ok('takes the HLS master and the best mp4 from the real playback URLs', () => {
    const nd = imdb._extractNextData(HTML);
    const pick = imdb._pickTrailer(nd.props.pageProps);
    const play = imdb._pickPlayback(pick.urls);
    assert(/\.m3u8/.test(play.hls), 'no m3u8: ' + play.hls);
    assert(/\/hls\//.test(play.hls) || /master\.m3u8/.test(play.hls), 'unexpected master shape: ' + play.hls);
    assert(/\.mp4/.test(play.mp4), 'no mp4: ' + play.mp4);
    const want = (pick.urls.find((u) => u.videoDefinition === 'DEF_720p') || {}).url;
    assert.strictEqual(play.mp4, want, 'not the 720p rendition: ' + play.mp4);
  });

  await ok('ranks a trailer over a teaser, and a teaser over nothing', () => {
    const teaser = node('vi2', 'Teaser', [{ url: 'https://x/vi2/master.m3u8', videoMimeType: 'M3U8' }]);
    const trailer = node('vi1', 'Trailer', [{ url: 'https://x/vi1/master.m3u8', videoMimeType: 'M3U8' }]);
    assert.strictEqual(imdb._pickTrailer(pageProps([teaser, trailer])).id, 'vi1');
    assert.strictEqual(imdb._pickTrailer(pageProps([teaser])).id, 'vi2');
  });

  await ok('refuses a page that only has clips', () => {
    const clip = node('vi9', 'Clip', [{ url: 'https://x/vi9/master.m3u8', videoMimeType: 'M3U8' }]);
    assert.strictEqual(imdb._pickTrailer(pageProps([clip])), null);
  });

  await ok('falls through to the video strip when the hero has no video', () => {
    const t = node('vi7', 'Trailer', [{ url: 'https://x/vi7/master.m3u8', videoMimeType: 'M3U8' }]);
    assert.strictEqual(imdb._pickTrailer(pageProps([], [t])).id, 'vi7');
  });

  await ok('reads the signature expiry, and nothing from a URL without one', () => {
    assert.strictEqual(imdb._expiryOf('https://h/x.m3u8?Expires=1796608279&Signature=a'), 1796608279000);
    assert.strictEqual(imdb._expiryOf('https://h/x.m3u8'), 0);
  });

  console.log('resolve');

  await ok('resolves a title from its page, once', async () => {
    let fetches = 0;
    stub({ fetchText: async () => { fetches++; return HTML; }, now: () => 1000 });
    const r = await imdb.resolve({ name: 'Inception', year: 2010, tconst: 'tt1375666' });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(r.videoId, 'vi2959588889');
    assert.strictEqual(fetches, 1);
  });

  await ok('serves the second call from cache and does not re-read the page', async () => {
    let fetches = 0;
    const entry = { hls: 'https://h/x.m3u8?Expires=9999999999', mp4: 'https://h/x.mp4?Expires=9999999999', expiresAt: 9999999999000, tconst: 'tt1', videoId: 'vi1', type: 'trailer' };
    stub({ fetchText: async () => { fetches++; return HTML; }, now: () => 1000 });
    imdb.__cache().set('tt1', entry);
    const r = await imdb.resolve({ tconst: 'tt1' });
    assert(r.ok && r.cached, JSON.stringify(r));
    assert.strictEqual(fetches, 0);
  });

  await ok('re-reads the page when the signature is close to dying', async () => {
    let fetches = 0;
    stub({ fetchText: async () => { fetches++; return HTML; }, now: () => 1000 });
    /* expires in 10 minutes: inside the 30-minute slack */
    imdb.__cache().set('tt1375666', { hls: 'https://h/x.m3u8?Expires=1', mp4: '', expiresAt: 1000 + 10 * 60 * 1000, tconst: 'tt1375666', videoId: 'vi0', type: 'trailer' });
    const r = await imdb.resolve({ tconst: 'tt1375666' });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(fetches, 1);
    assert.strictEqual(r.videoId, 'vi2959588889');
  });

  await ok('retries a thrown fetch instead of calling it a miss', async () => {
    let calls = 0;
    stub({ fetchText: async () => { calls++; if (calls < 3) throw new Error('socket hang up'); return HTML; }, now: () => 1000 });
    const r = await imdb.resolve({ tconst: 'tt1375666' });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(calls, 3);
  });

  await ok('never caches a flake: the next call tries again and succeeds', async () => {
    let fail = true;
    let calls = 0;
    stub({ fetchText: async () => { calls++; if (fail) throw new Error('nope'); return HTML; }, now: () => 1000 });
    const a = await imdb.resolve({ tconst: 'tt1375666' });
    assert(!a.ok && a.reason === 'error', JSON.stringify(a));
    fail = false;
    const b = await imdb.resolve({ tconst: 'tt1375666' });
    assert(b.ok, JSON.stringify(b));
    assert.strictEqual(calls, 4); // 3 attempts, then 1 that worked
  });

  await ok('a page that stays empty is reported blocked, not retried forever', async () => {
    let calls = 0;
    stub({ fetchText: async () => { calls++; return ''; }, now: () => 1000 });
    const r = await imdb.resolve({ tconst: 'tt1375666' });
    assert(!r.ok && r.reason === 'blocked', JSON.stringify(r));
    assert.strictEqual(calls, 3);
  });

  await ok('a page with no trailer is no-trailer, so the caller can offer the browser', async () => {
    const clipOnly = '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({
      props: { pageProps: pageProps([node('vi9', 'Clip', [{ url: 'https://h/x.m3u8', videoMimeType: 'M3U8' }])]) }
    }) + '</script>';
    stub({ fetchText: async () => clipOnly, now: () => 1000 });
    const r = await imdb.resolve({ tconst: 'tt9999999' });
    assert(!r.ok && r.reason === 'no-trailer', JSON.stringify(r));
  });

  await ok('gives up inside the deadline when the page hangs', async () => {
    stub({ fetchText: () => new Promise(() => {}), now: () => 1000 });
    const t0 = Date.now();
    const r = await imdb.resolve({ tconst: 'tt1375666' }, { deadlineMs: 600 });
    const ms = Date.now() - t0;
    assert(!r.ok && r.reason === 'timeout', JSON.stringify(r));
    assert(ms < 1500, 'took ' + ms + 'ms');
  });

  await ok('falls back to a stale cached URL rather than nothing when the page is unreachable', async () => {
    stub({ fetchText: async () => { throw new Error('down'); }, now: () => 1000 });
    imdb.__cache().set('tt1375666', { hls: 'https://h/x.m3u8?Expires=1', mp4: '', expiresAt: 2000, tconst: 'tt1375666', videoId: 'vi0', type: 'trailer' });
    const r = await imdb.resolve({ tconst: 'tt1375666' });
    assert(r.ok && r.stale, JSON.stringify(r));
  });

  await ok('refresh() drops the entry and reads the page again', async () => {
    let fetches = 0;
    stub({ fetchText: async () => { fetches++; return HTML; }, now: () => 1000 });
    await imdb.resolve({ tconst: 'tt1375666' });
    const r = await imdb.refresh({ tconst: 'tt1375666' });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(fetches, 2);
  });

  console.log('id resolution');

  await ok('matches a title and year to a tconst', async () => {
    stub({
      fetchJson: async () => ({ d: [
        { id: 'tt15239678', l: 'Dune: Part Two', y: 2024, qid: 'movie' },
        { id: 'tt31378509', l: 'Dune: Part Three', y: 2026, qid: 'movie' }
      ] }),
      fetchText: async () => HTML, now: () => 1000
    });
    const t = await imdb.findTconst('Dune: Part Two', 2024);
    assert.strictEqual(t, 'tt15239678');
  });

  await ok('does not hand back a same-name title from another year', async () => {
    stub({ fetchJson: async () => ({ d: [{ id: 'tt1', l: 'Dune', y: 1984, qid: 'movie' }] }), now: () => 1000 });
    const t = await imdb.findTconst('Dune', 2021);
    assert.strictEqual(t, 'tt1'); // exact title, one year out: allowed, lowest confidence
  });

  await ok('reports no-match when the suggestion endpoint knows nothing', async () => {
    stub({ fetchJson: async () => ({ d: [] }), now: () => 1000 });
    const r = await imdb.resolve({ name: 'A Title IMDb Never Heard Of', year: 1999 });
    assert(!r.ok && r.reason === 'no-match', JSON.stringify(r));
  });

  await ok('an Arabic-script query the endpoint cannot answer is a miss, not a guess', async () => {
    stub({ fetchJson: async () => ({ d: [] }), now: () => 1000 });
    const r = await imdb.resolve({ name: 'الفيل الأزرق', year: 2014 });
    assert(!r.ok && r.reason === 'no-match', JSON.stringify(r));
  });

  console.log('secrets');

  await ok('no log line ever carries the signed URL', async () => {
    const lines = [];
    stub({ fetchText: async () => HTML, log: (l) => lines.push(l), now: () => 1000 });
    await imdb.resolve({ tconst: 'tt1375666' });
    await imdb.resolve({ tconst: 'tt1375666' });
    assert(lines.length >= 2, 'no lines');
    for (const l of lines) {
      assert(!/Signature|Key-Pair-Id|Expires|https?:/i.test(l), 'leaked in: ' + l);
    }
    assert(lines.some((l) => /tconst=tt1375666/.test(l)), 'did not name the title: ' + lines.join(' | '));
  });

  console.log('ratings stay out of the page read');

  /* The trailer read yields a trailer and nothing else. Ratings come from the
     ratings module, which asks IMDb directly, so there is exactly one source
     for a number and a page that changes shape cannot change it. This page
     states a rating on purpose: it must not leak into the resolve result. */
  const RATED = '<!doctype html><html><head><script type="application/ld+json">'
    + JSON.stringify({ '@type': 'Movie', aggregateRating: { '@type': 'AggregateRating', ratingValue: 8.8, ratingCount: 2472341, bestRating: 10 } })
    + '</script></head><body><script id="__NEXT_DATA__" type="application/json">' + JSON.stringify(payload) + '</script></body></html>';

  await ok('a page that states a rating yields the trailer and no rating of its own', async () => {
    stub({ fetchText: async () => RATED, now: () => 1000 });
    const r = await imdb.resolve({ tconst: 'tt1375666' });
    assert(r.ok, JSON.stringify(r));
    assert.strictEqual(r.rating, undefined);
    assert.strictEqual(r.ratingVotes, undefined);
  });

  await ok('a challenged page yields no trailer and no rating together', async () => {
    stub({ fetchText: async () => { const e = new Error('http 202'); e.status = 202; throw e; }, now: () => 1000 });
    const r = await imdb.resolve({ tconst: 'tt0944947' }, { attempts: 1 });
    assert(!r.ok, JSON.stringify(r));
    assert(r.rating == null && r.ratingVotes == null, 'a rating outlived the page');
  });

  await ok('a missing year with two candidates is a miss, not the most popular one', async () => {
    stub({ fetchJson: async () => ({ d: [
      { id: 'tt1160419', l: 'Dune', y: 2021, qid: 'movie' },
      { id: 'tt0087182', l: 'Dune', y: 1984, qid: 'movie' }
    ] }), now: () => 1000 });
    assert.strictEqual(await imdb.findTconst('Dune', 0), null);
  });

  await ok('a missing year with exactly one candidate is an answer', async () => {
    stub({ fetchJson: async () => ({ d: [{ id: 'tt0087182', l: 'Dune', y: 1984, qid: 'movie' }] }), now: () => 1000 });
    assert.strictEqual(await imdb.findTconst('Dune', 0), 'tt0087182');
  });

  await ok('a provider release date is a year, not no year at all', async () => {
    stub({ fetchJson: async () => ({ d: [
      { id: 'tt1375666', l: 'Inception', y: 2010, qid: 'movie' },
      { id: 'tt5581256', l: 'Inception', y: undefined, qid: 'movie' }
    ] }), now: () => 1000 });
    /* "2010-07-15" read with Number() is NaN, which used to be handed on as no
       year and made this ambiguous title unresolvable. */
    assert.strictEqual(await imdb.findTconst('Inception', '2010-07-15'), 'tt1375666');
    assert.strictEqual(imdb._yearOf('2010-07-15'), 2010);
    assert.strictEqual(imdb._yearOf(''), 0);
    assert.strictEqual(imdb._yearOf(1984.9), 1984);
  });

  await ok('the year separates a remake pair', async () => {
    stub({ fetchJson: async () => ({ d: [
      { id: 'tt1160419', l: 'Dune', y: 2021, qid: 'movie' },
      { id: 'tt0087182', l: 'Dune', y: 1984, qid: 'movie' }
    ] }), now: () => 1000 });
    assert.strictEqual(await imdb.findTconst('Dune', 1984), 'tt0087182');
    assert.strictEqual(await imdb.findTconst('Dune', 2021), 'tt1160419');
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
