'use strict';
/* The loopback playlist proxy, exercised over real HTTP.
   `node test/dm-proxy.test.js` - binds 127.0.0.1 on a random port, no network. */
const assert = require('assert');
const http = require('http');
const dm = require('../lib/dm');

let passed = 0, failed = 0;
function ok(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { passed++; console.log('  ok   ' + name); },
    (e) => { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
  );
}

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
}

function getRaw(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2149280,RESOLUTION=1280x720\nhttps://vod3.cf.dmcdn.net/sec2(abc)/video/008/1.m3u8#cell=cf3\n';
const VARIANT = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0001.ts\n#EXTINF:4,\nseg0002.ts\n#EXT-X-ENDLIST\n';
/* A TS packet: sync byte 0x47 then bytes that are not valid UTF-8, so a proxy
   that decodes the body as a string corrupts it. */
const SEGMENT = Buffer.from([0x47, 0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0x47, 0x1f, 0x8b, 0x00]);

(async function run() {
  const fetched = [];
  dm.__reset();
  dm.__setDeps({
    now: () => 1000,
    log: () => {},
    fetchJson: async (url) => {
      if (/user\/justwatch/.test(url)) return { list: [{ id: 'jw1', title: 'Ayla | movie | 2017 | Official Trailer' }] };
      if (/player\/metadata/.test(url)) return { qualities: { auto: [{ url: 'https://cdndirector.dailymotion.com/cdn/manifest/video/x1.m3u8?sec=SIG&dmTs=1&dmV1st=v' }] } };
      return { list: [] };
    },
    fetchBuffer: async (url) => {
      fetched.push(url);
      if (/video\/008\/1\.m3u8/.test(url)) return Buffer.from(VARIANT, 'utf8');
      if (/seg0001\.ts|seg0002\.ts/.test(url)) return SEGMENT;
      throw new Error('unexpected buffer ' + url);
    },
    fetchText: async (url) => {
      fetched.push(url);
      if (/\.m3u8/.test(url) && /cdndirector/.test(url)) return MASTER;
      if (/video\/008\/1\.m3u8/.test(url)) return VARIANT;
      if (/seg0001\.ts|seg0002\.ts/.test(url)) return SEGMENT;
      throw new Error('unexpected ' + url);
    }
  });

  const r = await dm.resolve({ name: 'Ayla', year: 2017 });
  console.log('proxy');

  await ok('resolve returns a loopback master URL', () => {
    assert(r.ok, JSON.stringify(r));
    assert(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+\/m\?src=jw1$/.test(r.url), r.url);
  });

  const master = await get(r.url);
  await ok('the proxy serves the master with every CDN line rewritten', () => {
    assert.strictEqual(master.status, 200);
    assert(/vnd\.apple\.mpegurl/.test(String(master.headers['content-type'])));
    assert.strictEqual(master.headers['access-control-allow-origin'], '*');
    assert(/#EXT-X-STREAM-INF/.test(master.body), master.body);
    assert(!/dmcdn\.net/.test(master.body), 'left a CDN URL: ' + master.body);
  });

  const variantPath = (master.body.match(/\/p\?u=[A-Za-z0-9_-]+/) || [])[0];
  await ok('a rewritten variant URL is fetchable through the proxy', async () => {
    assert(variantPath, 'no variant URL in: ' + master.body);
    const v = await get(r.url.replace(/\/m\?src=jw1$/, variantPath));
    assert.strictEqual(v.status, 200);
    assert(/EXTINF/.test(v.body), v.body);
    assert(!/^seg0001\.ts$/m.test(v.body), 'left a relative segment: ' + v.body);
  });

  await ok('a rewritten segment passes its bytes through', async () => {
    const v = await get(r.url.replace(/\/m\?src=jw1$/, variantPath));
    const segPath = (v.body.match(/\/p\?u=[A-Za-z0-9_-]+/) || [])[0];
    assert(segPath, 'no segment URL');
    const s = await getRaw(r.url.replace(/\/m\?src=jw1$/, segPath));
    assert.strictEqual(s.status, 200);
    assert(s.body.equals(SEGMENT), 'segment bytes changed: ' + s.body.toString('hex'));
    assert(/video\/mp2t/.test(String(s.headers['content-type'])));
  });

  await ok('the proxy refuses a URL that is not on dmcdn', async () => {
    const bad = Buffer.from('https://evil.example/x.m3u8', 'utf8').toString('base64url');
    const res = await get(r.url.replace(/\/m\?src=jw1$/, '/p?u=' + bad));
    assert.strictEqual(res.status, 403);
  });

  await ok('the proxy refuses a request without the token', async () => {
    const bare = r.url.replace(/\/[0-9a-f]+\/m\?src=jw1$/, '/m?src=jw1');
    const res = await get(bare);
    assert.strictEqual(res.status, 403);
  });

  await ok('the master was fetched from the CDN once for one play', () => {
    const hits = fetched.filter((u) => /cdndirector/.test(u));
    assert.strictEqual(hits.length, 1, 'hits: ' + hits.length);
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  dm.__reset();
  process.exit(failed ? 1 : 0);
})();
