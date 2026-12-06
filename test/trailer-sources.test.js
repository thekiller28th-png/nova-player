'use strict';
/* Tests for lib/trailer-sources.js and lib/clip.js. `node test/trailer-sources.test.js` */
const assert = require('assert');
const ts = require('../lib/trailer-sources');
const clip = require('../lib/clip');

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const src = (name, fn) => ({ name: name, resolve: fn });

(async function run() {
  console.log('the chain');

  await ok('the first source that answers wins', async () => {
    ts.__clearSources();
    ts.register(src('a', async () => ({ ok: false, reason: 'no-trailer' })));
    ts.register(src('b', async () => ({ ok: true, url: 'https://x/b.m3u8' })));
    const r = await ts.resolveAny({ name: 'X' });
    assert(r.ok && r.source === 'b' && r.ext === 'm3u8', JSON.stringify(r));
  });

  await ok('a source that throws is a miss, not a crash', async () => {
    ts.__clearSources();
    ts.register(src('bad', async () => { throw new Error('boom'); }));
    ts.register(src('good', async () => ({ ok: true, url: 'https://x/g.mp4' })));
    const r = await ts.resolveAny({ name: 'X' });
    assert(r.ok && r.source === 'good' && r.ext === 'mp4', JSON.stringify(r));
  });

  await ok('with nothing resolved it is a miss, not the film itself', async () => {
    /* The film's own stream used to be the answer here, which is how a Trailer
       press ended up playing the title from a random point. */
    ts.__clearSources();
    ts.register(src('a', async () => ({ ok: false, reason: 'no-match' })));
    const r = await ts.resolveAny({ name: 'X', runtime: '96' });
    assert(!r.ok && r.reason === 'no-trailer' && !r.url, JSON.stringify(r));
  });

  await ok('one deadline covers the chain: a slow source leaves no time for the next', async () => {
    ts.__clearSources();
    let secondRan = false;
    ts.register(src('slow', async () => { await delay(400); return { ok: false, reason: 'no-trailer' }; }));
    ts.register(src('never', async () => { secondRan = true; return { ok: true, url: 'https://x/n.m3u8' }; }));
    const t0 = Date.now();
    const r = await ts.resolveAny({ name: 'X' }, { deadlineMs: 500 });
    const ms = Date.now() - t0;
    assert.strictEqual(secondRan, false, 'the second source should not have run');
    assert(!r.ok && r.source === 'none', JSON.stringify(r));
    assert(ms < 1200, 'took ' + ms);
  });

  await ok('a hanging source is cut off at the deadline and the chain still answers', async () => {
    ts.__clearSources();
    ts.register(src('hang', () => new Promise(() => {})));
    const t0 = Date.now();
    const r = await ts.resolveAny({ name: 'X' }, { deadlineMs: 400 });
    assert(!r.ok && r.source === 'none', JSON.stringify(r));
    assert(Date.now() - t0 < 1200);
  });

  console.log('the clip window');

  await ok('a feature starts a third in and runs thirty seconds', () => {
    const c = clip.describe({ runtime: '112' });
    assert.strictEqual(c.total, 6720);
    assert.strictEqual(c.startAt, 2218);
    assert.strictEqual(c.endAt, c.startAt + 30);
  });

  await ok('a short film still gets its whole window inside the film', () => {
    const c = clip.describe({ runtime: '34' });
    assert(c.startAt >= 0, 'negative start');
    assert(c.endAt <= 34 * 60, 'window past the end: ' + c.endAt);
  });

  await ok('no runtime from the provider still gives a sane point', () => {
    const c = clip.describe({ name: 'X' });
    assert.strictEqual(c.startAt, 600);
  });

  await ok('runtime in "01:52:00" form is understood', () => {
    assert.strictEqual(clip._minutesOf('01:52:00'), 112);
    assert.strictEqual(clip._minutesOf(6720), 112);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
