'use strict';
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');

function normalizeServer(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('Server address is required');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/+$/, '');
  const u = new URL(s);
  if (!u.hostname) throw new Error('That server address does not look valid');
  return s;
}

function request(url, opts = {}) {
  const { timeout = 20000, maxRedirects = 6, headers = {}, method = 'GET', body = null } = opts;
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, val) => { if (!settled) { settled = true; err ? reject(err) : resolve(val); } };
    let u;
    try { u = new URL(url); } catch (e) { return done(new Error('Invalid URL: ' + url)); }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      method, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, timeout,
      headers: Object.assign({ 'User-Agent': 'Cinema/1.0', 'Accept': '*/*', 'Accept-Encoding': 'gzip, deflate' }, headers)
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return request(next, Object.assign({}, opts, { maxRedirects: maxRedirects - 1 })).then(v => done(null, v), e => done(e));
      }
      const chunks = [];
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
      else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
      stream.on('data', c => chunks.push(c));
      stream.on('end', () => done(null, { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      stream.on('error', e => done(e));
    });
    req.on('timeout', () => { req.destroy(new Error('The server did not respond in time')); });
    req.on('error', e => done(e));
    if (body) req.write(body);
    req.end();
  });
}

async function getText(url, opts) {
  const r = await request(url, opts);
  if (r.status >= 400) throw new Error('Server returned ' + r.status);
  return r.body.toString('utf8');
}
async function getJson(url, opts) {
  const t = await getText(url, opts);
  try { return JSON.parse(t); } catch (e) {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
    throw new Error('The server did not return valid data');
  }
}

class Xtream {
  constructor(server, username, password) {
    this.server = normalizeServer(server);
    this.username = String(username || '');
    this.password = String(password || '');
    if (!this.username || !this.password) throw new Error('Username and password are required');
  }
  api(params = {}) {
    const q = new URLSearchParams(Object.assign({ username: this.username, password: this.password }, params));
    return `${this.server}/player_api.php?${q.toString()}`;
  }
  async call(action, params = {}) {
    const p = Object.assign({}, params);
    if (action) p.action = action;
    return getJson(this.api(p));
  }
  async auth() {
    const data = await this.call(null);
    if (!data || !data.user_info) throw new Error('Unexpected response from the provider');
    const ui = data.user_info;
    if (String(ui.auth) === '0' || ui.auth === 0) throw new Error('The provider rejected these details');
    return data;
  }
  streamUrl(kind, id, ext) {
    const base = `${this.server}/${kind}/${encodeURIComponent(this.username)}/${encodeURIComponent(this.password)}`;
    if (kind === 'live') return `${base}/${id}.${ext || 'm3u8'}`;
    return `${base}/${id}.${ext || 'mp4'}`;
  }
  epgUrl() {
    return `${this.server}/xmltv.php?username=${encodeURIComponent(this.username)}&password=${encodeURIComponent(this.password)}`;
  }
}

module.exports = { Xtream, normalizeServer, request, getText, getJson };
