// Password rules shared by the write page and the read page, and the
// four-word generator behind the write page's "Suggest four words" button.
//
// A password is counted after the same cleanup the key derivation uses
// (cleanPassword in note-crypto.js: NFKC, lowercase, straight quotes, every
// whitespace character and dash removed), as the JavaScript string length of
// what is left, the way limits.js counts a note.

import { cleanPassword } from './note-crypto.js';

export const MIN_PASSWORD_CHARS = 8;
export const SUGGESTED_WORDS = 4;

export function passwordLength(text) {
  return cleanPassword(text).length;
}

export function checkPassword(text) {
  const length = passwordLength(text);
  return { length, ok: length >= MIN_PASSWORD_CHARS };
}

// The password in a page's password field, or null when the field is empty
// (no password). Text of only spaces or hyphens is not empty: it is a password
// that is too short. The value is read when it is needed and kept nowhere.
export function passwordFrom(field) {
  if (!field || field.value === '') return null;
  return field.value;
}

// The 16-bit values to draw from. A value at or above the largest multiple of
// the list length below 65,536 (62,200, which is 8 x 7,775, for the 7,775
// distinct words the generator draws from) is thrown away, so the rest, taken
// modulo the list length, give every word the same chance. Plain modulo would
// favor the first 65,536 - 62,200 = 3,336 words.
const RANGE = 0x10000;

export function rejectionLimit(count) {
  return RANGE - (RANGE % count);
}

// The most words one call picks: getRandomValues fills at most 65,536 bytes,
// which is 32,768 16-bit values.
export const MAX_PICKED_WORDS = 32768;

// Picks `count` words from `words`, each one independently and evenly, with
// the browser's cryptographic random numbers.
export function pickWords(words, count = SUGGESTED_WORDS) {
  if (!Number.isInteger(count) || count < 0 || count > MAX_PICKED_WORDS) {
    throw new RangeError('the word count needs to be a whole number from 0 to 32,768');
  }
  const size = words.length;
  if (!Number.isInteger(size) || size < 1 || size > RANGE) throw new RangeError('the word list needs 1 to 65,536 words');
  const limit = rejectionLimit(size);
  const picked = [];
  while (picked.length < count) {
    const values = crypto.getRandomValues(new Uint16Array(count - picked.length));
    for (const value of values) {
      if (value < limit) picked.push(words[value % size]);
    }
  }
  return picked;
}

// The list in the same order, without any entry whose cleaned form (see
// cleanPassword) already appeared, so of yo-yo and yoyo, which make the same
// password, only the first, yo-yo, stays.
export function distinctWords(words) {
  const seen = new Set();
  const distinct = [];
  for (const word of words) {
    const cleaned = cleanPassword(word);
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    distinct.push(word);
  }
  return distinct;
}

// The distinct list of each frozen word list array suggestPassword was given,
// worked out once per array: a frozen array cannot change, so its entry cannot
// go stale. A list that is not frozen could change between calls, so its
// distinct list is worked out again on every call.
const distinctByList = new WeakMap();

function distinctFor(words) {
  if (!Object.isFrozen(words)) return distinctWords(words);
  let distinct = distinctByList.get(words);
  if (!distinct) {
    distinct = Object.freeze(distinctWords(words));
    distinctByList.set(words, distinct);
  }
  return distinct;
}

// Four words separated by single spaces, drawn from the list's distinct words,
// so each word that makes a different password is equally likely.
export function suggestPassword(words) {
  return pickWords(distinctFor(words), SUGGESTED_WORDS).join(' ');
}
