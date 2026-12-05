/* The bundled trending snapshot.

   The Top 10 row has to be there the moment the window opens, on a machine that
   has never had a key and has no network. This test proves the loader uses the
   file that ships with the app when the user's own cache is absent or stale,
   and that a live refresh takes over once it exists.

   The snapshot file itself is generated with a key:
     node scripts/build-trending.js <key>
   Until that is run, the file carries an empty list and the row falls back to
   the rating ordering, which is what this test also pins down. */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const popular = require('../lib/popular');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-trend-'));
const userDir = path.join(tmp, 'user');
const bundled = path.join(tmp, 'bundled.json');
fs.mkdirSync(userDir, { recursive: true });

const catalogue = {
  vod: [
    { kind: 'movie', id: '1', name: 'Dust and Rain', rating: 7.9, art: 'a', stream_icon: 'a' },
    { kind: 'movie', id: '2', name: 'Nightfall', rating: 7.0, art: 'b', stream_icon: 'b' },
    { kind: 'movie', id: '3', name: 'Paper Lanterns', rating: 7.7, art: 'c', stream_icon: 'c' }
  ],
  series: [{ kind: 'series', id: '9', name: 'Silent Witness', rating: 7.4, art: 'd', cover: 'd' }]
};

function svc(opts) {
  return popular.createService(Object.assign({
    userDataDir: userDir,
    bundledFile: bundled,
    getKey: () => '',
    getCatalogue: () => catalogue
  }, opts || {}));
}

let pass = 0;
function ok(name, cond) { assert.ok(cond, name); pass++; console.log('  ok  ' + name); }

/* 1. no user cache, no bundled file: rating fallback, and it says so */
const empty = svc().get();
ok('with no snapshot the row still exists', Array.isArray(empty.items));
ok('and it is labelled rating-driven', empty.driving === 'rating');

/* 2. a bundled snapshot is used when the user cache is missing */
fs.writeFileSync(bundled, JSON.stringify({
  v: 2, fetchedAt: Date.now(), source: 'tmdb', region: 'EG',
  entries: [
    { title: 'Nightfall', year: null, kind: 'movie', rank: 0, weight: 0, source: 'tmdb' },
    { title: 'Paper Lanterns', year: null, kind: 'movie', rank: 1, weight: 0, source: 'tmdb' }
  ]
}));
const fromBundle = svc().get();
ok('the row is populated from the bundled snapshot', fromBundle.items.length >= 2);
ok('the bundled list drives the order', fromBundle.items[0].name === 'Nightfall' && fromBundle.items[1].name === 'Paper Lanterns');
ok('the row knows it came from the snapshot', fromBundle.ok === true && fromBundle.source === 'tmdb');

/* 3. a user cache that is newer wins over the bundled file */
fs.writeFileSync(path.join(userDir, 'popular.json'), JSON.stringify({
  v: 2, fetchedAt: Date.now(), source: 'tmdb', region: 'EG',
  entries: [{ title: 'Dust and Rain', year: null, kind: 'movie', rank: 0, weight: 0, source: 'tmdb' }]
}));
const userWins = svc().get();
ok('a live cache beats the bundled snapshot', userWins.items[0].name === 'Dust and Rain');

/* 4. a broken snapshot never breaks the screen */
fs.writeFileSync(bundled, '{not json');
fs.unlinkSync(path.join(userDir, 'popular.json'));
const broken = svc().get();
ok('a corrupt snapshot falls back instead of throwing', Array.isArray(broken.items) && broken.items.length > 0);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\ntrending snapshot: ' + pass + ' checks passed');
