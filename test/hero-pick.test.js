/* The billboard's chart pick.

   The hero is sourced from TMDB's top-rated charts and looked up in his own
   catalogue, so two things have to hold: the right chart title wins, and the
   fuzzy matching he asked for does not turn into a wrong film. Every case below
   is a title pair, not a screenshot: a wrong match is worse than no match, and
   the only way to show that is to name the pairs that must be refused.

   The first two blocks are the gate's own fixture shape: two titles that really
   are on the top-rated chart, with twenty noise films around them, and then the
   noise alone. */

const assert = require('assert');
const HeroPick = require('../renderer/js/hero-pick');

const row = (name, year, extra) => Object.assign({
  name, kind: 'movie', id: String(name + ':' + year).replace(/\W+/g, '-').toLowerCase(),
  released: year + '-01-01', rating: '7.5'
}, extra || {});

const chartEntry = (title, year, rank, extra) => Object.assign({
  title, year, kind: 'movie', rank, order: rank, vote_average: 8.5, vote_count: 20000
}, extra || {});

const noise = Array.from({ length: 20 }, (_, i) => row('Library Film ' + String(i + 1).padStart(3, '0'), 2020));

/* ---- the gate's charts case: The Godfather outranks The Dark Knight ---- */
const gateCatalogue = [row('The Godfather', 1972, { rating: '9.0' }), row('The Dark Knight', 2008, { rating: '9.0' })].concat(noise);
const gateCharts = {
  ok: true, source: 'tmdb', fetchedAt: 1, entries: [
    chartEntry('The Shawshank Redemption', 1994, 1, { vote_average: 8.7, vote_count: 27000 }),
    chartEntry('The Godfather', 1972, 2, { vote_average: 8.7, vote_count: 20000 }),
    chartEntry('The Dark Knight', 2008, 3, { vote_average: 8.5, vote_count: 32000 }),
    chartEntry('Pulp Fiction', 1994, 4)
  ]
};
const gate = HeroPick.choose(gateCharts, gateCatalogue, []);
assert.strictEqual(gate.ok, true, 'the gate fixture must match');
assert.strictEqual(gate.item.name, 'The Godfather', 'the higher ranked of the two chart titles wins');
assert.strictEqual(gate.pass, 1, 'the first pass, not the widening, found it');
assert.strictEqual(gate.source, 'chart');
assert.strictEqual(gate.chart.rank, 2);
assert.ok(gate.score >= 0.92, 'an exact title scores near 1, got ' + gate.score);
assert.strictEqual(gate.yearDelta, 0);
assert.ok(/article/.test(gate.normalization.chart), 'the leading article was dropped on the chart side: ' + gate.normalization.chart);
console.log('gate charts case  -> ' + HeroPick.describe(gate));

/* The same catalogue with the order reversed still answers with the chart's own
   order, not the catalogue's. */
const flipped = HeroPick.choose(gateCharts, gateCatalogue.slice().reverse(), []);
assert.strictEqual(flipped.item.name, 'The Godfather', 'catalogue order does not decide the hero');

/* ---- the gate's noise case: nothing on the charts is in the library ---- */
const noiseOnly = HeroPick.choose(gateCharts, noise, []);
assert.strictEqual(noiseOnly.ok, false, 'noise alone must not match');
assert.strictEqual(noiseOnly.source, 'featured');
assert.strictEqual(noiseOnly.reason, 'no-match');
const refusalCount = Object.keys(noiseOnly.why || {}).reduce((n, k) => n + noiseOnly.why[k], 0);
assert.strictEqual(refusalCount, gateCharts.entries.length, 'every chart entry is refused and counted, got ' + JSON.stringify(noiseOnly.why));
console.log('gate noise case   -> ' + HeroPick.describe(noiseOnly));

/* ---- what he asked the fuzzy matcher to do ---- */
function pickOne(chartTitle, chartYear, catalogue) {
  return HeroPick.choose({ ok: true, entries: [chartEntry(chartTitle, chartYear, 1)] }, catalogue, []);
}
function judgePair(chartTitle, chartYear, catName, catYear) {
  return HeroPick.judge({ toks: HeroPick.tokensOf(chartTitle, chartYear), year: chartYear },
    { toks: HeroPick.tokensOf(catName, catYear), year: catYear });
}

/* Punctuation and a missing hyphen: "Spider Man" is Spider-Man. */
let j = judgePair('Spider Man', 2002, 'Spider-Man', 2002);
assert.strictEqual(j.ok, true, 'Spider Man matches Spider-Man');
assert.strictEqual(j.t, 1, 'punctuation is normalized away, got ' + j.t);

