// Note length rules shared by the write page and its tests.
//
// A note is counted as the JavaScript string length of the text the sender
// typed: UTF-16 code units, with no trimming and no Unicode normalization.
// An emoji outside the Basic Multilingual Plane counts as 2.

export const MAX_NOTE_CHARS = 10000;

export function noteLength(text) {
  return text.length;
}

export function checkNoteLength(text) {
  const length = noteLength(text);
  return { length, ok: length <= MAX_NOTE_CHARS };
}

export function formatCount(n) {
  return n.toLocaleString('en-US');
}
