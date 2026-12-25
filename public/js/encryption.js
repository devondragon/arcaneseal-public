// The box on the encryption page that encrypts what the visitor types. It uses
// sealNote, the same code that encrypts a note on the write page, and shows the
// encrypted note, the key and the note's seal. It sends nothing: this script
// and the two it loads make no request (test/encryption-page.test.js).
//
// The box is hidden in the page until the first text is encrypted, so when that
// can't be done the page is the text alone.

import { ID_BYTES, bytesToBase64url, randomBytes, sealNote } from './note-crypto.js';
import { createSeal } from './seal.js';

export function initDemo(doc, { seal = sealNote, draw = createSeal } = {}) {
  const text = doc.getElementById('demo-text');
  const note = doc.getElementById('demo-note');
  const key = doc.getElementById('demo-key');
  const picture = draw(doc.getElementById('demo-seal'), { state: 'draft' });
  let latest = 0;

  const update = async () => {
    const run = ++latest;
    const sealed = await seal(text.value).catch(() => null);
    // A later change has started its own run, whose result is the one to show.
    if (run !== latest) return;
    if (!sealed) {
      // Not the result of an earlier text next to this one.
      note.textContent = '';
      key.textContent = '';
      return;
    }
    const { body, linkParts } = sealed;
    note.textContent = body.note;
    key.textContent = bytesToBase64url(linkParts.key);
    // A real note's ID comes from the server, and this box sends nothing.
    picture.setId(randomBytes(ID_BYTES)).setState('sealed');
    doc.getElementById('demo').hidden = false;
  };

  text.addEventListener('input', update);
  return update();
}

if (typeof document !== 'undefined') {
  initDemo(document);
}
