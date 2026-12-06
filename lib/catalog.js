'use strict';
/* Nova - catalogue store.

   One fetch per section, written to disk, read back on every later launch.
   The app never waits on the provider to draw a screen: if a catalogue exists
   on disk the window opens from it, and a refresh runs behind that.

   Layout, per provider+account:
     <userData>/catalog/<key>/meta.json      counts, timestamps, completeness
     <userData>/catalog/<key>/<section>.json  finished section, one array
     <userData>/catalog/<key>/<section>.part  in-progress section, NDJSON
     <userData>/catalog/<key>/index.json      prepared search index

   A sync writes each item to the .part file as it arrives, so a refresh that
   dies halfway leaves usable data behind instead of nothing. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { streamJson } = require('./json-stream');

const SECTIONS = ['cats', 'live', 'series', 'vod'];

function pick(obj, keys, dflt) {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && String(v).trim() !== '' && String(v) !== '0') return v;
  }
  return dflt;
}
function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
/* Artwork paths arrive in every shape a provider can produce: absolute, a
   path with a leading slash, a bare relative path, a protocol-relative URL or
   a Windows backslash path. All of them resolve against the server address,
   because a path that does not is a blank card on every screen. */
function abs(server, v) {
  let s = String(v == null ? '' : v).trim().replace(/^["']+|["']+$/g, '').replace(/\\/g, '/');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const base = String(server || '').replace(/\/+$/, '');
  if (!base) return '';
  if (/^\/\//.test(s)) return base.split('://')[0] + ':' + s;
  if (/^\//.test(s)) return base + s;
  return base + '/' + s.replace(/^(\.\/)+/, '');
}

function normMovie(s, server) {
  return {
    kind: 'movie',
    id: String(s.stream_id),
    name: s.name || 'Untitled',
    catId: String(s.category_id || ''),
    art: abs(server, pick(s, ['stream_icon', 'movie_image', 'cover', 'cover_big'], '')),
    rating: num(s.rating, 0),
    added: num(s.added, 0),
    /* The provider's own trailer id, when the row carries one. */
    youtube: String(s.youtube_trailer || s.youtube || '').trim(),
    ext: s.container_extension || 'mp4'
  };
}
function normLive(s, server) {
  return {
    kind: 'live',
    id: String(s.stream_id),
    name: s.name || 'Channel',
    num: num(s.num, 0),
    catId: String(s.category_id || ''),
    art: abs(server, pick(s, ['stream_icon', 'movie_image', 'cover', 'cover_big'], '')),
    epgId: s.epg_channel_id ? String(s.epg_channel_id) : '',
    archive: String(s.tv_archive) === '1',
    ext: 'm3u8'
  };
}
function normSeries(s, server) {
  return {
    kind: 'series',
    id: String(s.series_id),
    name: s.name || 'Untitled',
    catId: String(s.category_id || ''),
    art: abs(server, pick(s, ['cover', 'stream_icon'], '')),
    backdrop: abs(server, pick(s, ['backdrop_path'], '')),
    plot: pick(s, ['plot'], ''),
    rating: num(pick(s, ['rating'], 0), 0),
    released: pick(s, ['releaseDate'], ''),
    genre: pick(s, ['genre'], ''),
    youtube: String(s.youtube_trailer || s.youtube || '').trim()
  };
}
function normCat(c) {
  return { id: String(c.category_id), name: c.category_name || 'Unnamed' };
}

class Catalog {
  constructor(root) {
    this.root = root;
    this.mem = new Map();       // key -> {vod, live, series, cats}
    this.metaCache = new Map(); // key -> meta
  }

  key(server, username) {
    return crypto.createHash('sha1').update(String(server) + '|' + String(username)).digest('hex').slice(0, 16);
  }
  dir(key) { return path.join(this.root, key); }
  file(key, name, ext) { return path.join(this.dir(key), name + '.' + ext); }

  readMeta(key) {
    if (this.metaCache.has(key)) return this.metaCache.get(key);
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(this.file(key, 'meta', 'json'), 'utf8')); } catch (e) { meta = null; }
    if (!meta) return null;
    this.metaCache.set(key, meta);
    return meta;
  }
  writeMeta(key, meta) {
    try {
      fs.mkdirSync(this.dir(key), { recursive: true });
      const tmp = this.file(key, 'meta', 'json.tmp');
      fs.writeFileSync(tmp, JSON.stringify(meta));
      fs.renameSync(tmp, this.file(key, 'meta', 'json'));
      this.metaCache.set(key, meta);
    } catch (e) { console.error('catalog meta write failed', e.message); }
  }

  /* read one section: finished file first, then a partial NDJSON left by an
     interrupted sync. Both are plain data; a corrupt line is skipped. */
  readSection(key, name) {
    const cache = this.mem.get(key);
    if (cache && cache[name]) return cache[name];
    let items = null;
    try {
      items = JSON.parse(fs.readFileSync(this.file(key, name, 'json'), 'utf8'));
    } catch (e) { items = null; }
    if (!items) {
      try {
        const text = fs.readFileSync(this.file(key, name, 'part'), 'utf8');
        const out = [];
        for (const line of text.split('\n')) {
          if (!line) continue;
          try { out.push(JSON.parse(line)); } catch (e2) { /* skip a torn line */ }
        }
        if (out.length) items = out;
      } catch (e) { items = null; }
    }
    if (!items) return null;
    if (!this.mem.has(key)) this.mem.set(key, {});
    this.mem.get(key)[name] = items;
    return items;
  }

  has(key) {
    const meta = this.readMeta(key);
    return !!(meta && meta.counts && (meta.counts.vod || meta.counts.live || meta.counts.series));
  }

  /* Everything a first screen needs, in one small payload. */
  home(key, wantIds) {
    const vod = this.readSection(key, 'vod') || [];
    const live = this.readSection(key, 'live') || [];
    const series = this.readSection(key, 'series') || [];
    const meta = this.readMeta(key) || {};
    const withArt = vod.filter(m => m.art);
    const featured = [];
    const seen = new Set();
    for (let i = 0; i < 6 && withArt.length; i++) {
      const m = withArt[Math.floor(Math.random() * Math.min(withArt.length, 40))];
      if (!m || seen.has(m.id)) continue;
      seen.add(m.id);
      featured.push(m);
    }
    if (!featured.length && series.length) featured.push(series[0]);
    if (!featured.length && vod.length) featured.push(vod[0]);
    const trending = vod.slice().sort((a, b) => (b.added || 0) - (a.added || 0)).slice(0, 18);
    const resolve = [];
    for (const w of wantIds || []) {
      const pool = w.kind === 'movie' ? vod : w.kind === 'series' ? series : live;
      const hit = pool.find(x => String(x.id) === String(w.id));
      if (hit) resolve.push(hit);
    }
    return {
      featured,
      trending,
      live: live.slice(0, 12),
      series: series.slice(0, 18),
      resolve,
      counts: meta.counts || { vod: vod.length, live: live.length, series: series.length }
    };
  }

  /* ---- search index cache ---- */
  readIndex(key) {
    try { return JSON.parse(fs.readFileSync(this.file(key, 'index', 'json'), 'utf8')); } catch (e) { return null; }
  }
  writeIndex(key, data) {
    try {
      fs.mkdirSync(this.dir(key), { recursive: true });
      const tmp = this.file(key, 'index', 'json.tmp');
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, this.file(key, 'index', 'json'));
      return true;
    } catch (e) { return false; }
  }

  /* ---- sync ---- */
  async sync(xt, key, emit) {
    const server = xt.server;
    const dir = this.dir(key);
    fs.mkdirSync(dir, { recursive: true });
    const meta = this.readMeta(key) || { version: 1, server, username: xt.username, counts: {}, complete: {}, syncedAt: 0 };
    meta.server = server;
    meta.username = xt.username;
    meta.counts = meta.counts || {};
    meta.complete = meta.complete || {};
    meta.startedAt = Date.now();
    meta.error = null;
    this.writeMeta(key, meta);

    const say = (p) => { try { emit(p); } catch (e) {} };

    const sections = [
      { name: 'live', action: 'get_live_streams', norm: normLive },
      { name: 'series', action: 'get_series', norm: normSeries },
      { name: 'vod', action: 'get_vod_streams', norm: normMovie }
    ];

    // categories are tiny and let the chips render before the big lists land
    try {
      say({ section: 'cats', phase: 'start' });
      const cats = {
        live: (await xt.call('get_live_categories') || []).map(normCat),
        vod: (await xt.call('get_vod_categories') || []).map(normCat),
        series: (await xt.call('get_series_categories') || []).map(normCat)
      };
      fs.writeFileSync(this.file(key, 'cats', 'json'), JSON.stringify(cats));
      if (this.mem.has(key)) this.mem.get(key).cats = cats;
      meta.counts.cats = cats.live.length + cats.vod.length + cats.series.length;
      meta.complete.cats = true;
      this.writeMeta(key, meta);
      say({ section: 'cats', phase: 'done', count: meta.counts.cats });
    } catch (e) {
      meta.complete.cats = false;
      meta.error = 'categories: ' + e.message;
      this.writeMeta(key, meta);
      say({ section: 'cats', phase: 'error', error: e.message });
    }

    for (const sec of sections) {
      const partFile = this.file(key, sec.name, 'part');
      let fd = null;
      try { fd = fs.openSync(partFile, 'w'); } catch (e) { fd = null; }
      const items = [];
      let pending = [];
      const flush = () => {
        if (!fd || !pending.length) return;
        try { fs.writeSync(fd, pending.join('\n') + '\n'); } catch (e) {}
        pending = [];
      };
      say({ section: sec.name, phase: 'start', count: 0 });
      const t0 = Date.now();
      try {
        const res = await streamJson(xt.api({ action: sec.action }), {
          timeout: 120000,
          onItem: (raw) => {
            const it = sec.norm(raw, server);
            if (!it || !it.id || it.id === 'undefined') return;
            items.push(it);
            pending.push(JSON.stringify(it));
            if (pending.length >= 500) {
              flush();
              say({ section: sec.name, phase: 'items', count: items.length, bytes: 0, total: 0 });
            }
          },
          onProgress: (p) => say({ section: sec.name, phase: 'items', count: p.items, bytes: p.bytes, total: p.total })
        });
        flush();
        if (!items.length) throw new Error('The provider returned an empty list');
        fs.writeFileSync(this.file(key, sec.name, 'json'), JSON.stringify(items));
        try { fs.unlinkSync(partFile); } catch (e) {}
        if (!this.mem.has(key)) this.mem.set(key, {});
        this.mem.get(key)[sec.name] = items;
        meta.counts[sec.name] = items.length;
        meta.complete[sec.name] = true;
        meta.lastSectionMs = Date.now() - t0;
        /* Does this provider carry programme data at all? One channel is
           enough to answer it, and the answer decides whether any programme
           surface exists in the app. */
        if (sec.name === 'live' && items.length) {
          try {
            const r = await xt.call('get_short_epg', { stream_id: items[0].id, limit: 2 });
            meta.epg = !!((r && r.epg_listings) || []).length;
          } catch (e) { meta.epg = false; }
        }
        this.writeMeta(key, meta);
        say({ section: sec.name, phase: 'done', count: items.length, bytes: res.bytes, ms: Date.now() - t0 });
      } catch (e) {
        flush();
        if (fd) { try { fs.closeSync(fd); } catch (e2) {} fd = null; }
        meta.complete[sec.name] = false;
        meta.error = sec.name + ': ' + e.message;
        // keep whatever arrived: a half list is still a usable catalogue
        if (items.length) {
          meta.counts[sec.name] = items.length;
          if (!this.mem.has(key)) this.mem.set(key, {});
          this.mem.get(key)[sec.name] = items;
        }
        this.writeMeta(key, meta);
        say({ section: sec.name, phase: 'error', error: e.message, count: items.length });
      } finally {
        if (fd) { try { fs.closeSync(fd); } catch (e) {} }
      }
    }

    meta.syncedAt = Date.now();
    meta.syncMs = meta.syncedAt - meta.startedAt;
    const allDone = ['vod', 'live', 'series'].every(s => meta.complete[s]);
    meta.completeAll = allDone;
    this.writeMeta(key, meta);
    say({ section: '*', phase: 'done', complete: allDone, counts: meta.counts });
    return meta;
  }
}

module.exports = { Catalog, SECTIONS };
