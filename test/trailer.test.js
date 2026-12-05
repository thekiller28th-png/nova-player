/* The trailer picker: which video TMDB hands back for a title.

   The rule this encodes, in order: an official trailer, then any trailer, then
   an official teaser, then any teaser. Inside the tier that answers, the
   viewer's own language comes first and English second. A series whose only
   video is a trailer TMDB does not flag official must still get that trailer:
   requiring official=true would leave most series with nothing. */
const assert = require('assert');
const tmdb = require('../lib/tmdb');
const pick = tmdb._pickVideo;

const v = (o) => Object.assign({ site: 'YouTube', key: 'k' + Math.random().toString(36).slice(2, 8), type: 'Trailer', official: false, iso_639_1: 'en', name: '' }, o);
const videos = (...list) => ({ results: list });

let pass = 0;
function ok(name, cond) { assert.ok(cond, name); pass++; console.log('  ok  ' + name); }

/* 1. a series with only a non-official trailer still gets it */
const seriesOnly = pick(videos(v({ key: 'SERIES1', official: false })), { language: 'ar' });
ok('non-official trailer is used when it is all there is', seriesOnly && seriesOnly.key === 'SERIES1');
ok('tier says plain trailer', seriesOnly.tier === 'trailer');

/* 2. an official trailer beats a plain one */
const officialFirst = pick(videos(v({ key: 'PLAIN' }), v({ key: 'OFFICIAL', official: true })), { language: 'ar' });
ok('official trailer wins over plain trailer', officialFirst.key === 'OFFICIAL');
ok('tier says official trailer', officialFirst.tier === 'trailer-official');

/* 3. a trailer beats a teaser, official or not */
const trailerOverTeaser = pick(videos(v({ key: 'TEASER', type: 'Teaser', official: true }), v({ key: 'TRAILER' })), { language: 'ar' });
ok('any trailer beats an official teaser', trailerOverTeaser.key === 'TRAILER');

/* 4. teaser is used when there is no trailer at all */
const teaserOnly = pick(videos(v({ key: 'T', type: 'Teaser' })), { language: 'ar' });
ok('teaser is the fallback when no trailer exists', teaserOnly && teaserOnly.key === 'T');
ok('tier says teaser', teaserOnly.tier === 'teaser');

/* 5. his language first inside the tier, English second */
const langFirst = pick(videos(v({ key: 'EN', iso_639_1: 'en' }), v({ key: 'AR', iso_639_1: 'ar' })), { language: 'ar' });
ok('his own language wins inside a tier', langFirst.key === 'AR');
const englishSecond = pick(videos(v({ key: 'FR', iso_639_1: 'fr' }), v({ key: 'EN', iso_639_1: 'en' })), { language: 'ar' });
ok('English is second when his language is absent', englishSecond.key === 'EN');

/* 6. nothing usable means nothing, and the caller falls through to the clip */
ok('no videos means null', pick(videos(), { language: 'ar' }) === null);
ok('non-YouTube and keyless entries are ignored', pick(videos(v({ site: 'Vimeo' }), v({ key: '' })), { language: 'ar' }) === null);

/* 7. deterministic: the same payload always gives the same key */
const payload = videos(v({ key: 'A' }), v({ key: 'B' }), v({ key: 'C' }));
const r1 = pick(payload, { language: 'ar' }), r2 = pick(payload, { language: 'ar' });
ok('same payload, same pick', r1.key === r2.key && r1.key === 'A');

console.log('\ntrailer picker: ' + pass + ' checks passed');
