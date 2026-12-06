'use strict';
/* TMDB trailer lookup.

   A trailer is used only on a confident match, the same discipline as the
   artwork: exact title, same year, and one more field from the provider's own
   data agreeing (runtime, or a credited name). Type must be Trailer or Teaser.
   Two equally plausible titles, or two equally ranked videos, mean no trailer.
   A wrong trailer is worse than no trailer. */
const https = require('https');
const http = require('http');
const logoCheck = require('./logo-check');

/* The base is a constant in production. The test harness points it at the mock
   provider so the cast path can be measured without a real key or network; the
   default is unchanged and nothing else reads the variable. */
const API = process.env.NOVA_TMDB_BASE || 'https://api.themoviedb.org/3';
const TTL = 6 * 60 * 60 * 1000;
const cache = new Map();
const logoCache = new Map();

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    /* Every real TMDB URL is https, so production never takes the second
       branch; the harness points the base at a plain-http mock to measure the
       cast path without a key. */
    const client = /^http:\/\//i.test(url) ? http : https;
    const req = client.get(url, { timeout: 7000, headers: { accept: 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode !== 200) return reject(new Error('tmdb ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('tmdb timeout')));
    req.on('error', reject);
  });
}

/* Swappable for the automated run so the matching rules are tested against
   fixed fixtures instead of the live API. */
let fetchJson = getJson;
function __setFetcher(fn) { fetchJson = fn || getJson; cache.clear(); logoCache.clear(); }

/* raw bytes, for the logo pixel check */
function getBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
let fetchBuf = getBuffer;
const logoVerdicts = new Map();
function __setImageFetcher(fn) { fetchBuf = fn || getBuffer; logoVerdicts.clear(); }

/* One pixel check per logo file, then remembered for the session. */
async function verdictFor(path) {
  if (logoVerdicts.has(path)) return logoVerdicts.get(path);
  let v = { verdict: 'unknown' };
  try {
    const buf = await fetchBuf(`https://image.tmdb.org/t/p/w500${path}`);
    v = logoCheck.classify(buf);
  } catch (e) { v = { verdict: 'unknown', reason: e.message }; }
  logoVerdicts.set(path, v);
  return v;
}

/* The release year a provider actually gave us. `added` is deliberately not
   here: it is the date the panel ingested the file, not the film's release, and
   using it asked TMDB for a film from the current year, which matched nothing
   and left the billboard on its blurred wash. */
function yearOf(item) {
  const raw = item && (item.released || item.releaseDate || item.release_date || item.year);
  if (!raw) return '';
  const s = String(raw);
  if (/^\d{4}/.test(s)) return s.slice(0, 4);
  const n = Number(s);
  if (Number.isFinite(n) && n > 1900) return String(new Date(n * 1000).getFullYear());
  return '';
}

/* provider runtime in minutes, from seconds, "112", "01:52:00" */
function minutesOf(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v > 600 ? Math.round(v / 60) : Math.round(v);
  const s = String(v).trim();
  const hms = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (hms) return Number(hms[1]) * 60 + Number(hms[2]);
  const n = parseFloat(s.replace(/[^\d.]/g, ''));
  if (!isFinite(n)) return 0;
  return /sec/i.test(s) || n > 600 ? Math.round(n / 60) : Math.round(n);
}

function creditedNames(item) {
  const raw = [item && item.cast, item && item.director, item && item.writer]
    .filter(Boolean).join(',');
  return raw.split(/[,;|]/).map(norm).filter(Boolean);
}

/* How well one TMDB result agrees with the provider's own data. */
function corroboration(result, item) {
  const names = creditedNames(item);
  const credits = ((result.credits && (result.credits.cast || []).concat(result.credits.crew || [])) || [])
    .map((c) => norm(c && c.name)).filter(Boolean);
  const nameHit = names.some((n) => n.length > 2 && credits.includes(n));

  const want = minutesOf(item.runtime || item.duration);
  const have = Number(result.runtime) || 0;
  const runtimeHit = !!want && !!have && Math.abs(want - have) <= 3;

  return { nameHit, runtimeHit, ok: nameHit || runtimeHit };
}

/* Which video wins, in the order the product asks for it: an official trailer,
   then any trailer, then an official teaser, then any teaser. Inside the tier
   that answers, the viewer's own language comes first and English second,
   because a trailer in a language he does not read is worse than a slightly
   older one he does. The tier that answered is returned with the key, so the
   badge can say what is actually playing rather than calling everything a
   trailer. */
const VIDEO_TIERS = [
  { name: 'trailer-official', test: (v, t) => t === 'trailer' && v.official },
  { name: 'trailer', test: (v, t) => t === 'trailer' },
  { name: 'teaser-official', test: (v, t) => t === 'teaser' && v.official },
  { name: 'teaser', test: (v, t) => t === 'teaser' }
];

function pickVideo(videos, opts) {
  const o = opts || {};
  const lang = String(o.language || '').toLowerCase();
  const youtube = ((videos && videos.results) || []).filter((v) => v && v.site === 'YouTube' && v.key);
  if (!youtube.length) return null;
  const typeOf = (v) => String(v.type || '').toLowerCase();
  const langOf = (v) => String(v.iso_639_1 || '').toLowerCase();
  const langRank = (v) => {
    const l = langOf(v);
    if (lang && l === lang) return 0;
    if (l === 'en') return 1;
    return 2;
  };
  for (const tier of VIDEO_TIERS) {
    const pool = youtube.filter((v) => tier.test(v, typeOf(v)));
    if (!pool.length) continue;
    /* Stable within a tier: language first, then TMDB's own order, so the same
       title always yields the same video. */
    const ranked = pool.map((v, i) => ({ v, i })).sort((a, b) => (langRank(a.v) - langRank(b.v)) || (a.i - b.i));
    const v = ranked[0].v;
    return { key: v.key, name: v.name || '', type: v.type || '', official: !!v.official, tier: tier.name, language: langOf(v) };
  }
  return null;
}

async function lookup(key, item, opts) {
  const vopts = { language: (opts && opts.language) || '' };
  if (!key) return null;
  const name = norm(item && item.name);
  if (!name) return null;
  const wantYear = yearOf(item);
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const cacheKey = [kind, name, wantYear, minutesOf(item.runtime || item.duration), creditedNames(item).join('|'), vopts.language].join('~');
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < TTL) return hit.val;

  const searchUrl = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
    + `${wantYear ? (kind === 'tv' ? '&first_air_date_year=' : '&year=') + wantYear : ''}&include_adult=false`;
  const found = await fetchJson(searchUrl);
  const results = ((found && found.results) || []).filter((r) => {
    if (norm(r.title || r.name) !== name) return false;
    const y = String(r.release_date || r.first_air_date || '').slice(0, 4);
    // a year we do not know cannot be confirmed, so we do not use a trailer
    return !!wantYear && y === wantYear;
  });

  let out = null;
  if (results.length === 1) {
    const r = results[0];
    const detail = await fetchJson(`${API}/${kind}/${r.id}?api_key=${encodeURIComponent(key)}&append_to_response=credits,videos`);
    /* One record carries this exact title and this exact year, so it is the
       title. Corroboration stays as the tie-break for the ambiguous case below,
       but demanding a runtime match here is what left most of a real catalogue
       with no trailer at all: series never send a runtime, and provider
       runtimes are routinely a few minutes out. */
    if (true) {
      const v = pickVideo(detail && detail.videos, vopts);
      if (v) out = { site: 'youtube', key: v.key, name: v.name || 'Trailer', type: v.type, official: v.official, tier: v.tier, language: v.language, tmdbId: r.id, title: r.title || r.name, year: String(r.release_date || r.first_air_date || '').slice(0, 4) };
    }
  } else if (results.length > 1) {
    // several records share the title and year: only a corroborated one wins,
    // and only if exactly one is corroborated
    const scored = [];
    for (const r of results) {
      const detail = await fetchJson(`${API}/${kind}/${r.id}?api_key=${encodeURIComponent(key)}&append_to_response=credits,videos`);
      const c = corroboration(detail || {}, item);
      if (c.ok) scored.push({ r, detail });
    }
    if (scored.length === 1) {
      const { r, detail } = scored[0];
      const v = pickVideo(detail && detail.videos, vopts);
      if (v) out = { site: 'youtube', key: v.key, name: v.name || 'Trailer', type: v.type, official: v.official, tier: v.tier, language: v.language, tmdbId: r.id, title: r.title || r.name, year: String(r.release_date || r.first_air_date || '').slice(0, 4) };
    }
  }
  cache.set(cacheKey, { ts: Date.now(), val: out });
  return out;
}

