'use strict';
/* M3U / M3U8 playlists.
   Some providers hand out a single playlist link instead of an Xtream panel.
   The link carries the account inside it, so nothing else is needed: parse the
   #EXTINF blocks into the same channel shape the API path produces. */

function attr(line, name) {
  const m = line.match(new RegExp(name + '="([^"]*)"', 'i')) || line.match(new RegExp(name + '=([^\\s,]+)', 'i'));
  return m ? m[1].trim() : '';
}

function parse(text) {
  const lines = String(text || '').split(/\r?\n/);
  const channels = [];
  const cats = [];
  const catSeen = new Set();
  let pending = null;
  let group = '';
  let n = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#EXTINF/i.test(line)) {
      n += 1;
      const comma = line.lastIndexOf(',');
      const title = comma >= 0 ? line.slice(comma + 1).trim() : '';
      pending = {
        name: title || attr(line, 'tvg-name') || 'Channel ' + n,
        art: attr(line, 'tvg-logo'),
        epgId: attr(line, 'tvg-id'),
        group: attr(line, 'group-title'),
        num: n
      };
      continue;
    }
    if (/^#EXTGRP:/i.test(line)) { group = line.slice(8).trim(); continue; }
    if (line.startsWith('#')) continue;
    if (!/^https?:\/\//i.test(line) && !/^rtmp/i.test(line)) { pending = null; continue; }
    if (!pending) { pending = { name: 'Channel ' + (n + 1), art: '', epgId: '', group: group, num: n + 1 }; n += 1; }
    const g = pending.group || group || 'Channels';
    if (!catSeen.has(g)) { catSeen.add(g); cats.push({ id: 'g' + cats.length, name: g }); }
    const catId = cats[catSeen.has(g) ? cats.findIndex((c) => c.name === g) : 0].id;
    channels.push({
      kind: 'live',
      id: 'm' + n,
      name: pending.name,
      num: pending.num,
      catId,
      art: pending.art,
      epgId: pending.epgId,
      archive: false,
      ext: /\.ts(\?|$)/i.test(line) ? 'ts' : 'm3u8',
      url: line
    });
    pending = null;
    group = '';
  }
  return { channels, cats };
}

module.exports = { parse };
