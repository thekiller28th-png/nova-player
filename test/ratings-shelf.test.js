'use strict';
/* The shelf batch: one request per shelf, names resolved only where the
   provider gave no tconst, alignment kept, and nothing unresolved drawn as a
   number. */
const assert = require('assert');
const gql = require('../lib/imdb-rating-gql');
const { forShelf } = require('../lib/ratings-shelf');

const TITLES = {
  tt0111161: { title: 'The Shawshank Redemption', year: 1994 },
  tt1375666: { title: 'Inception', year: 2010 },
  tt1160419: { title: 'Dune', year: 2021 }
};

let calls = [];
function fake(url, opts) {
  const body = opts && opts.body ? String(opts.body) : '';
  if (/suggestion/.test(url)) {
    const q = decodeURIComponent(url.split('/x/')[1].replace('.json', '')).toLowerCase();
    calls.push({ kind: 'suggest', q });
    if (q.startsWith('inception')) return { d: [{ id: 'tt1375666', y: 2010 }] };
    if (q.startsWith('dune')) return { d: [{ id: 'tt1160419', y: 2021 }] };
    return { d: [] };
  }
  const query = body ? JSON.parse(body).query : '';
  if (/titles\(ids:/.test(query)) {
    const ids = Array.from(query.matchAll(/"(tt\d+)"/g)).map((m) => m[1]);
    calls.push({ kind: 'batch', ids });
    return {
      data: {
        titles: ids.map((id) => ({
          id,
          ratingsSummary: id === 'tt0000001' ? { aggregateRating: null, voteCount: 0 } : { aggregateRating: 8.8, voteCount: 1000 }
        }))
      }
    };
  }
  const id = (query.match(/title\(id: "(tt\d+)"/) || [])[1];
  const t = TITLES[id] || { title: 'Unknown', year: 2000 };
  calls.push({ kind: 'title', id });
  return {
    data: {
      title: {
        id,
        titleText: { text: t.title },
        releaseYear: { year: t.year },
        ratingsSummary: { aggregateRating: 9.3, voteCount: 2000 },
        akas: { edges: [] }
      }
    }
  };
}

let ok = 0;
function check(name, fn) { fn(); ok++; console.log('ok ' + ok + ' - ' + name); }

gql.configure({ dir: '/tmp/nova-shelf-test-' + process.pid, fetchJson: fake, now: () => 1700000000000 });
gql.__reset();
calls = [];

(async () => {
  const items = [
    { tconst: 'tt0111161' },
    { name: 'Inception', year: 2010 },
    { name: 'Nope Not A Real Film', year: 2020 },
    { tconst: 'tt0000001' }
  ];
  const out = await forShelf(items);

  check('answers align with the input', () => assert.strictEqual(out.length, 4));
  check('a card with a tconst is answered from the batch', () => {
    assert.strictEqual(out[0].ok, true);
    assert.strictEqual(out[0].rating, 8.8);
    assert.strictEqual(out[0].tconst, 'tt0111161');
  });
  check('a name the provider gave is resolved, then rated', () => {
    assert.strictEqual(out[1].ok, true);
    assert.strictEqual(out[1].tconst, 'tt1375666');
    assert.strictEqual(out[1].rating, 9.3);
  });
  check('a name IMDb does not know draws nothing', () => {
    assert.strictEqual(out[2].ok, false);
    assert.strictEqual(out[2].reason, 'no-match');
    assert.strictEqual(out[2].rating, undefined);
  });
  check('a null rating is not a zero', () => {
    assert.strictEqual(out[3].ok, false);
    assert.strictEqual(out[3].reason, 'no-rating');
    assert.notStrictEqual(out[3].rating, 0);
  });
  check('one ratings request for the shelf', () => {
    const batches = calls.filter((c) => c.kind === 'batch');
    assert.strictEqual(batches.length, 1);
    assert.deepStrictEqual(batches[0].ids, ['tt0111161', 'tt0000001']);
  });
  check('suggestions only for the cards with no tconst', () => {
    const s = calls.filter((c) => c.kind === 'suggest').map((c) => c.q);
    assert.deepStrictEqual(s, ['inception', 'nope not a real film']);
  });

  /* Second visit: the cache answers, so nothing goes to the network. */
  calls = [];
  const again = await forShelf(items);
  check('the second visit to the shelf makes no request', () => {
    assert.strictEqual(calls.length, 0);
    assert.strictEqual(again[0].rating, 8.8);
    assert.strictEqual(again[1].rating, 9.3);
  });

  /* A year that disagrees with the title it found is a no, not a maybe. */
  calls = [];
  const wrongYear = await forShelf([{ name: 'Dune', year: 1999 }]);
  check('a title that does not state the queried year draws nothing', () => {
    assert.strictEqual(wrongYear[0].ok, false);
    assert.strictEqual(wrongYear[0].reason, 'no-match');
  });

  /* Longer than the endpoint's batch limit: chunks, and no tail marked as
     having no rating. */
  calls = [];
  const many = [];
  for (let i = 0; i < 45; i++) many.push({ tconst: 'tt' + String(1000000 + i) });
  const long = await forShelf(many);
  check('a shelf longer than the batch limit is asked in chunks', () => {
    const batches = calls.filter((c) => c.kind === 'batch');
    assert.strictEqual(batches.length, 2);
    assert.strictEqual(batches[0].ids.length, 40);
    assert.strictEqual(batches[1].ids.length, 5);
    assert.strictEqual(long.filter((r) => r.ok).length, 45);
  });

  console.log('# ' + ok + ' assertions green');
})().catch((e) => { console.error('FAIL ' + e.message); process.exit(1); });