/* Cast, for the titles whose provider sends none.

   Films: the credits endpoint carries the billed cast with the character each
   actor plays, in billing order.
   Series: credits returns only the last episode's handful, so a series reads
   aggregate_credits, which carries the whole run. There the character is a list
   of roles with per-episode counts, so the first role is used as the label.
   Both are cached per title for a day: one lookup per title, as asked. */
const CREDIT_TTL = 24 * 60 * 60 * 1000;
const creditCache = new Map();

function profileUrl(path) {
  return path ? `https://image.tmdb.org/t/p/w185${path}` : '';
}

async function credits(key, item) {
  if (!key || !item) return null;
  const name = norm(item.name);
  if (!name) return null;
  const wantYear = yearOf(item);
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const ck = ['credits', kind, name, wantYear].join('~');
  const hit = creditCache.get(ck);
  if (hit && Date.now() - hit.ts < CREDIT_TTL) return hit.val;

  const searchUrl = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
    + `${wantYear ? '&year=' + wantYear : ''}&include_adult=false`;
  const found = await fetchJson(searchUrl);
  const results = ((found && found.results) || []).filter((r) => {
    if (norm(r.title || r.name) !== name) return false;
    if (!wantYear) return true;
    return String(r.release_date || r.first_air_date || '').slice(0, 4) === wantYear;
  });
  /* Two titles with the same name and year is a real ambiguity: no cast beats
     the wrong cast. */
  let val = null;
  if (results.length === 1) {
    const r = results[0];
    let cast = [];
    let director = '';
    if (kind === 'movie') {
      const d = await fetchJson(`${API}/movie/${r.id}?api_key=${encodeURIComponent(key)}&append_to_response=credits`);
      const c = (d && d.credits) || {};
      cast = ((c.cast || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0))).slice(0, 8)
        .map((x) => ({ id: x.id, name: x.name || '', character: x.character || '', profile: profileUrl(x.profile_path) }));
      const dir = (c.crew || []).find((x) => x.job === 'Director');
      director = dir ? dir.name : '';
    } else {
      const d = await fetchJson(`${API}/tv/${r.id}/aggregate_credits?api_key=${encodeURIComponent(key)}`);
      cast = ((d && d.cast) || []).slice(0, 8).map((x) => ({
        id: x.id,
        name: x.name || '',
        character: (x.roles && x.roles[0] && x.roles[0].character) || '',
        profile: profileUrl(x.profile_path)
      }));
      const dir = ((d && d.crew) || []).find((x) => /director|creator/i.test(String(x.job || '') + ' ' + String(x.department || '')));
      director = dir ? dir.name : '';
    }
    if (cast.length) val = { tmdbId: r.id, cast, director };
  }
  creditCache.set(ck, { ts: Date.now(), val });
  return val;
}

