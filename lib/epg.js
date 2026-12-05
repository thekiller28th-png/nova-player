'use strict';
const fs = require('fs');
const path = require('path');
const { request } = require('./xtream');

const HOUR = 3600 * 1000;
const WINDOW_BACK = 12 * HOUR;
const WINDOW_FWD = 72 * HOUR;

function parseXmltvTime(s) {
  if (!s) return null;
  const m = String(s).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return null;
  const [, y, mo, d, h, mi, se, tz] = m;
  let t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(se || 0));
  if (tz) {
    const sign = tz[0] === '-' ? -1 : 1;
    const off = (+tz.slice(1, 3)) * 60 + (+tz.slice(3, 5));
    t -= sign * off * 60000;
  }
  return t;
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

function attr(block, name) {
  const m = block.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : '';
}
function tagText(block, tag) {
  const m = block.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>'));
  return m ? decodeEntities(m[1].replace(/<[^>]+>/g, ' ')) : '';
}

class Epg {
  constructor(userDataDir) {
    this.file = path.join(userDataDir, 'nova-epg.json');
    this.data = { ts: 0, channels: {} };
    this.loading = null;
    this.load();
  }
  load() {
    try { this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { this.data = { ts: 0, channels: {} }; }
    if (!this.data.channels) this.data.channels = {};
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data));
    } catch (e) {}
  }
  isFresh(maxAgeMs = 6 * 3600 * 1000) { return this.data.ts && (Date.now() - this.data.ts) < maxAgeMs; }
  has(channelId) { return !!(this.data.channels[channelId] && this.data.channels[channelId].length); }
  get(channelId, from, to) {
    const list = this.data.channels[channelId] || [];
    return list.filter(p => p.e > from && p.s < to);
  }
  nowNext(channelId, at = Date.now()) {
    const list = this.data.channels[channelId] || [];
    let now = null, next = null;
    for (const p of list) {
      if (p.s <= at && p.e > at) now = p;
      else if (p.s > at && (!next || p.s < next.s)) next = p;
    }
    return { now, next };
  }
  async refresh(xtreamUrl) {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const r = await request(xtreamUrl, { timeout: 180000 });
      const text = r.body.toString('utf8');
      const from = Date.now() - WINDOW_BACK;
      const to = Date.now() + WINDOW_FWD;
      const channels = {};
      let count = 0;
      const re = /<programme\b([\s\S]*?)<\/programme>/g;
      let m;
      while ((m = re.exec(text))) {
        const block = m[1];
        const start = parseXmltvTime(attr(block, 'start'));
        const stop = parseXmltvTime(attr(block, 'stop'));
        if (!start || !stop) continue;
        if (stop < from || start > to) continue;
        const ch = attr(block, 'channel');
        if (!ch) continue;
        const title = tagText(block, 'title');
        if (!title) continue;
        (channels[ch] = channels[ch] || []).push({
          s: start, e: stop, t: title,
          d: tagText(block, 'desc').slice(0, 600),
          c: tagText(block, 'category')
        });
        count++;
        if (count > 400000) break;
      }
      for (const k of Object.keys(channels)) channels[k].sort((a, b) => a.s - b.s);
      this.data = { ts: Date.now(), channels };
      this.save();
      return { programmes: count, channels: Object.keys(channels).length };
    })().finally(() => { this.loading = null; });
    return this.loading;
  }
}

module.exports = { Epg, parseXmltvTime, decodeEntities };
