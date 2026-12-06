'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const r = require('../lib/ratings.js');
const { buildIndex } = require('../lib/ratings-build.js');

let passed = 0, failed = 0;
async function ok(name, fn) {
  try { await fn(); passed++; }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n    ' + (e && e.message)); }
}

const RATINGS = [
  'tconst\taverageRating\tnumVotes',
  'tt0000001\t8.8\t2610000',   // Inception 2010, also "Başlangıç" in Turkey
  'tt0000002\t8.7\t2100000',   // Interstellar 2014
  'tt0000003\t8.0\t1100000',   // Dune 2021
  'tt0000004\t8.4\t811000',    // Dune: Part Two 2024
  'tt0000005\t7.6\t455000',    // A Star Is Born 2018
  'tt0000006\t6.1\t14700',     // A Star Is Born 1976
  'tt0000007\t5.0\t1200',      // Twin 2001, first
  'tt0000008\t6.0\t1100',      // Twin 2001, second: a real collision
  'tt0000009\t7.0\t900000',    // Namesake 1999, famous
  'tt0000010\t4.0\t300',       // Namesake 1999, obscure
  'tt0000012\t5.5\t10'         // below the vote floor
].join('\n') + '\n';

const BASICS = [
  'tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres',
  'tt0000001\tmovie\tInception\tInception\t0\t2010\t\\N\t148\tAction',
  'tt0000002\tmovie\tInterstellar\tInterstellar\t0\t2014\t\\N\t169\tAdventure',
  'tt0000003\tmovie\tDune\tDune\t0\t2021\t\\N\t155\tSci-Fi',
  'tt0000004\tmovie\tDune: Part Two\tDune: Part Two\t0\t2024\t\\N\t166\tSci-Fi',
  'tt0000005\tmovie\tA Star Is Born\tA Star Is Born\t0\t2018\t\\N\t136\tDrama',
  'tt0000006\tmovie\tA Star Is Born\tA Star Is Born\t0\t1976\t\\N\t139\tDrama',
  'tt0000007\tmovie\tTwin\tTwin\t0\t2001\t\\N\t90\tDrama',
  'tt0000008\tmovie\tTwin\tTwin\t0\t2001\t\\N\t95\tDrama',
  'tt0000009\tmovie\tNamesake\tNamesake\t0\t1999\t\\N\t100\tDrama',
  'tt0000010\tmovie\tNamesake\tNamesake\t0\t1999\t\\N\t80\tDrama',
  'tt0000011\tshort\tDune\tDune\t0\t2021\t\\N\t9\tDrama',
  'tt0000012\tmovie\tToo Obscure\tToo Obscure\t0\t1990\t\\N\t70\tDrama'
].join('\n') + '\n';

const AKAS = [
  'titleId\tordering\ttitle\tregion\tlanguage\ttypes\tattributes\tisOriginalTitle',
  'tt0000001\t1\tInception\t\\N\t\\N\toriginal\t\\N\t1',
  'tt0000001\t2\tBaşlangıç\tTR\t\\N\timdbDisplay\t\\N\t0',
  'tt0000003\t1\tDune\t\\N\t\\N\toriginal\t\\N\t1',
  'tt0000003\t2\tÇöl Gezegeni Dune\tTR\t\\N\timdbDisplay\t\\N\t0'
].join('\n') + '\n';

function makeRaw(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imdb-ratings-'));
  if (opts && opts.empty) return dir;
  fs.writeFileSync(path.join(dir, 'title.ratings.tsv.gz'), zlib.gzipSync(RATINGS));
  fs.writeFileSync(path.join(dir, 'title.basics.tsv.gz'), zlib.gzipSync(BASICS));
  fs.writeFileSync(path.join(dir, 'title.akas.tsv.gz'), zlib.gzipSync(AKAS));
  return dir;
}

