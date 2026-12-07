'use strict';
const http = require('http');
const https = require('https');
const zlib = require('zlib');
const { URL } = require('url');

/* Server addresses arrive in every shape a person can type or paste: with or
   without a scheme, a trailing slash, a path suffix, or as a full playlist
   link. Normalise to an origin plus optional path. */
function normalizeServer(raw) {
  let s = String(raw || '').trim().replace(/^["'<]+|["'>]+$/g, '').replace(/\s+/g, '');
  if (!s) throw new Error('Server address is required');
  if (/^#EXTM3U/i.test(s)) return s;
  /* A pasted address sometimes carries its scheme twice: http://http://host */
  for (let i = 0; i < 3; i++) s = s.replace(/^https?:\/\/(?=https?:\/\/)/i, '');
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s.replace(/^\/+/, '');
  s = s.replace(/\/+$/, '');
  let u;
  try { u = new URL(s); } catch (e) { throw new Error('That server address does not look valid'); }
  /* A playlist link is used whole: its path and query carry the account. */
  if (/\/get\.php\?/i.test(s) || /\.m3u8?(\?|$)/i.test(s)) return u.protocol + '//' + u.hostname.toLowerCase() + (u.port ? ':' + u.port : '') + u.pathname + u.search;
  if (!u.hostname) throw new Error('That server address does not look valid');
  /* People paste the endpoint rather than the base: drop it. The port stays as
     typed; when it is omitted the URL layer already defaults to 80 or 443. */
  const path = u.pathname.replace(/\/(player_api|get|panel_api|xmltv)\.php$/i, '').replace(/\/+$/, '');
  const port = u.port ? ':' + u.port : '';
  return u.protocol + '//' + u.hostname.toLowerCase() + port + path;
}
/* Panels move between http and https without telling anyone. The other scheme
   is one request away, and whichever answers is remembered. */
function altScheme(server) {
  if (/^https:\/\//i.test(server)) return server.replace(/^https:\/\//i, 'http://').replace(/:443$/, '');
  if (/^http:\/\//i.test(server)) return server.replace(/^http:\/\//i, 'https://').replace(/:80$/, '');
  return null;
}
function looksLikePlaylist(raw) {
  const s = String(raw || '').trim();
  return /^#EXTM3U/i.test(s) || /\/get\.php\?/i.test(s) || /\.m3u8?(\?|$)/i.test(s);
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
/* A non-2xx answer, or a web page where data was expected, is never "no
   content": it is the provider refusing or misrouting, and it says so. */
async function getJson(url, opts) {
  const r = await request(url, opts);
  const type = String(r.headers['content-type'] || '');
  const text = r.body.toString('utf8');
  const looksHtml = /html/i.test(type) || /^\s*</.test(text);
  if (r.status >= 400) {
    if (looksHtml) throw new Error('The provider returned a web page instead of data (HTTP ' + r.status + ')');
    throw new Error('The provider answered HTTP ' + r.status);
  }
  if (looksHtml) throw new Error('The provider returned a web page instead of data (HTTP ' + r.status + ')');
  try { return JSON.parse(text); } catch (e) {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
    throw new Error('The provider answered HTTP ' + r.status + ' but the body was not valid JSON');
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
  /* Try the address as given, then the other scheme. Sets this.server to the
     one that answered, so the caller can store it. */
  async authWithFallback() {
    const first = this.server;
    const bases = [first];
    const alt = altScheme(first);
    if (alt) bases.push(alt);
    /* A path in the address is often the web player, not the panel. The bare
       origin is the last try before giving up. */
    try {
      const u = new URL(first);
      if (u.pathname && u.pathname !== '/') {
        const origin = u.protocol + '//' + u.hostname + (u.port ? ':' + u.port : '');
        if (!bases.includes(origin)) bases.push(origin);
        const oalt = altScheme(origin);
        if (oalt && !bases.includes(oalt)) bases.push(oalt);
      }
    } catch (e) {}
    let firstErr = null;
    for (const base of bases) {
      this.server = base;
      try { const data = await this.auth(); return { data, server: base, fellBack: base !== first, firstError: firstErr ? firstErr.message : null }; }
      catch (e) { if (!firstErr) firstErr = e; }
    }
    this.server = first;
    throw firstErr || new Error('Could not reach the server');
  }
  streamUrl(kind, id, ext) {
    /* The panel's URL space has three kinds: live, movie, series. An episode is
       served under series - /series/<user>/<pass>/<episode id>.<ext> - and the
       app plays episodes with kind 'episode', so that maps here. Without this
       every episode asked for /episode/..., which no panel serves. */
    const dir = kind === 'episode' ? 'series' : kind;
    const sid = String(id == null ? '' : id).trim();
    /* An id that is missing, or the string "undefined" left behind by a payload
       that had none, is a 404 the viewer reads as a broken player. Said here
       instead, in the one place that knows the address cannot exist. */
    if (!sid || sid === 'undefined' || sid === 'null' || sid === '0') {
      throw new Error('The provider did not give a stream id for this title');
    }
    /* The container is per item and comes from the panel, never from a default
       chosen here: a show can be served as mkv while the films beside it are
       mp4, and asking for the wrong extension is a 404 that looks like a
       player fault. The extension is normalised so a panel that states ".MKV"
       still produces one dot. */
    const clean = String(ext == null ? '' : ext).trim().toLowerCase().replace(/^\.+/, '');
    const base = `${this.server}/${dir}/${encodeURIComponent(this.username)}/${encodeURIComponent(this.password)}`;
    if (kind === 'live') return `${base}/${encodeURIComponent(sid)}.${clean || 'm3u8'}`;
    return `${base}/${encodeURIComponent(sid)}.${clean || 'mp4'}`;
  }
  epgUrl() {
    return `${this.server}/xmltv.php?username=${encodeURIComponent(this.username)}&password=${encodeURIComponent(this.password)}`;
  }
}

/* One diagnostic call: never throws, always printable, never carries the
   password into its output. */
async function probeCall(label, url, opts = {}) {
  /* The password travels in the query string and some panels echo it back in
     the body, so both places are scrubbed before anything leaves this call. */
  const redact = (u) => String(u || '')
    .replace(/(password=)[^&\s"']*/gi, '$1***')
    .replace(/("password"\s*:\s*")[^"]*(")/gi, '$1***$2')
    .replace(/\/(live|movie|series)\/([^\/]+)\/([^\/]+)\//g, (m, kind, u) => '/' + kind + '/' + u + '/***/');
  const out = { label, url: redact(url), status: null, bytes: 0, gzip: false, type: '', items: null, keys: null, head: '', error: null, ms: 0 };
  const t0 = Date.now();
  try {
    const r = await request(url, { timeout: opts.timeout || 30000 });
    out.status = r.status;
    out.bytes = r.body.length;
    out.gzip = /gzip/i.test(String(r.headers['content-encoding'] || ''));
    out.type = String(r.headers['content-type'] || '').split(';')[0];
    const text = r.body.toString('utf8');
    out.head = redact(text.slice(0, 300));
    if (r.status >= 400) { out.error = 'HTTP ' + r.status; out.ms = Date.now() - t0; return out; }
    let data = null;
    try { data = JSON.parse(text); } catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { data = JSON.parse(m[0]); } catch (_) {} }
    }
    if (data == null) { out.error = /^\s*</.test(text) ? 'HTML instead of JSON' : 'Not JSON'; out.ms = Date.now() - t0; return out; }
    if (opts.keepData) out.data = data;
    if (Array.isArray(data)) { out.items = data.length; out.keys = ['<array>']; }
    else {
      out.keys = Object.keys(data).slice(0, 14);
      const arr = Object.values(data).find((v) => Array.isArray(v));
      out.items = arr ? arr.length : null;
    }
  } catch (e) {
    const m = String((e && e.message) || e);
    if (/EPROTO|SSL|TLS|certificate/i.test(m)) out.error = 'TLS handshake failed - this address does not speak https';
    else if (/ENOTFOUND|EAI_AGAIN/i.test(m)) out.error = 'That hostname does not resolve';
    else if (/ECONNREFUSED/i.test(m)) out.error = 'Connection refused on that port';
    else if (/ETIMEDOUT|did not respond/i.test(m)) out.error = 'The server did not answer in time';
    else if (/ECONNRESET/i.test(m)) out.error = 'The connection was reset';
    else out.error = m;
  }
  out.ms = Date.now() - t0;
  return out;
}

module.exports = { Xtream, normalizeServer, altScheme, looksLikePlaylist, probeCall, request, getText, getJson };
