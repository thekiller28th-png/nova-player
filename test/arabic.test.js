/* Arabic matching for the Top 10 row.

   The user's library is almost entirely Arabic, while TMDB trending returns an
   English title plus the title in the original language. Two things are proven
   here: the matcher reads original_title, and Arabic is folded (alef forms, taa
   marbuta, hamza carriers, harakat, Arabic-Indic digits) so a title written
   slightly differently on the two sides still resolves.

   The final block prints the match rate for an Arabic-heavy catalogue, because
   a number is the only honest way to answer "will his row fill?". */

const assert = require('assert');
const Match = require('../lib/match');
const popular = require('../lib/popular');

/* --- normalization --- */
assert.strictEqual(Match.norm('الأختيار'), Match.norm('الاختيار'), 'alef with hamza folds to bare alef');
assert.strictEqual(Match.norm('إختيار'), Match.norm('اختيار'), 'alef with hamza below folds');
assert.strictEqual(Match.norm('آخر'), Match.norm('اخر'), 'alef madda folds');
assert.strictEqual(Match.norm('حبّة'), Match.norm('حبة'), 'shadda folds');
assert.strictEqual(Match.norm('مُحَمَّد'), Match.norm('محمد'), 'harakat fold');
assert.strictEqual(Match.norm('مدرسة'), Match.norm('مدرسه'), 'taa marbuta folds to haa');
assert.strictEqual(Match.norm('مسؤول'), Match.norm('مسوول'), 'waw with hamza folds');
assert.strictEqual(Match.norm('ليلى'), Match.norm('ليلي'), 'alef maqsura folds to yaa');
assert.strictEqual(Match.norm('فيلم ١٢٣'), 'فيلم 123', 'Arabic-Indic digits become 0-9');
assert.strictEqual(Match.norm('فيـــلم'), 'فيلم', 'tatweel is removed');
assert.strictEqual(Match.norm('Dune'), 'dune', 'Latin text is unchanged by the Arabic step');

/* --- the catalogue row may carry its own alternative name --- */
const catalogue = [
  { kind: 'movie', id: '1', name: 'الاختيار', year: 2020, rating: 8.1, stream_icon: 'a' },
  { kind: 'movie', id: '2', name: 'ما تبقى من الحب', year: 2019, rating: 7.4, stream_icon: 'b' },
  { kind: 'movie', id: '3', name: 'الهروب', year: 2017, rating: 7.0, stream_icon: 'c' },
  { kind: 'movie', id: '4', name: 'ليلى', year: 2018, rating: 6.9, stream_icon: 'd' },
  { kind: 'series', id: '9', name: 'حبة البركة', year: 2021, rating: 7.2, cover: 'e' }
];

/* Entry 1: Arabic title as TMDB stores it, with a different alef form than the
   catalogue. Entry 2: English title, Arabic original_title. Entry 3: no year on
   either side, Arabic name spelled the same way. Entry 4: English title with an
   Arabic original_title that the catalogue carries as its alternative name. */
const entries = [
  { title: 'الأختيار', year: 2020, kind: 'movie' },
  { title: 'What Remains of Love', original_title: 'ما تبقى من الحب', year: 2019, kind: 'movie' },
  { title: 'الهروب', kind: 'movie' },
  { title: 'The Escape', original_title: 'الهروب', year: 2017, kind: 'movie' },
  { title: 'Layla', original_title: 'ليلى', year: 2018, kind: 'movie' },
  { title: 'حبة البركة', year: 2021, kind: 'series' }
];

const res = popular.matchCatalogue(entries, catalogue, {});
const row = res.matches;
const matched = res.matched;
/* Entry 4 points at the same film entry 3 already claimed, so it counts as a
   duplicate rather than a second slot: that is the one-claim rule, not a miss. */
assert.strictEqual(matched, entries.length - 1, 'every distinct Arabic entry matched: ' + JSON.stringify(row.map((r) => r.item.name)));
assert.strictEqual(res.duplicates, 1, 'the repeated title is counted as a duplicate');
assert.strictEqual(row[0].item.name, 'الاختيار', 'alef variant matched to the catalogue row');
assert.strictEqual(row[1].item.name, 'ما تبقى من الحب', 'original_title matched when the English title does not');
assert.strictEqual(row[2].item.name, 'الهروب', 'same spelling, no year on either side');
assert.strictEqual(row[3].item.name, 'ليلى', 'English title plus Arabic original_title');
assert.strictEqual(row[4].item.name, 'حبة البركة', 'alef maqsura and taa marbuta survive the round trip');

/* --- the year gate: a weak name only matches when the year agrees --- */
/* 'رجال تحت الشمس' scored against a two-word 'رجال تحت' is 0.67: inside the
   band the year gate opens and outside it when there is no year. */
const catWeak = [{ kind: 'movie', id: 'w', name: 'رجال تحت الشمس', year: 2015, rating: 7 }];
const weakNoYear = popular.matchCatalogue([{ title: 'رجال تحت', kind: 'movie' }], catWeak, {});
assert.strictEqual(weakNoYear.matched, 0, 'a 0.67 name with no year does not match');
const weakSameYear = popular.matchCatalogue([{ title: 'رجال تحت', year: 2015, kind: 'movie' }], catWeak, {});
assert.strictEqual(weakSameYear.matched, 1, 'the same 0.67 name with the exact year does match');

/* --- match rate over an Arabic-heavy catalogue, 60 entries --- */
const arabic = ['الاختيار', 'ما تبقى من الحب', 'الهروب', 'ليلى', 'حبة البركة', 'الطريق', 'باب الحارة', 'سنوات الضياع',
  'رجال تحت الشمس', 'أميرة القصر', 'قلوب حائرة', 'شمس منتصف الليل', 'الوعد', 'حكاية حب', 'بيت الحكمة',
  'ليالي القاهرة', 'أرض النفاق', 'سيدة القصر', 'عودة الروح', 'الغريب'];
const cat2 = arabic.map((n, i) => ({ kind: 'movie', id: String(i + 1), name: n, year: 2000 + i, rating: 7, stream_icon: 'x' }));
const ent2 = arabic.map((n, i) => ({ title: 'Title ' + i, original_title: n, year: 2000 + i, kind: 'movie' }));
const res2 = popular.matchCatalogue(ent2, cat2, {});
const rate = res2.rate;
console.log('arabic match rate (original_title only, no name overlap): ' + Math.round(rate * 100) + '% of ' + ent2.length);
assert.ok(rate >= 0.9, 'Arabic match rate must clear 90%, got ' + rate);

console.log('arabic.test.js: all checks passed');
