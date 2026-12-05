#!/usr/bin/env node
'use strict';
/* Builds the trending snapshot that ships inside the app.

   The Top 10 row must be populated the moment the window opens, including on a
   machine that has never had a TMDB key and has no network. So a snapshot of
   the trending list travels in the package at lib/data/trending.json, in the
   same shape the refresh writes to the user's own cache. This script produces
   that file from TMDB.

     TMDB_KEY=xxxx node scripts/build-trending.js
     node scripts/build-trending.js <key> [region] [language]

   The file it writes is a list of titles, original titles, years and kinds only: no posters, no
   ids, nothing that could go stale in a way the app would draw. The app matches
   those titles onto whatever the provider actually carries, and a background
   refresh replaces the snapshot with a live list when a key is present. */

const fs = require('fs');
const path = require('path');
const https = require('https');

const OUT = path.join(__dirname, '..', 'lib', 'data', 'trending.json');
const API = 'https://api.themoviedb.org/3';

function get(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function main() {
  const key = process.argv[2] || process.env.TMDB_KEY || process.env.NOVA_TMDB_KEY || '';
  const region = process.argv[3] || process.env.TMDB_REGION || 'US';
  const language = process.argv[4] || process.env.TMDB_LANGUAGE || 'en-US';
  if (!key) {
    console.error('No key. Pass one as the first argument or set TMDB_KEY.');
    process.exit(2);
  }
  const out = [];
  const seen = new Set();
  /* Films and series both, because the row draws from both and his library is
     series-heavy. Five pages each, in popularity order. */
  for (const kind of ['movie', 'tv']) {
    for (const page of [1, 2, 3, 4, 5]) {
      const url = `${API}/trending/${kind}/week?api_key=${encodeURIComponent(key)}&language=${encodeURIComponent(language)}&page=${page}`;
      let r;
      try { r = await get(url); } catch (e) { console.error('  ' + kind + ' page ' + page + ': ' + e.message); continue; }
      for (const t of (r && r.results) || []) {
        const title = t.title || t.name || '';
        if (!title) continue;
        const date = t.release_date || t.first_air_date || '';
        const year = date ? Number(String(date).slice(0, 4)) : null;
        const k = kind === 'tv' ? 'series' : 'movie';
        const sig = k + '|' + title.toLowerCase() + '|' + (year || '');
        if (seen.has(sig)) continue;
        seen.add(sig);
        const original = t.original_title || t.original_name || title;
        out.push({ title, original_title: original, year: year && year > 1900 ? year : null, kind: k, rank: out.length, weight: 0, source: 'tmdb' });
      }
      console.log('  ' + kind + ' page ' + page + ': ' + out.length + ' entries so far');
    }
  }
  if (!out.length) { console.error('Nothing came back; the snapshot was not written.'); process.exit(1); }
  const data = { v: 2, fetchedAt: Date.now(), source: 'tmdb', region, language, entries: out };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data));
  console.log('Wrote ' + out.length + ' entries to ' + OUT);
}

main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
