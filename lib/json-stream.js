'use strict';
/* Incremental JSON array reader.

   A provider with 32,000 films answers get_vod_streams with a 15-20 MB body.
   Reading that as one string and calling JSON.parse costs a full copy of the
   text, then the whole object graph, before the first item exists - and it
   blocks every other thing in this process while it happens. This reader walks
   the byte stream instead: each top-level object is handed to the caller as
   soon as its closing brace arrives, so peak memory stays near one item and
   progress reports are real rather than invented. */
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');

class ArrayReader {
  constructor(onItem) {
    this.onItem = onItem || function () {};
    this.buf = '';
    this.started = false;
    this.count = 0;
    this.bad = 0;
    this.raw = '';
    this.keepRaw = 0;      // bytes of the head kept for the non-array fallback
  }

  push(chunk) {
    if (!this.started && this.keepRaw < 65536) {
      this.raw += chunk.slice(0, 65536 - this.raw.length);
      this.keepRaw = this.raw.length;
    }
    this.buf += chunk;
    this.scan();
  }

  scan() {
    for (;;) {
      if (!this.started) {
        const k = this.buf.indexOf('[');
        if (k < 0) {
          // a wrapper object may precede the array; keep a tail in case the
          // bracket is split across chunks
          if (this.buf.length > 4096) this.buf = this.buf.slice(-4096);
          return;
        }
        this.started = true;
        this.buf = this.buf.slice(k + 1);
        continue;
      }
      const s = this.buf;
      let depth = 0, inStr = false, esc = false, start = -1, end = -1;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (inStr) {
          if (esc) esc = false;
          else if (c === 92) esc = true;
          else if (c === 34) inStr = false;
          continue;
        }
        if (c === 34) { inStr = true; continue; }
        if (c === 123 || c === 91) {
          if (depth === 0 && start < 0) start = i;
          depth++;
          continue;
        }
        if (c === 125 || c === 93) {
          depth--;
          if (depth === 0 && start >= 0) { end = i; break; }
          continue;
        }
      }
      if (end < 0) {
        // incomplete element: keep from its first brace so it is not re-read
        if (start >= 0) this.buf = s.slice(start);
        else if (s.length > 65536) this.buf = '';
        return;
      }
      const text = s.slice(start, end + 1);
      this.buf = s.slice(end + 1);
      this.emit(text);
    }
  }

  emit(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { this.bad++; return; }
    if (obj && typeof obj === 'object') {
      this.count++;
      this.onItem(obj);
    }
  }

  /* Some servers wrap the list in an object instead of returning an array.
     Only reached when the stream held no array at all. */
  finish() {
    if (this.started && this.buf) {
      // trailing fragment (truncated body): count it as bad rather than throw
      this.bad++;
    }
    if (this.count) return { count: this.count, bad: this.bad };
    const m = this.raw.match(/\[[\s\S]*/);
    if (m) {
      try {
        const arr = JSON.parse(m[0]);
        if (Array.isArray(arr)) { for (const it of arr) { this.count++; this.onItem(it); } }
      } catch (e) { /* not recoverable */ }
    }
    return { count: this.count, bad: this.bad };
  }
}

/* Stream a URL through the reader. Returns when the body ends. */
function streamJson(url, opts) {
  const o = opts || {};
  const timeout = o.timeout || 60000;
  const maxRedirects = o.maxRedirects == null ? 6 : o.maxRedirects;
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, val) => { if (!settled) { settled = true; err ? reject(err) : resolve(val); } };
    let u;
    try { u = new URL(url); } catch (e) { return done(new Error('Invalid URL')); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      method: 'GET',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      timeout,
      headers: Object.assign({ 'User-Agent': 'Cinema/1.0', 'Accept': 'application/json', 'Accept-Encoding': 'gzip, deflate, br' }, o.headers || {})
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return streamJson(next, Object.assign({}, o, { maxRedirects: maxRedirects - 1 })).then(v => done(null, v), e => done(e));
      }
      if (res.statusCode >= 400) { res.resume(); return done(new Error('Server returned ' + res.statusCode)); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream = res;
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());

      const total = Number(res.headers['content-length'] || 0);
      const reader = new ArrayReader(o.onItem);
      let bytes = 0;
      const tick = o.onProgress ? setInterval(() => {
        try { o.onProgress({ items: reader.count, bytes, total }); } catch (e) {}
      }, 250) : null;

      stream.on('data', (c) => {
        bytes += c.length;
        try { reader.push(c.toString('utf8')); }
        catch (e) { /* a chunk boundary we cannot read: skip it */ }
      });
      stream.on('end', () => {
        if (tick) clearInterval(tick);
        let out;
        try { out = reader.finish(); } catch (e) { out = { count: reader.count, bad: reader.bad }; }
        done(null, { count: out.count, bad: out.bad, bytes, total, status: res.statusCode });
      });
      stream.on('error', (e) => { if (tick) clearInterval(tick); done(e); });
    });
    req.on('timeout', () => req.destroy(new Error('The server did not respond in time')));
    req.on('error', (e) => done(e));
    req.end();
  });
}

module.exports = { ArrayReader, streamJson };
