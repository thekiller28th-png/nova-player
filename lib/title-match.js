'use strict';
/* Title matching, on its own: how a name from a provider becomes the keys IMDb
   is indexed by, and how two names are compared. Pure functions, no files, no
   network - everything that needed a store or a page stayed in lib/ratings.js. */

/* What a rating has to clear to be shown at all, and how close two candidates
   may be before neither is trusted. */
const THRESHOLD = 0.72;
const MARGIN = 0.06;
const VOTES_DOMINANCE = 0.2;

const ARTICLES = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'el', 'il', 'lo', 'los', 'las', 'der', 'die', 'das', 'un', 'une', 'unos', 'unas']);
const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12' };
const SUFFIX = [
  /\(\s*\d{4}\s*\)/g, /\b(?:18|19|20)\d{2}\b/g,
  /\b(?:turkish|turkce|türkçe|dublaj|dublajli|dublajlı|altyazili|altyazılı|dubbed|dub|subbed|subtitled|hindi|tamil|telugu|english|french|spanish|german|italian|arabic)\b/g,
  /\b(?:tr|de|fr|es|it|en|us|uk|in|br|mx|ar|eg|sa|ae)\b/g,
  /\[[^\]]*\]/g, /\{[^}]*\}/g
];

function deaccent(s) {
  return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    /* Turkish dotless i and friends survive NFKD; fold them by hand. */
    .replace(/ı/g, 'i').replace(/İ/g, 'i').replace(/ş/g, 's').replace(/Ş/g, 's')
    .replace(/ğ/g, 'g').replace(/Ğ/g, 'g').replace(/ç/g, 'c').replace(/Ç/g, 'c')
    .replace(/ö/g, 'o').replace(/Ö/g, 'o').replace(/ü/g, 'u').replace(/Ü/g, 'u')
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss');
}

function normalizeTitle(s) {
  let t = deaccent(String(s == null ? '' : s)).toLowerCase();
  /* Letters in any script are kept: an Arabic-only catalogue name must key on
     its own Arabic title, not collapse to nothing. */
  t = t.replace(/&/g, ' and ').replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return t.replace(/\s+/g, ' ');
}

function stripSuffixes(t) {
  let out = ' ' + t + ' ';
  for (const re of SUFFIX) out = out.replace(re, ' ');
  return out.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function stripArticle(t) {
  const w = t.split(' ');
  if (w.length > 1 && ARTICLES.has(w[0])) w.shift();
  return w.join(' ');
}

function romansToDigits(t) {
  return t.split(' ').map((w) => (ROMAN[w] ? ROMAN[w] : w)).join(' ');
}

/* Every key a catalogue name could be filed under. */
function titleVariants(name) {
  const base = normalizeTitle(name);
  if (!base) return [];
  const out = new Set([base]);
  const stripped = stripSuffixes(base);
  if (stripped) out.add(stripped);
  for (const v of Array.from(out)) {
    out.add(stripArticle(v));
    out.add(romansToDigits(v));
    out.add(stripArticle(romansToDigits(v)));
  }
  out.delete('');
  return Array.from(out);
}

/* ---------------- similarity ---------------- */
function bigrams(s) {
  const t = s.replace(/ /g, '');
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a), B = bigrams(b);
  const map = new Map();
  for (const g of A) map.set(g, (map.get(g) || 0) + 1);
  let hit = 0;
  for (const g of B) {
    const n = map.get(g) || 0;
    if (n > 0) { hit++; map.set(g, n - 1); }
  }
  return (2 * hit) / (A.length + B.length);
}

function tokens(s) { return s ? s.split(' ').filter(Boolean) : []; }

/* How close is a catalogue name to one of a title's own names. */
function titleSimilarity(q, candidate) {
  const a = normalizeTitle(q);
  const b = normalizeTitle(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = tokens(a), tb = tokens(b);
  /* The catalogue name is a shorter form of a longer official one: "Dune"
     inside "Dune Part Two" is a real signal, so it scores high but never 1. */
  if (ta.length >= 1 && ta.length <= tb.length && ta.every((w) => tb.indexOf(w) !== -1)) {
    return 0.9 + 0.09 * (ta.length / tb.length);
  }
  return dice(a, b);
}

function yearSimilarity(want, have) {
  if (!Number.isFinite(want) || !Number.isFinite(have)) return 0;
  const d = Math.abs(want - have);
  if (d === 0) return 1;
  if (d === 1) return 0.8;
  if (d === 2) return 0.55;
  if (d === 3) return 0.3;
  return 0;
}

function votesWeight(votes) {
  const v = Number(votes) || 0;
  if (v <= 0) return 0;
  return Math.min(1, Math.log10(1 + v) / 7);
}

/* One number decides. Title carries most of it; the year is a strong signal
   but not a wall, so a catalogue one year out still matches; votes break ties
   between a well-known title and an obscure namesake. */
function scoreCandidate(query, cand) {
  const q = query || {};
  const wantYear = Number(q.year);
  let title = 0;
  let matched = '';
  /* Score against every variant of the catalogue name too, so a name carrying
     "(2010)" or a dub tag is not punished for the noise we just stripped. */
  const qVariants = titleVariants(q.name);
  for (const t of cand.titles || []) {
    for (const qv of qVariants) {
      const s = titleSimilarity(qv, t);
      if (s > title) { title = s; matched = t; }
    }
  }
  const hasYear = Number.isFinite(wantYear) && wantYear > 1870;
  const year = hasYear ? yearSimilarity(wantYear, cand.year) : 0;
  const votes = votesWeight(cand.votes);
  const score = hasYear
    ? 0.60 * title + 0.28 * year + 0.12 * votes
    : 0.72 * title + 0.28 * votes;
  return { score: Math.round(score * 1000) / 1000, title, year, votes, matched };
}

/* ---------------- path 1: the title page we already load ---------------- */

module.exports = {
  ARTICLES, ROMAN, SUFFIX, THRESHOLD, MARGIN, VOTES_DOMINANCE,
  deaccent, normalizeTitle, stripSuffixes, stripArticle, romansToDigits,
  titleVariants, bigrams, dice, tokens, titleSimilarity, yearSimilarity,
  votesWeight, scoreCandidate
};
