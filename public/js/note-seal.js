// Puts the seal on the write and read pages. It is decoration: it follows what
// write.js and read.js put in the page, and they never wait for it. It is a
// separate script, so the pages work without it.
//
// A note's seal is drawn from its ID, which this script reads from the link in
// the page. The link's key is not used here, and this copy of it is wiped.

import { parseLink } from './note-crypto.js';
import { createSeal } from './seal.js';

async function noteIdFrom(hash) {
  const parsed = await parseLink(hash).catch(() => null);
  if (!parsed) return null;
  parsed.key.fill(0);
  return parsed.id;
}

// Runs `run` whenever a page script sets the page's result.
function onResult(page, Observer, run) {
  new Observer(run).observe(page, { attributes: true, attributeFilter: ['data-result'] });
}

// The write page: an unfinished seal behind the note gains parts as the sender
// fills in the form, and the note's own seal closes next to the finished link.
export function initWriteSeals(doc, { draw = createSeal, Observer = globalThis.MutationObserver } = {}) {
  const page = doc.getElementById('page');
  const form = doc.getElementById('write-form');
  const note = doc.getElementById('note');
  const password = doc.getElementById('password');
  const draft = draw(doc.getElementById('draft-seal'), { state: 'draft' });
  const updateDraft = () => {
    draft.setParts({ note: note.value !== '', password: password.value !== '', options: true });
  };
  // On the form, so these run after write.js has changed the fields.
  for (const type of ['input', 'change', 'click']) form.addEventListener(type, updateDraft);
  updateDraft();

  const seal = draw(doc.getElementById('note-seal'), { state: 'draft' });
  onResult(page, Observer, async () => {
    if (page.dataset.result !== 'ready') {
      // write.js empties the form as the sender leaves the finished screen.
      updateDraft();
      return;
    }
    const link = doc.getElementById('note-link').textContent;
    const id = await noteIdFrom(link.slice(link.indexOf('#')));
    if (id) seal.setId(id).setState('sealed');
  });
}

const STATES = { opened: 'opened', gone: 'gone', damaged: 'gone' };

// The read page: the seal from the link opens with the note, and is broken when
// there is no note or the link is damaged.
export function initReadSeal(doc, { draw = createSeal, Observer = globalThis.MutationObserver, location = globalThis.location, win = globalThis.window } = {}) {
  const page = doc.getElementById('page');
  const seal = draw(doc.getElementById('note-seal'), { state: 'sealed' });
  let shown = 'sealed';
  const follow = (animate) => {
    const state = STATES[page.dataset.result] ?? 'sealed';
    if (state === shown) return;
    shown = state;
    seal.setState(state, { animate });
  };
  let latest = 0;
  const readLink = async () => {
    const run = ++latest;
    // read.js clears the link once the note is opened or gone. The seal stays.
    if (location.hash === '' && shown !== 'sealed') return;
    const id = await noteIdFrom(location.hash);
    if (run === latest) seal.setId(id);
  };
  onResult(page, Observer, () => follow(true));
  follow(false);
  win.addEventListener('hashchange', readLink);
  return readLink();
}

if (typeof document !== 'undefined') {
  if (document.getElementById('write-form')) initWriteSeals(document);
  else initReadSeal(document);
}