(async () => {
  console.log('IMDb ratings');

  await ok('reads aggregateRating out of the title page JSON-LD', () => {
    const html = '<html><script type="application/ld+json">' + JSON.stringify({
      '@context': 'https://schema.org', '@type': 'Movie', name: 'Inception',
      aggregateRating: { '@type': 'AggregateRating', ratingCount: 2895625, bestRating: 10, worstRating: 1, ratingValue: 8.8 }
    }) + '</script></html>';
    const v = r.parseTitlePageRating(html);
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.rating, 8.8);
    assert.strictEqual(v.votes, 2895625);
    assert.strictEqual(v.source, 'imdb');
  });

  await ok('a challenged page yields no rating, not a zero', () => {
    const v = r.parseTitlePageRating('<html><body>Robot check</body></html>');
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.reason, 'no-rating');
    assert.strictEqual(v.rating, undefined);
  });

  await ok('a rating outside 1..10 is refused', () => {
    const html = '<script type="application/ld+json">{"aggregateRating":{"ratingValue":88,"ratingCount":5}}</script>';
    assert.strictEqual(r.parseTitlePageRating(html).ok, false);
  });

  await ok('normalisation folds case, accents, punctuation and articles', () => {
    assert.strictEqual(r.normalizeTitle('Amélie'), 'amelie');
    assert.strictEqual(r.normalizeTitle('Başlangıç'), 'baslangic');
    assert.strictEqual(r.normalizeTitle('Fast & Furious'), 'fast and furious');
    assert(r.titleVariants('The Dark Knight').indexOf('dark knight') !== -1);
    assert(r.titleVariants('Rocky II').indexOf('rocky 2') !== -1);
    assert(r.titleVariants('Inception (2010) - TR Dublaj').indexOf('inception') !== -1);
  });

  const dir = makeRaw();
  await buildIndex({ dir, rawDir: dir, log: () => {}, download: false });
  const store = new r.Ratings({ dir, log: () => {} });
  assert.strictEqual(store.loadIndex(), true);

  await ok('the index reports itself ready and labelled', () => {
    assert.strictEqual(store.state, 'ready');
    assert.strictEqual(store.status().source, 'imdb');
    assert(store.status().titles >= 10, JSON.stringify(store.status()));
  });

  await ok('an exact title and year resolves', () => {
    const v = store.lookup({ name: 'Inception', year: 2010 });
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.rating, 8.8);
    assert.strictEqual(v.tconst, 'tt0000001');
  });

  await ok('a Turkish-only title resolves to the English original', () => {
    const v = store.lookup({ name: 'Başlangıç' });
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.tconst, 'tt0000001');
  });

  await ok('and the English name still resolves the same film', () => {
    assert.strictEqual(store.lookup({ name: 'Inception', year: 2010 }).tconst, 'tt0000001');
  });

  await ok('a sequel does not cross into the original', () => {
    assert.strictEqual(store.lookup({ name: 'Dune', year: 2021 }).tconst, 'tt0000003');
    assert.strictEqual(store.lookup({ name: 'Dune: Part Two', year: 2024 }).tconst, 'tt0000004');
    const wrong = store.lookup({ name: 'Dune', year: 2024 });
    assert.strictEqual(wrong.ok, false, JSON.stringify(wrong));
  });

  await ok('a remake is told from the original by year', () => {
    assert.strictEqual(store.lookup({ name: 'A Star Is Born', year: 2018 }).rating, 7.6);
    assert.strictEqual(store.lookup({ name: 'A Star Is Born', year: 1976 }).rating, 6.1);
  });

  await ok('two equally known films sharing title and year give nothing', () => {
    const v = store.lookup({ name: 'Twin', year: 2001 });
    assert.strictEqual(v.ok, false, JSON.stringify(v));
    assert.strictEqual(v.reason, 'ambiguous');
    assert.strictEqual(v.rating, undefined);
  });

  await ok('an obscure namesake loses to the famous film by votes', () => {
    const v = store.lookup({ name: 'Namesake', year: 1999 });
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.tconst, 'tt0000009');
  });

  await ok('a near-miss year gives nothing even as the only candidate', () => {
    const v = store.lookup({ name: 'Inception', year: 2011 });
    assert.strictEqual(v.ok, false, JSON.stringify(v));
    assert.strictEqual(v.reason, 'year-mismatch');
  });

  await ok('a title IMDb does not have gives nothing', () => {
    const v = store.lookup({ name: 'The Last Train to Nowhere', year: 2099 });
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.reason, 'no-match');
  });

  await ok('a catalogue name carrying a year and a dub tag still resolves', () => {
    const v = store.lookup({ name: 'Inception (2010) - TR Dublaj', year: 2010 });
    assert.strictEqual(v.ok, true);
    assert.strictEqual(v.tconst, 'tt0000001');
  });

  await ok('a tconst from the provider is used directly', () => {
    assert.strictEqual(store.lookup({ tconst: 'tt0000002' }).rating, 8.7);
    assert.strictEqual(store.lookup({ tconst: 'tt9999999' }).ok, false);
  });

  await ok('a title below the vote floor is not in the index', () => {
    assert.strictEqual(store.lookup({ name: 'Too Obscure', year: 1990 }).ok, false);
  });

  await ok('a short is not offered as a film', () => {
    const v = store.lookup({ tconst: 'tt0000011' });
    assert.strictEqual(v.ok, false);
  });

  await ok('every answer is labelled IMDb', () => {
    const answers = [store.lookup({ name: 'Dune', year: 2021 }), store.lookup({ name: 'Twin', year: 2001 }), store.lookup({ name: 'Nope', year: 1999 })];
    for (const a of answers) assert.strictEqual(a.source, 'imdb');
  });

  await ok('a cold store shows nothing and says why', () => {
    const cold = new r.Ratings({ dir: makeRaw({ empty: true }), log: () => {} });
    cold.loadIndex();
    const v = cold.lookup({ name: 'Inception', year: 2010 });
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.reason, 'cold');
    assert.strictEqual(cold.status().ready, false);
  });

  await ok('a failed refresh leaves the working index in service', async () => {
    /* A cache holding the built index but none of the raw sets, and no way to
       fetch them: the refresh fails and the old index keeps answering. */
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imdb-cache-'));
    for (const f of ['imdb-index.tsv', 'imdb-records.tsv', 'imdb-index.json']) {
      fs.copyFileSync(path.join(dir, f), path.join(cacheDir, f));
    }
    const broken = new r.Ratings({ dir: cacheDir, log: () => {} });
    broken.loadIndex();
    broken.now = () => Date.now() + 30 * 24 * 3600 * 1000;
    broken.deps.download = false;
    const res = await broken.refresh({ force: true }).catch((e) => ({ ok: false, error: String(e && e.message) }));
    assert.strictEqual(res.ok, false, JSON.stringify(res));
    assert.strictEqual(broken.state, 'ready');
    assert.strictEqual(broken.lookup({ name: 'Inception', year: 2010 }).rating, 8.8);
  });

  await ok('a fresh index is not stale and a refresh is skipped', async () => {
    assert.strictEqual(store.isStale(), false);
    const res = await store.refresh();
    assert.strictEqual(res.skipped, true);
  });

  await ok('an old index is stale and asks for a refresh', () => {
    const later = new r.Ratings({ dir, log: () => {} });
    later.loadIndex();
    later.now = () => Date.now() + 8 * 24 * 3600 * 1000;
    assert.strictEqual(later.isStale(), true);
  });

  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
