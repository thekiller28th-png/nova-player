'use strict';
/* TMDB credits probe. Runs with the key that is baked into the shipped app, so
   it answers "does the real key return cast, characters, faces and an actor's
   credits" without any guessing. Prints counts, status codes and lengths only:
   the key itself is never printed, and no URL containing it is ever printed. */
const KEY = (process.env.TMDB_KEY || '').trim();
const BASE = 'https://api.themoviedb.org/3';
const TITLES = [
  { kind: 'movie', q: 'The Matrix' },
  { kind: 'movie', q: 'Inception' },
  { kind: 'tv', q: 'Breaking Bad' }
];

function say(s) { console.log(s); }

async function get(path) {
  const url = BASE + path + (path.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(KEY);
  try {
    const r = await fetch(url);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    return { status: r.status, data, bytes: text.length };
  } catch (e) {
    return { status: 0, data: null, bytes: 0, error: e.message };
  }
}

function castStats(cast) {
  const list = Array.isArray(cast) ? cast : [];
  const withCharacter = list.filter((x) => x && typeof x.character === 'string' && x.character.trim()).length;
  const withProfile = list.filter((x) => x && typeof x.profile_path === 'string' && x.profile_path).length;
  const lens = list.filter((x) => x && x.profile_path).slice(0, 3).map((x) => x.profile_path.length);
  return { count: list.length, withCharacter, withProfile, lens };
}

(async () => {
  if (!KEY || /^PLACEHOLDER/i.test(KEY)) { say('TMDB key: missing or placeholder'); process.exit(1); }
  say('TMDB key: present, length ' + KEY.length);

  let actor = null;
  for (const t of TITLES) {
    const s = await get('/search/' + t.kind + '?query=' + encodeURIComponent(t.q));
    const hit = s.data && Array.isArray(s.data.results) ? s.data.results[0] : null;
    if (!hit) { say(t.q + ': search status ' + s.status + ', no result'); continue; }
    const c = await get('/' + t.kind + '/' + hit.id + '/credits');
    const st = castStats(c.data && c.data.cast);
    say(t.q + ' (' + t.kind + ' id ' + hit.id + '): search ' + s.status + ', credits ' + c.status +
        ', cast ' + st.count + ', with a character name ' + st.withCharacter +
        ', with a profile path ' + st.withProfile + ', first profile path lengths ' + (st.lens.join('/') || 'none'));
    if (t.kind === 'tv') {
      const agg = await get('/tv/' + hit.id + '/aggregate_credits');
      const aggCast = (agg.data && agg.data.cast) || [];
      const aggProfiles = aggCast.filter((x) => x && x.profile_path).length;
      const aggRoles = aggCast.filter((x) => x && Array.isArray(x.roles) && x.roles.length).length;
      say(t.q + ' aggregate_credits: status ' + agg.status + ', cast ' + aggCast.length +
          ', with a profile path ' + aggProfiles + ', with roles ' + aggRoles);
    }
    if (!actor && st.count) {
      const first = (c.data.cast || []).find((x) => x && x.profile_path) || (c.data.cast || [])[0];
      if (first) actor = { id: first.id, name: first.name, from: t.q };
    }
  }

  if (!actor) { say('no actor found to follow'); return; }
  const p = await get('/person/' + actor.id + '/combined_credits');
  const cast = (p.data && p.data.cast) || [];
  const movies = cast.filter((x) => x && x.media_type === 'movie').length;
  const tv = cast.filter((x) => x && x.media_type === 'tv').length;
  const titled = cast.filter((x) => x && (x.title || x.name)).length;
  say('person ' + actor.id + ' (from ' + actor.from + '): combined_credits status ' + p.status +
      ', credits ' + cast.length + ', films ' + movies + ', series ' + tv + ', with a title ' + titled);
  const pp = await get('/person/' + actor.id);
  const prof = pp.data && pp.data.profile_path;
  say('person detail: status ' + pp.status + ', profile path ' + (prof ? 'present, length ' + prof.length : 'absent'));
})().catch((e) => { say('probe error: ' + (e && e.message)); process.exit(1); });