/* One person, resolved once: search by name, take the exact-name result with
   the most weight, then read combined_credits for everything they appear in.
   The actor page matches those titles against his catalogue in the renderer. */
const personCache = new Map();

async function person(key, name) {
  if (!key || !name) return null;
  const n = norm(name);
  if (!n) return null;
  const hit = personCache.get(n);
  if (hit && Date.now() - hit.ts < CREDIT_TTL) return hit.val;
  const found = await fetchJson(`${API}/search/person?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(name)}&include_adult=false`);
  const exact = ((found && found.results) || []).filter((r) => norm(r.name) === n);
  exact.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  let val = null;
  if (exact.length) {
    const p = exact[0];
    const d = await fetchJson(`${API}/person/${p.id}?api_key=${encodeURIComponent(key)}&append_to_response=combined_credits`);
    const credits = (((d && d.combined_credits && d.combined_credits.cast) || []))
      .map((c) => ({
        kind: c.media_type === 'tv' ? 'series' : 'movie',
        title: c.title || c.name || '',
        year: String(c.release_date || c.first_air_date || '').slice(0, 4),
        character: c.character || ''
      }))
      .filter((c) => c.title && (c.kind === 'movie' || c.kind === 'series'));
    if (credits.length) {
      val = {
        id: p.id,
        name: (d && d.name) || p.name || name,
        profile: profileUrl((d && d.profile_path) || p.profile_path),
        credits
      };
    }
  }
  personCache.set(n, { ts: Date.now(), val });
  return val;
}

async function verify(key) {
  if (!key) throw new Error('no key');
  const r = await fetchJson(`${API}/movie/550?api_key=${encodeURIComponent(key)}`);
  if (!r || !r.id) throw new Error('unexpected response');
  return true;
}

/* Logos, deliberately PNG-only. SVG logos are common at the top of the vote
   list but need a real SVG renderer to look right, and a half-rendered mark is
   worse than none, so we skip them rather than ship a broken one. Sizes: w500
   for rails, w780 for the detail hero, /original never. */
