'use strict';
/* Is this the name of a trailer?

   Every source that searches by name - IMDb's video strip, Beyazperde,
   Dailymotion, the picker's gallery - will hand back whatever it found for the
   title, and a press on Trailer that plays an interview with the cast is worse
   than a press that says there is no trailer. So a video whose own name says it
   is something else is refused, even when its type field claims otherwise.

   Deliberately narrow: only words that are never part of a trailer's own name.
   "The Interview" as a FILM title is not this file's business - a caller whose
   title is the film's own passes titleIsFilm and is never tested. */
const NOT_A_TRAILER = /\b(interviews?|featurettes?|behind[\s-]+the[\s-]+scenes|making[\s-]+of|clips?|cast[\s-]+talks?|talks?[\s-]+about|recaps?|reviews?|reactions?|commentary|bloopers?|gag[\s-]+reel|deleted[\s-]+scenes?|press[\s-]+junket|q\s*&\s*a|sneak[\s-]+peek)\b/i;

function isNotATrailer(title) {
  return NOT_A_TRAILER.test(String(title || ''));
}

module.exports = { isNotATrailer, NOT_A_TRAILER };
