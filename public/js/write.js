// Write page: shows the running count and refuses a note over the limit
// before anything is sent. A note within the limit is encrypted in the
// browser, and only the encrypted note goes to the server. The optional
// password is checked for its 8-character minimum first, and only feeds the
// key derivation.

import { MAX_NOTE_CHARS, checkNoteLength, formatCount } from './limits.js';
import { sealNote } from './note-crypto.js';
import { checkPassword, passwordFrom, suggestPassword } from './password.js';
import { WORDS } from './wordlist.js';

export function countLabel(text) {
  const { length } = checkNoteLength(text);
  return `${formatCount(length)} / ${formatCount(MAX_NOTE_CHARS)} characters`;
}

export function tooLongMessage(length) {
  return `Your note is ${formatCount(length)} characters. The limit is ${formatCount(MAX_NOTE_CHARS)}. Shorten it to create a link.`;
}

export const PASSWORD_TOO_SHORT =
  'Your password needs at least 8 characters, not counting spaces and hyphens. Clear it to create a note without a password.';

// Runs the length checks, then hands the note to the create flow. A note over
// the limit calls showError, and a password (null means none) under the
// minimum calls showPasswordError; either way the note never reaches create.
export function submitNote(text, { create, showError, password = null, showPasswordError = () => {} }) {
  const { length, ok } = checkNoteLength(text);
  const passwordOk = password === null || checkPassword(password).ok;
  if (!ok) showError(tooLongMessage(length));
  if (!passwordOk) showPasswordError(PASSWORD_TOO_SHORT);
  if (!ok || !passwordOk) return false;
  create(text);
  return true;
}

// How many times a create is retried with a new ID and key when the server
// answers 409 (the ID already exists).
const MAX_CREATE_ATTEMPTS = 3;

function createErrorMessage(status) {
  if (status === 413) return 'Your note is too long to send.';
  if (status === 429) return 'Too many notes from here. Wait a minute and try again.';
  return 'Your link could not be created. Try again later.';
}

// The create request carries only the note ID, the encrypted note and the
// proof hash. The link, which holds the key, stays in the page.
async function sendCreate(body) {
  return fetch('/api/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: body.id, note: body.note, proofHash: body.proofHash }),
  });
}

// Encrypts the note in the browser, sends the create request and shows the
// link. A password, when getPassword gives one, only feeds the key derivation.
export function encryptAndCreate(doc, { getPassword = () => null, location = globalThis.location } = {}) {
  const status = doc.getElementById('status');
  const linkOut = doc.getElementById('note-link');
  return async (text) => {
    linkOut.textContent = '';
    linkOut.hidden = true;
    status.textContent = 'Creating your link…';
    const password = getPassword() || null;
    try {
      for (let attempt = 1; attempt <= MAX_CREATE_ATTEMPTS; attempt += 1) {
        const { link, body } = await sealNote(text, { password });
        const res = await sendCreate(body);
        if (res.status === 409 && attempt < MAX_CREATE_ATTEMPTS) continue;
        if (!res.ok) {
          status.textContent = createErrorMessage(res.status);
          return;
        }
        linkOut.textContent = `${location.origin}/n#${link}`;
        linkOut.hidden = false;
        status.textContent = 'Your link is ready.';
        return;
      }
    } catch {
      status.textContent = createErrorMessage(0);
    }
  };
}

export function initWritePage(doc, { create, getPassword, location } = {}) {
  const form = doc.getElementById('write-form');
  const textarea = doc.getElementById('note');
  const counter = doc.getElementById('note-count');
  const error = doc.getElementById('note-error');
  const button = doc.getElementById('create-link');
  const passwordField = doc.getElementById('password');
  const passwordError = doc.getElementById('password-error');
  const suggest = doc.getElementById('suggest-words');
  const readPassword = getPassword ?? (() => passwordFrom(passwordField));
  const createFlow = create ?? encryptAndCreate(doc, { getPassword: readPassword, location });
  // The running create, so callers (and tests) can wait for it to finish.
  let pending = Promise.resolve();
  // True while a create runs. A submit then (a double-click, a second Enter)
  // is ignored, so each create action sends one request. The password field
  // is read-only and "Suggest four words" is off meanwhile: the link is made
  // with the password read at submit, so the field keeps showing that one.
  let busy = false;
  const setBusy = (value) => {
    busy = value;
    if (button) button.disabled = value;
    if (suggest) suggest.disabled = value;
    if (passwordField) passwordField.readOnly = value;
  };
  const createNote = (text) => {
    setBusy(true);
    try {
      pending = Promise.resolve(createFlow(text)).finally(() => setBusy(false));
    } catch (err) {
      setBusy(false);
      throw err;
    }
  };

  const hideError = () => {
    error.textContent = '';
    error.hidden = true;
  };
  const showError = (message) => {
    error.textContent = message;
    error.hidden = false;
  };

  const update = () => {
    const text = textarea.value;
    counter.textContent = countLabel(text);
    const { length, ok } = checkNoteLength(text);
    textarea.setAttribute('aria-invalid', ok ? 'false' : 'true');
    if (ok) hideError();
    // A message from a refused submit stays while the note is too long, and
    // keeps the count it states in step with the note.
    else if (!error.hidden) showError(tooLongMessage(length));
  };

  const hidePasswordError = () => {
    passwordField?.setAttribute('aria-invalid', 'false');
    if (!passwordError) return;
    passwordError.textContent = '';
    passwordError.hidden = true;
  };
  const showPasswordError = (message) => {
    passwordField?.setAttribute('aria-invalid', 'true');
    if (!passwordError) return;
    passwordError.textContent = message;
    passwordError.hidden = false;
  };

  textarea.addEventListener('input', update);
  // A message from a refused submit goes once the field is empty or long
  // enough.
  passwordField?.addEventListener('input', () => {
    const password = passwordFrom(passwordField);
    if (password === null || checkPassword(password).ok) hidePasswordError();
  });
  // Fills the field with four new words, replacing what was there. It is a
  // plain button (type="button"), so it never submits the form, and the words
  // come from the list in the page, so it sends nothing.
  suggest?.addEventListener('click', () => {
    if (busy || !passwordField) return;
    passwordField.value = suggestPassword(WORDS);
    hidePasswordError();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    hideError();
    hidePasswordError();
    submitNote(textarea.value, { create: createNote, showError, password: readPassword(), showPasswordError });
  });
  update();
  return { settled: () => pending };
}

if (typeof document !== 'undefined') {
  initWritePage(document);
}