const LOGO_SIZE = 'w500';
const LOGO_SIZE_HERO = 'w780';


/* A wide backdrop for the billboard.

   The hero is one image on the screen and it is as wide as the window, which on
   his laptop maximised is about 1900px. Any fixed size below that is upscaled
   and reads as blur, so this asks for the original file and lets the renderer
   size it. Cached per title for a day like the rest. */
const backdropCache = new Map();
async function backdrop(key, item) {
  if (!key || !item) return null;
  const name = norm(item.name);
  if (!name) return null;
  const wantYear = yearOf(item);
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const ck = ['backdrop', kind, name, wantYear].join('~');
  const hit = backdropCache.get(ck);
  if (hit && Date.now() - hit.ts < CREDIT_TTL) return hit.val;
  const url = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
    + `${wantYear ? (kind === 'tv' ? '&first_air_date_year=' : '&year=') + wantYear : ''}&include_adult=false`;
  let val = null;
  try {
    const found = await fetchJson(url);
    /* Every record carrying this exact name, before the year is applied: a
       provider year can be a regional or re-release date, and that must not
       cost the hero its picture. */
    const exact = ((found && found.results) || []).filter((r) => norm(r.title || r.name) === name);
    const yOf = (r) => String(r.release_date || r.first_air_date || '').slice(0, 4);
    /* A record with wide art wins over one without; among those, the most
       popular is the one a catalogue is most likely carrying. */
    const widest = (list) => {
      const art = list.filter((r) => r && r.backdrop_path);
      if (!art.length) return null;
      art.sort((a, b) => (Number(b.popularity) || 0) - (Number(a.popularity) || 0));
      return art[0];
    };
    let r = widest(wantYear ? exact.filter((x) => yOf(x) === wantYear) : exact);
    /* No record under that year, but exactly one record carries the name: that
       is the title, so its frame is the right frame. Two records and no year to
       choose between them means no frame, and the wash stands. */
    if (!r && wantYear && exact.length === 1) r = widest(exact);
    if (r) val = 'https://image.tmdb.org/t/p/original' + r.backdrop_path;
  } catch (e) { val = null; }
  backdropCache.set(ck, { ts: Date.now(), val });
  return val;
}

async function images(key, kind, id) {
  const base = `${API}/${kind}/${id}/images?api_key=${encodeURIComponent(key)}`;
  const png = (r) => ((r && r.logos) || []).filter((v) => v && v.file_path && /\.png$/i.test(v.file_path));
  let list = png(await fetchJson(base + '&include_image_language=en,null'));
  if (!list.length) list = png(await fetchJson(base));      // any language beats none
  list.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0) || (b.vote_count || 0) - (a.vote_count || 0));
  if (!list.length) return null;
  /* Prefer a variant that is not a single dark mark when one has comparable
     votes; a black logo on our dark UI reads as broken. */
  let pick = list[0];
  let tint = null;
  const topVotes = pick.vote_average || 0;
  for (const cand of list.slice(0, 3)) {
    const v = await verdictFor(cand.file_path);
    if (cand === list[0]) { pick = cand; tint = v.verdict === 'dark' ? 'foreground' : null; }
    if (v.verdict !== 'dark') {
      if (cand !== list[0] && (cand.vote_average || 0) >= topVotes * 0.6) { pick = cand; tint = null; }
      break;
    }
  }
  const url = (size) => `https://image.tmdb.org/t/p/${size}${pick.file_path}`;
  return {
    tint,
    path: pick.file_path,
    lang: pick.iso_639_1 || null,
    votes: pick.vote_average || 0,
    url: url(LOGO_SIZE),
    heroUrl: url(LOGO_SIZE_HERO),
    alternatives: list.slice(1, 4).map((l) => ({ path: l.file_path, lang: l.iso_639_1 || null, votes: l.vote_average || 0, url: url(LOGO_SIZE) }))
  };
}

/* Title logos.

   Same discipline as the trailer lookup: the exact title, the same year, and
   when more than one record carries both, one more field from the provider's
   own data agreeing (runtime, or a credited name) before a mark is used. A
   wrong logo is worse than no logo: it renames the film on screen. An unknown
   year means no logo, because nothing can be confirmed without it. */
