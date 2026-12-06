'use strict';
/* The player's "Real trailer" offer: what it may open, and when it exists at
   all.

   The button used to fall back to an IMDb search for the item's name whenever
   the trailer list could not be read. On a provider row that is named after the
   day it was published, that is a search for "Dec 4, 2026": a button that
   answers with the wrong thing, on a row that has no trailer to offer. A name
   that is only a date, a clock time or a bare number is not a title, and the
   honest answer there is no button.

   Pure functions, unit tested in test/trailer-offer.test.js. */

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TrailerOffer = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const IMDB = 'https://www.imdb.com/';
  const TCONST = /^tt\d+$/;
  /* A film can be named after a year, and two of them are famous for it. A bare
     number of any other length is a row number or a resolution, not a title. */
  const YEARLIKE = /^(1[89]\d{2}|20\d{2})$/;
  /* An episode code is a slot in a series, not something to search a film
     database for. */
  const EPISODE = /^(s\d{1,2}\s*e\d{1,3}|e\d{1,3}|ep\.?\s*\d{1,3}|\d{1,2}x\d{1,3})$/i;

  /* Words that carry no title: the parts of a date or a clock reading. A name
     made only of these is a broadcast label, not something to search for. */
  const DATE_WORD = /^(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sept|september|sep|oct|october|nov|november|dec|december|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday|sun|sunday|am|pm|utc|gmt|st|nd|rd|th)$/i;

  /* The name as a search query, or '' when it is not a title at all. */
  function searchableTitle(name) {
    const s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (s.length < 2) return '';
    if (EPISODE.test(s)) return '';
    if (YEARLIKE.test(s)) return s;
    const words = s.replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/).filter(Boolean);
    const kept = words.filter((w) => !/^\d+$/.test(w) && !DATE_WORD.test(w));
    if (!kept.length) return '';
    /* At least one word has to be a real word, not a single letter or digit. */
    if (!kept.some((w) => w.replace(/[^\p{L}]/gu, '').length >= 2)) return '';
    return s;
  }

  /* Whether the offer has anything to open at all. Used where the button is
     drawn, so it is never a control that cannot answer. */
  function canOffer(item) {
    const it = item || {};
    if (TCONST.test(String(it.tconst || ''))) return true;
    return !!searchableTitle(it.name);
  }

  /* The address the offer opens. The trailer's own page when the list could be
     read, the title's gallery page when only its IMDb number is known, and a
     search only for a name that is a title. '' means no button. */
  function offerTarget(item, resolved) {
    const it = item || {};
    const r = resolved || null;
    if (r && r.ok && r.url) return String(r.url);
    const tconst = String((r && r.tconst) || it.tconst || '');
    if (TCONST.test(tconst)) return IMDB + 'title/' + tconst + '/videogallery/';
    const q = searchableTitle(it.name);
    if (q) return IMDB + 'find/?q=' + encodeURIComponent(q);
    return '';
  }

  return { searchableTitle: searchableTitle, canOffer: canOffer, offerTarget: offerTarget };
});
