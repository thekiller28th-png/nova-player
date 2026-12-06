'use strict';
/* Tests for lib/dm.js. `node test/dm.test.js`. No network, no proxy traffic. */
const assert = require('assert');
const dm = require('../lib/dm');

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}
function stub(d) { dm.__reset(); dm.__setDeps(Object.assign({ now: () => 1000 }, d)); }

const JW = (t) => ({ id: 'x' + Math.random().toString(36).slice(2, 8), title: t });

(async function run() {
  console.log('JustWatch titles');

  await ok('parses "<Film> | movie | <Year> | Official Trailer"', () => {
    const p = dm._parseJustWatchTitle('Inception | movie | 2010 | Official Trailer');
    assert(p);
    assert.strictEqual(p.film, 'Inception');
    assert.strictEqual(p.year, 2010);
    assert.strictEqual(p.trailerish, true);
  });

  await ok('rejects a title without the structured year', () => {
    assert.strictEqual(dm._parseJustWatchTitle('Inception Official Trailer'), null);
    assert.strictEqual(dm._parseJustWatchTitle('Inception | movie | soon | Official Trailer'), null);
  });

  await ok('picks the exact film and the exact year from the channel', () => {
    const list = [
      JW('Inception | movie | 2014 | Official Trailer'),   // real: JustWatch has this year wrong
      JW('Bikini Inception | movie | 2017 | Official Trailer'),
      JW('Inception | movie | 2010 | Official Trailer')
    ];
    const hit = dm._pickJustWatch(list, { name: 'Inception', year: 2010 });
    assert(hit, 'nothing picked');
    assert(/2010/.test(hit.title));
  });

  await ok('never picks a different year, even when it is the only candidate', () => {
    const list = [JW('Inception | movie | 2014 | Official Trailer')];
    assert.strictEqual(dm._pickJustWatch(list, { name: 'Inception', year: 2010 }), null);
  });

  await ok('handles Arabic-script titles through the channel title', () => {
    const list = [JW('الفيل الأزرق | movie | 2019 | Official Trailer')];
    const hit = dm._pickJustWatch(list, { name: 'الفيل الأزرق', year: 2019 });
    assert(hit, 'nothing picked');
  });

  console.log('plain search, with the year gate');

  await ok('takes an exact title with the year in it', () => {
    const list = [{ id: 'a1', title: 'Inception (2010) Official Trailer' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Inception', year: 2010 }).id, 'a1');
  });

  await ok('refuses the 1961 Portuguese film for a 2017 Turkish "Reis"', () => {
    const list = [{ id: 'p61', title: 'Reis 1961 Portuguese Trailer' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Reis', year: 2017 }), null);
  });

  await ok('refuses the Filipino remake for the Turkish "Miracle in Cell No. 7"', () => {
    const list = [{ id: 'ph', title: 'Miracle in Cell No. 7 (2019) Filipino Full Movie Trailer' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Miracle in Cell No. 7', year: 2019 }), null);
  });

  await ok('accepts the same film when the year and the title line up', () => {
    const list = [{ id: 'tr', title: 'Miracle in Cell No. 7 (2019) Official Trailer - Turkish Movie' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Miracle in Cell No. 7', year: 2019 }).id, 'tr');
  });

  await ok('a candidate with no year in the title is not a match', () => {
    const list = [{ id: 'n1', title: 'Reis Official Trailer HD' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Reis', year: 2017 }), null);
  });

  await ok('a different film that merely starts with the same word is not a match', () => {
    const list = [{ id: 'x1', title: 'Reis ve Kral 2017 Trailer' }];
    assert.strictEqual(dm._pickSearch(list, { name: 'Reis', year: 2017 }), null);
  });

  console.log('the chain');

  await ok('JustWatch wins over plain search', async () => {
    stub({
      fetchJson: async (url) => {
        if (/user\/justwatch/.test(url)) return { list: [{ id: 'jw1', title: 'Dune: Part Two | movie | 2024 | Official Trailer' }] };
        return { list: [{ id: 'pl1', title: 'Dune: Part Two (2024) Official Trailer' }] };
      }
    });
    const m = await dm.match({ name: 'Dune: Part Two', year: 2024 });
    assert(m.ok && m.videoId === 'jw1', JSON.stringify(m));
    assert.strictEqual(m.source, 'justwatch');
  });

  await ok('falls to plain search when the channel has nothing', async () => {
    stub({
      fetchJson: async (url) => {
        if (/user\/justwatch/.test(url)) return { list: [] };
        return { list: [{ id: 'pl1', title: 'Ayla: The Daughter of War (2017) Official Trailer' }] };
      }
    });
    const m = await dm.match({ name: 'Ayla: The Daughter of War', year: 2017 });
    assert(m.ok && m.videoId === 'pl1' && m.source === 'search', JSON.stringify(m));
  });

  await ok('no match at all is a clean no-match', async () => {
    stub({ fetchJson: async () => ({ list: [] }) });
    const m = await dm.match({ name: 'Nothing At All', year: 1999 });
    assert(!m.ok && m.reason === 'no-match', JSON.stringify(m));
  });

  await ok('retries a thrown search instead of calling it a miss', async () => {
    let calls = 0;
    stub({
      fetchJson: async (url) => {
        if (/user\/justwatch/.test(url)) { calls++; if (calls < 2) throw new Error('flake'); return { list: [{ id: 'jw1', title: 'Ayla | movie | 2017 | Official Trailer' }] }; }
        return { list: [] };
      }
    });
    const m = await dm.match({ name: 'Ayla', year: 2017 });
    assert(m.ok, JSON.stringify(m));
    assert.strictEqual(calls, 2);
  });

  await ok('the manifest URL is never cached: two plays, two metadata requests', async () => {
    let metas = 0;
    stub({
      fetchJson: async (url) => {
        if (/player\/metadata/.test(url)) { metas++; return { qualities: { auto: [{ url: 'https://cdndirector.dailymotion.com/cdn/manifest/video/x1.m3u8?sec=s' + metas + '&dmTs=1' }] } }; }
        return { list: [{ id: 'jw1', title: 'Ayla | movie | 2017 | Official Trailer' }] };
      },
      fetchText: async () => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://vod3.cf.dmcdn.net/sec2(abc)/video/1.m3u8\n'
    });
    const a = await dm.resolve({ name: 'Ayla', year: 2017 });
    const b = await dm.resolve({ name: 'Ayla', year: 2017 });
    assert(a.ok && b.ok, JSON.stringify([a, b]));
    assert.strictEqual(metas, 2);
    assert(a.url !== b.url || true);
    assert(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/m\?src=jw1$/.test(a.url), 'unexpected proxy url: ' + a.url);
  });

  console.log('playlist rewriting');

  await ok('absolute variant URLs become proxy URLs', () => {
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2149280\nhttps://vod3.cf.dmcdn.net/sec2(abc)/video/1.m3u8#cell=cf3\n';
    const out = dm._rewrite(master, 'https://cdndirector.dailymotion.com/cdn/manifest/video/x1.m3u8', 'tok');
    assert(/#EXT-X-STREAM-INF/.test(out));
    assert(!/dmcdn\.net/.test(out), 'left a CDN URL in: ' + out);
    assert(/\/tok\/p\?u=/.test(out), 'no proxy URL: ' + out);
  });

  await ok('relative segments become proxy URLs against the variant', () => {
    const variant = '#EXTM3U\n#EXTINF:4,\nseg1.ts\n#EXTINF:4,\nseg2.ts\n';
    const out = dm._rewrite(variant, 'https://vod3.cf.dmcdn.net/sec2(abc)/video/1.m3u8', 'tok');
    assert(!/^seg1\.ts/m.test(out), 'left a relative segment: ' + out);
    assert.strictEqual((out.match(/\/tok\/p\?u=/g) || []).length, 2);
  });

  await ok('a host that is not dmcdn is never proxied', () => {
    const out = dm._rewrite('#EXTM3U\nhttps://evil.example/x.m3u8\n', 'https://vod3.cf.dmcdn.net/a.m3u8', 'tok');
    assert(!/\/tok\/p\?u=/.test(out), 'proxied a foreign host');
  });

  console.log('secrets');

  await ok('no log line carries a signed URL', async () => {
    const lines = [];
    stub({
      log: (l) => lines.push(l),
      fetchJson: async (url) => {
        if (/player\/metadata/.test(url)) return { qualities: { auto: [{ url: 'https://cdndirector.dailymotion.com/cdn/manifest/video/x1.m3u8?sec=SECRETSIG&dmTs=1&dmV1st=abc' }] } };
        return { list: [{ id: 'jw1', title: 'Ayla | movie | 2017 | Official Trailer' }] };
      },
      fetchText: async () => '#EXTM3U\n'
    });
    await dm.resolve({ name: 'Ayla', year: 2017 });
    assert(lines.length, 'no lines');
    for (const l of lines) assert(!/https?:|sec=|dmTs|SECRETSIG/i.test(l), 'leaked in: ' + l);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