/* A shorter form of a longer official title. */
j = judgePair('The Hunchback', 1996, 'The Hunchback of Notre Dame', 1996);
assert.strictEqual(j.ok, true, 'The Hunchback matches The Hunchback of Notre Dame');
assert.ok(j.t >= 0.78 && j.t < 0.92, 'the containment score sits below a spelling agreement, got ' + j.t);

/* A misspelling does not stop it. */
j = judgePair('Amber Rom', 2021, 'Amber Room', 2021);
assert.strictEqual(j.ok, true, 'a one-edit title still matches, got ' + j.t);

/* A year off by one, either side, still matches. */
j = judgePair('Amber Room', 2022, 'Amber Room', 2021);
assert.strictEqual(j.ok, true, 'a year off by one is still the same film');
assert.strictEqual(j.dy, 1);

/* A missing year is not a disqualification. */
j = judgePair('The Hunchback', null, 'The Hunchback of Notre Dame', 1996);
assert.strictEqual(j.ok, true, 'no year on the chart entry is not a reason to refuse');
assert.strictEqual(j.dy, null);

/* ---- and what it must refuse ---- */
/* A sequel is not its predecessor, in either direction. */
j = judgePair('The Godfather', 1972, 'The Godfather Part II', 1974);
assert.strictEqual(j.ok, false, 'The Godfather must not become Part II');
assert.strictEqual(j.why, 'sequel');
j = judgePair('The Godfather Part II', 1974, 'The Godfather', 1972);
assert.strictEqual(j.ok, false, 'Part II must not become The Godfather');

/* A remake far off in years is refused. */
j = judgePair('The Thing', 1982, 'The Thing', 2011);
assert.strictEqual(j.ok, false, 'a 2011 remake is not the 1982 film');
assert.strictEqual(j.why, 'year');

/* A number inside a name is part of the name. */
const bladerunner = [row('Blade Runner', 1982), row('Blade Runner 2049', 2017)];
let r = pickOne('Blade Runner 2049', 2017, bladerunner);
assert.strictEqual(r.ok, true, 'Blade Runner 2049 finds its own row');
assert.strictEqual(r.item.name, 'Blade Runner 2049', 'and not the 1982 film, got ' + r.item.name);
r = pickOne('Blade Runner', 1982, bladerunner);
assert.strictEqual(r.item.name, 'Blade Runner', 'the 1982 film finds itself');

/* Sharing one word is not a match. */
j = judgePair('The Dark Knight', 2008, 'Library Film 003', 2020);
assert.strictEqual(j.ok, false, 'a shared word is not a shared title');

/* Two rows the year cannot separate are refused rather than guessed. */
const twins = [row('The Thing', 1982), row('The Thing', 2011)];
r = pickOne('The Thing', null, twins);
assert.strictEqual(r.ok, false, 'two films with one name and no year to settle it is a refusal');
assert.ok(r.why && r.why.tie === 1, 'the refusal is recorded as a tie');
/* With the year, the same pair is decidable. */
r = pickOne('The Thing', 1982, twins);
assert.strictEqual(r.ok, true);
assert.strictEqual(r.item.name, 'The Thing');

/* ---- widening: the long tail of the charts is tried before giving up ---- */
const tail = HeroPick.choose({
  ok: true, entries: [
    chartEntry('The Shawshank Redemption', 1994, 1),
    chartEntry('The Godfather', 1972, 2, { vote_count: 120 })
  ]
}, [row('The Godfather', 1972)], []);
assert.strictEqual(tail.ok, true, 'an entry under the first vote floor is still tried');
assert.strictEqual(tail.pass, 2, 'and it is the widening pass that found it');

/* Nothing at all: TMDB said no, and the reason says which kind of no. */
assert.strictEqual(HeroPick.choose({ ok: false, reason: 'no-key', entries: [] }, noise, []).reason, 'no-key');
assert.strictEqual(HeroPick.choose(null, noise, []).reason, 'no-charts');

/* ---- the line the app logs ---- */
const line = HeroPick.describe(gate);
assert.ok(/^hero source=chart pass=1 /.test(line), 'the log line names the path and the pass: ' + line);
assert.ok(line.indexOf('catalogue="The Godfather"') > 0, 'it names the catalogue row it chose: ' + line);
assert.ok(line.indexOf('norm=chart[') > 0, 'it names the normalization applied: ' + line);
assert.ok(/^hero source=featured reason=no-match/.test(HeroPick.describe(noiseOnly)), 'the fallback says why it fell back');

console.log('hero-pick: all cases pass');
