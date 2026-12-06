'use strict';
/* Live check against IMDb's media host. Not part of the unit run: it needs a
   signed URL minted in the last 24 hours, and a signed URL is a bearer token.

   IMDB_HLS='https://imdb-video.../master.m3u8?Expires=..&Signature=..&Key-Pair-Id=..' \
   IMDB_MP4='https://imdb-video.../720p.mp4?Expires=..&Signature=..&Key-Pair-Id=..' \
     node test/live.js

   What it proves, in order: the master plays with its signature, the variant
   playlists and segments below it play without one (which is why hls.js can
   resolve them relative to the master and drop the query), the mp4 answers a
   range request, and every response carries Access-Control-Allow-Origin: * so
   the renderer can fetch it without a proxy.
*/
const https = require('https');

const HLS = process.env.IMDB_HLS || '';
const MP4 = process.env.IMDB_MP4 || '';
if (!HLS || !MP4) {
  console.error('set IMDB_HLS and IMDB_MP4 to fresh signed URLs');
  process.exit(2);
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function get(url, opts) {
  const o = opts || {};
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: Object.assign({ 'user-agent': UA, 'accept': '*/*' }, o.headers || {})
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => { if (chunks.length < 64) chunks.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.setTimeout(15000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

let bad = 0;
function check(name, cond, detail) {
  if (cond) console.log('  ok   ' + name);
  else { bad++; console.log('  FAIL ' + name + (detail ? ' :: ' + detail : '')); }
}
function cors(h) { return String(h['access-control-allow-origin'] || '') === '*'; }

(async function run() {
  const origin = { origin: 'http://127.0.0.1:8722' };

  const master = await get(HLS, { headers: origin });
  check('master playlist answers 200', master.status === 200, String(master.status));
  check('master sends Access-Control-Allow-Origin: *', cors(master.headers), JSON.stringify(master.headers['access-control-allow-origin']));
  const variants = master.body.split('\n').filter((l) => l && l[0] !== '#');
  check('master lists variant playlists', variants.length > 0, master.body.slice(0, 80));

  const base = HLS.split('?')[0].replace(/[^/]*$/, '');
  const vurl = base + variants[variants.length - 1];
  const variant = await get(vurl, { headers: origin });
  check('a variant playlist plays without the signature', variant.status === 200, String(variant.status));
  check('variant sends Access-Control-Allow-Origin: *', cors(variant.headers));
  const segs = variant.body.split('\n').filter((l) => l && l[0] !== '#');
  check('variant lists segments', segs.length > 0);

  if (segs.length) {
    const seg = await get(base + segs[0], { headers: Object.assign({ range: 'bytes=0-2047' }, origin) });
    check('a segment plays without the signature', seg.status === 200 || seg.status === 206, String(seg.status));
    check('segment sends Access-Control-Allow-Origin: *', cors(seg.headers));
  }

  const mp4 = await get(MP4, { headers: Object.assign({ range: 'bytes=0-2047' }, origin) });
  check('mp4 answers a range request', mp4.status === 206, String(mp4.status));
  check('mp4 is video/mp4', /video\/mp4/.test(String(mp4.headers['content-type'] || '')), String(mp4.headers['content-type']));
  check('mp4 sends Access-Control-Allow-Origin: *', cors(mp4.headers));

  const bare = HLS.split('?')[0] + '?Expires=' + (/Expires=(\d+)/.exec(HLS) || [])[1];
  const noSig = await get(bare);
  check('the master without its signature is refused (403 MissingKey)', noSig.status === 403 && /MissingKey/.test(noSig.body), String(noSig.status));

  console.log(bad ? '\n' + bad + ' failed' : '\nall live checks passed');
  process.exit(bad ? 1 : 0);
})();