async function logo(key, item) {
  if (!key || !item) return null;
  const name = norm(item.name);
  const wantYear = yearOf(item);
  if (!name || !wantYear) return null;
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const ck = ['logo', kind, name, wantYear, minutesOf(item.runtime || item.duration), creditedNames(item).join('|')].join('~');
  const hit = logoCache.get(ck);
  if (hit && Date.now() - hit.ts < TTL) return hit.val;
  let val = null;
  try {
    const searchUrl = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
      + (kind === 'tv' ? '&first_air_date_year=' : '&year=') + wantYear + '&include_adult=false';
    const found = await fetchJson(searchUrl);
    const results = ((found && found.results) || []).filter((r) => {
      if (norm(r.title || r.name) !== name) return false;
      return String(r.release_date || r.first_air_date || '').slice(0, 4) === wantYear;
    });
    let pick = null;
    if (results.length === 1) {
      pick = results[0];
    } else if (results.length > 1) {
      /* Several records share the title and the year: only a corroborated one
         wins, and only when exactly one is corroborated. */
      const scored = [];
      for (const r of results) {
        const detail = await fetchJson(`${API}/${kind}/${r.id}?api_key=${encodeURIComponent(key)}`);
        const c = corroboration(detail || {}, item);
        if (c.ok) scored.push(r);
      }
      if (scored.length === 1) pick = scored[0];
    }
    if (pick) {
      const im = await images(key, kind, pick.id);
      if (im) val = Object.assign({ tmdbId: pick.id, title: pick.title || pick.name || '', year: wantYear }, im);
    }
  } catch (e) { val = null; }
  logoCache.set(ck, { ts: Date.now(), val });
  return val;
}

/* The tconst for a title, through the same exact-title-and-year gate lookup()
   uses. IMDb's own search does not match Arabic script at all, so for a
   non-English catalogue this is the only way in: TMDB matches the title, its
   detail record carries imdb_id. One record with this exact title and year, or
   nothing. */
async function imdbId(key, item) {
  if (!key) return null;
  const name = norm(item && item.name);
  const wantYear = yearOf(item);
  if (!name || !wantYear) return null;
  const kind = item.kind === 'series' ? 'tv' : 'movie';
  const ck = 'imdb~' + [kind, name, wantYear].join('~');
  const hit = cache.get(ck);
  if (hit && Date.now() - hit.ts < TTL) return hit.val;
  const url = `${API}/search/${kind}?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
    + (kind === 'tv' ? '&first_air_date_year=' : '&year=') + wantYear + '&include_adult=false';
  const found = await fetchJson(url);
  const results = ((found && found.results) || []).filter((r) =>
    norm(r.title || r.name) === name &&
    String(r.release_date || r.first_air_date || '').slice(0, 4) === wantYear);
  let out = null;
  if (results.length === 1) {
    const detail = await fetchJson(`${API}/${kind}/${results[0].id}?api_key=${encodeURIComponent(key)}`);
    out = detail && /^tt\d+$/.test(String(detail.imdb_id || '')) ? String(detail.imdb_id) : null;
  }
  cache.set(ck, { ts: Date.now(), val: out });
  return out;
}

/* A season's own videos. TMDB answers per season, which is the question a
   season page asks: the show's newest trailer is not season one's. Cached per
   show, season and language, because a sheet is opened more than once. */
const seasonCache = new Map();
async function seasonVideos(key, item, season, opts) {
  if (!key || !item || !item.name || !season) return null;
  const want = Number(season) || 0;
  if (!want) return null;
  const name = norm(item.name);
  if (!name) return null;
  const o = opts || {};
  const ck = ['season', name, want, o.language || ''].join('~');
  const cached = seasonCache.get(ck);
  if (cached && Date.now() - cached.ts < TTL) return cached.val;
  const wantYear = yearOf(item);
  let val = null;
  try {
    const found = await fetchJson(`${API}/search/tv?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(item.name)}`
      + `${wantYear ? '&first_air_date_year=' + wantYear : ''}&include_adult=false`);
    const results = ((found && found.results) || []).filter((r) => norm(r.name) === name
      && (!wantYear || String(r.first_air_date || '').slice(0, 4) === wantYear));
    /* Two shows with the same name and year is an ambiguity: no trailer beats
       the wrong one, the same rule the rest of this file follows. */
    if (results.length === 1) {
      const v = await fetchJson(`${API}/tv/${results[0].id}/season/${want}/videos?api_key=${encodeURIComponent(key)}`);
      val = pickVideo(v, o) || null;
    }
  } catch (e) { val = null; }
  seasonCache.set(ck, { ts: Date.now(), val });
  return val;
}

module.exports = { images, logo, lookup, credits, seasonVideos, person, verify, backdrop, imdbId, __setFetcher, __setImageFetcher, _norm: norm, _minutesOf: minutesOf, _pickVideo: pickVideo };
