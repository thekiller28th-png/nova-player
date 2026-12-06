'use strict';
/* The accuracy rules, on the shipping path.
 *
 * These are the cases that used to live in test/ratings.test.js against the
 * deleted dataset index, ported onto the path the app actually runs: a name and
 * a year in, a tconst or a refusal out. Each one is a real way a rating goes
 * wrong on screen, so each asserts the property, not a weaker version of it.
 */
const assert = require('assert');
const gql = require('../lib/imdb-rating-gql');

const TITLES = {
  tt1160419: { title: 'Dune', year: 2021, rating: 8.0, akas: [] },
  tt15239678: { title: 'Dune: Part Two', year: 2024, rating: 8.5, akas: [] },
  tt1375666: { title: 'Inception', year: 2010, rating: 8.8, akas: ['Başlangıç', 'Origine'] },
  tt1517451: { title: 'A Star Is Born', year: 2018, rating: 7.6, akas: [] },
  tt0075686: { title: 'A Star Is Born', year: 1976, rating: 6.1, akas: [] },
  tt1000001: { title: 'Twin', year: 2001, rating: 6.0, akas: [] },
  tt1000002: { title: 'Twin', year: 2001, rating: 5.0, akas: [] },
  tt0000009: { title: 'Nothing Rated', year: 2005, rating: null, akas: [] }
};

const SUGGEST = [
  [/^dune part two/i, ['tt15239678']],
  [/^dune/i, ['tt1160419', 'tt15239678']],
  [/^(baslangic|başlangıç)/i, ['tt1375666']],
  [/^inception/i, ['tt1375666']],
  [/^a star is born/i, ['tt1517451', 'tt0075686']],
  [/^twin/i, ['tt1000001', 'tt1000002']],
  [/^nothing rated/i, ['tt0000009']]
];

function fake(url, opts) {
  const body = opts && opts.body ? String(opts.body) : '';
  if (/suggestion/.test(url)) {
    const q = decodeURIComponent(url.split('/x/')[1].replace('.json', ''));
    for (const [re, ids] of SUGGEST) if (re.test(q)) return { d: ids.map((id) => ({ id, y: TITLES[id].year })) };
    return { d: [] };
  }
  const query = body ? JSON.parse(body).query : '';
  const id = (query.match(/title\(id: "(tt\d+)"/) || [])[1];
  const t = TITLES[id];
  if (!t) return { data: { title: null } };
  return {
    data: {
      title: {
        id,
        titleText: { text: t.title },
        releaseYear: { year: t.year },
        ratingsSummary: { aggregateRating: t.rating, voteCount: t.rating == null ? 0 : 1000 },
        akas: { edges: t.akas.map((a) => ({ node: { text: a } })) }
      }
    }
  };
}

let passed = 0, failed = 0;
async function ok(name, fn) {
  try { await fn(); passed++; console.log('ok ' + (passed + failed) + ' - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + '\n    ' + (e && e.message)); }
}
const ask = (item) => gql.tconstFor(item);

(async () => {
  gql.configure({ dir: '/tmp/nova-match-test-' + process.pid, fetchJson: fake, now: () => 1700000000000 });
  gql.__reset();

  await ok('a sequel is not the original', async () => {
    const dune = await ask({ name: 'Dune', year: 2021 });
    const two = await ask({ name: 'Dune: Part Two', year: 2024 });
    assert.strictEqual(dune.tconst, 'tt1160419');
    assert.strictEqual(two.tconst, 'tt15239678');
    assert.notStrictEqual(dune.tconst, two.tconst);
  });

  await ok('the original is not the sequel when only the name is given', async () => {
    const two = await ask({ name: 'Dune: Part Two' });
    assert.strictEqual(two.tconst, 'tt15239678', JSON.stringify(two));
  });

  await ok('a remake is told from the original by year', async () => {
    assert.strictEqual((await ask({ name: 'A Star Is Born', year: 2018 })).tconst, 'tt1517451');
    assert.strictEqual((await ask({ name: 'A Star Is Born', year: 1976 })).tconst, 'tt0075686');
  });

  await ok('a localised title resolves to the English original', async () => {
    const v = await ask({ name: 'Başlangıç', year: 2010 });
    assert.strictEqual(v.ok, true, JSON.stringify(v));
    assert.strictEqual(v.tconst, 'tt1375666');
  });

  await ok('two equally plausible matches give nothing rather than a guess', async () => {
    const v = await ask({ name: 'Twin', year: 2001 });
    assert.strictEqual(v.ok, false, JSON.stringify(v));
    assert.strictEqual(v.reason, 'ambiguous');
  });

  await ok('a title that does not exist gives nothing', async () => {
    const v = await ask({ name: 'The Last Train to Nowhere', year: 2099 });
    assert.strictEqual(v.ok, false, JSON.stringify(v));
    assert.strictEqual(v.reason, 'no-match');
  });

  await ok('a title with no rating gives no number, and that is not zero', async () => {
    const r = await gql.ratingForItem({ name: 'Nothing Rated', year: 2005 });
    assert.strictEqual(r.ok, false, JSON.stringify(r));
    assert.strictEqual(typeof r.rating, 'undefined');
  });

  await ok('a rated title still answers with its number', async () => {
    const r = await gql.ratingForItem({ name: 'Inception', year: 2010 });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(r.rating, 8.8);
    assert.strictEqual(r.tconst, 'tt1375666');
  });

  console.log('Rating match');
  console.log(failed === 0 ? 'all ' + passed + ' passed' : failed + ' failed, ' + passed + ' passed');
  process.exit(failed ? 1 : 0);
})();
