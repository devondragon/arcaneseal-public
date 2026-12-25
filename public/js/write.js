// Write page: shows the running count and refuses a note over the limit
// before anything is sent. A note within the limit is encrypted in the
// browser, and only the encrypted note goes to the server. The optional
// password is checked for its 8-character minimum first, and only feeds the
// key derivation. The chosen lifetime, and whether to keep the note until it
// expires, go with the encrypted note. The server works out the expiry time.
// Once the link is ready the form is emptied, and leaving the page then clears
// the link too.

import { copyOnClick } from './copy.js';
import { formatDateTime } from './dates.js';
import { MAX_NOTE_CHARS, checkNoteLength, formatCount } from './limits.js';
import { base64urlToBytes, buildLink, parseLink, sealNote } from './note-crypto.js';
import { checkPassword, suggestPassword } from './password.js';
import { WORDS } from './wordlist.js';

export function countLabel(text) {
  const { length } = checkNoteLength(text);
  return `${formatCount(length)} / ${formatCount(MAX_NOTE_CHARS)} characters`;
}

export function tooLongMessage(length) {
  return `Your note is ${formatCount(length)} characters. The limit is ${formatCount(MAX_NOTE_CHARS)}. Shorten it to create a link.`;
}

export const PASSWORD_TOO_SHORT =
  'Your password needs at least 8 characters, not counting spaces and hyphens. Turn off "Require a password" to create a note without a password.';

// Shown while "Delete after it's opened once" is off: the hint under the
// switch, and the text that takes the place of the one in #link-warning.
const KEPT_HINT = 'The link will work until it expires, and nothing shows whether someone else has opened it.';
export const LINK_WARNING_KEPT =
  'Anyone with the link can open the note, unless you add a password. Send the password separately from the link.';

// What happens to the note, for the finished link's screen. Wrong passwords can
// delete a kept note before it expires, which matters only when it has one.
export function lastingText({ hasPassword, keep, expiresAt }) {
  const when = formatDateTime(expiresAt);
  if (!keep) return `The note is deleted once it's opened. If nobody opens it, it expires on ${when}.`;
  const text = `The note can be opened many times until it expires on ${when}.`;
  return hasPassword ? `${text} Ten wrong passwords delete it sooner.` : text;
}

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

function createErrorMessage(status) {
  if (status === 413) return 'Your note is too long to send.';
  if (status === 429) return 'Too many notes from here. Wait a minute and try again.';
  return 'Your link could not be created. Try again later.';
}

// The value of the checked "Expires after" radio button. The radio buttons in
// index.html are the page's only list of the choices.
function chosenExpiry(doc) {
  const radios = doc.getElementById('expiry-section').getElementsByTagName('input');
  return [...radios].find((radio) => radio.checked).value;
}

// The create request carries only the encrypted note, the proof hash, the
// chosen lifetime and whether to keep the note until it expires. The link,
// which holds the key, stays in the page.
async function sendCreate(body, { expiresIn, keep }) {
  return fetch('/api/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note: body.note, proofHash: body.proofHash, expiresIn, keep }),
  });
}

// Puts the finished link's screen in place of the form (style.css follows
// data-result on <main>): the password, if there is one, and what happens to
// the note.
function showReady(doc, { password, keep, expiresAt }) {
  const page = doc.getElementById('page');
  if (!page) return;
  doc.getElementById('password-part').hidden = password === null;
  doc.getElementById('password-out').textContent = password ?? '';
  doc.getElementById('expires-out').textContent = lastingText({ hasPassword: password !== null, keep, expiresAt });
  page.dataset.result = 'ready';
  // The form and its focused button are gone, so the next step gets the focus.
  // The page may be scrolled down to that button, so it goes back to the top.
  doc.getElementById('copy-link').focus({ preventScroll: true });
  globalThis.scrollTo?.(0, 0);
}

// Encrypts the note in the browser, sends the create request and shows the
// link. The link holds the note's ID and says when the note expires, so it is
// finished only once the server has answered with both. A password, when
// getPassword gives one, only feeds the key derivation.
export function encryptAndCreate(doc, { getPassword = () => null, location = globalThis.location } = {}) {
  const status = doc.getElementById('status');
  const linkOut = doc.getElementById('note-link');
  const page = doc.getElementById('page');
  const fail = (code) => {
    status.textContent = createErrorMessage(code);
    if (page) page.dataset.result = 'failed';
  };
  return async (text) => {
    if (page) page.dataset.result = '';
    linkOut.textContent = '';
    linkOut.hidden = true;
    status.textContent = 'Creating your link…';
    const password = getPassword() || null;
    // Read once, so the link says the same as the request. Reading them now, not
    // when they change, also gives the right ones after a reload, when a browser
    // may bring back earlier choices.
    const expiresIn = chosenExpiry(doc);
    const keep = !doc.getElementById('delete-once').checked;
    try {
      const { body, linkParts } = await sealNote(text, { password });
      try {
        const res = await sendCreate(body, { expiresIn, keep });
        if (!res.ok) {
          fail(res.status);
          return;
        }
        const { id, expiresAt } = await res.json();
        const link = await buildLink({ ...linkParts, id: base64urlToBytes(id), opensOnce: !keep, expiresAt });
        // An unusable ID in the answer would make a link that opens nothing.
        const parsed = await parseLink(link);
        parsed?.key.fill(0);
        if (parsed?.idText !== id) throw new Error('the link would not open');
        linkOut.textContent = `${location.origin}/n#${link}`;
        linkOut.hidden = false;
        status.textContent = 'Your link is ready.';
        showReady(doc, { password, keep, expiresAt });
      } finally {
        linkParts.key.fill(0);
      }
    } catch {
      fail(0);
    }
  };
}

export function initWritePage(doc, { create, getPassword, location = globalThis.location, win = globalThis.window } = {}) {
  const form = doc.getElementById('write-form');
  const textarea = doc.getElementById('note');
  const counter = doc.getElementById('note-count');
  const error = doc.getElementById('note-error');
  const button = doc.getElementById('create-link');
  const passwordField = doc.getElementById('password');
  const passwordError = doc.getElementById('password-error');
  const suggest = doc.getElementById('suggest-words');
  const page = doc.getElementById('page');
  const usePassword = doc.getElementById('use-password');
  const passwordSection = doc.getElementById('password-section');
  const expirySection = doc.getElementById('expiry-section');
  const deleteOnce = doc.getElementById('delete-once');
  // With "Require a password" on, an empty field is a password that is too
  // short, so nobody sends a note they think has a password. Off means none.
  const readPassword = getPassword ?? (() => (usePassword?.checked ? passwordField.value : null));
  const createFlow = create ?? encryptAndCreate(doc, { getPassword: readPassword, location });
  // The running create, so callers (and tests) can wait for it to finish.
  let pending = Promise.resolve();
  // True while a create runs. A submit then (a double-click, a second Enter)
  // is ignored, so each create action sends one request. The note and the
  // password field are read-only, and "Suggest four words", "Require a
  // password", "Expires after" and "Delete after it's opened once" are off
  // meanwhile: the link is made with what they held at submit, so a change made
  // now would be missing from it.
  let busy = false;
  const setBusy = (value) => {
    busy = value;
    if (button) button.disabled = value;
    if (suggest) suggest.disabled = value;
    if (usePassword) usePassword.disabled = value;
    // A disabled fieldset turns off every radio button in it.
    if (expirySection) expirySection.disabled = value;
    if (deleteOnce) deleteOnce.disabled = value;
    if (passwordField) passwordField.readOnly = value;
    textarea.readOnly = value;
    // Turning the button off took the focus from it. After a failed create it
    // gets it back.
    if (!value && page?.dataset.result === 'failed' && doc.activeElement === doc.body) button.focus();
  };
  const createNote = (text) => {
    setBusy(true);
    try {
      pending = Promise.resolve(createFlow(text)).finally(() => {
        setBusy(false);
        // The form is hidden now, so it keeps no copy of the note or password.
        if (page?.dataset.result !== 'ready') return;
        textarea.value = '';
        if (passwordField) passwordField.value = '';
        update();
      });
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
  // A message from a refused submit goes once the password is long enough.
  passwordField?.addEventListener('input', () => {
    if (checkPassword(passwordField.value).ok) hidePasswordError();
  });
  // Shows the password section while the switch is on. Turning it off clears
  // the password, so none is left in a field nobody can see.
  const showPasswordSection = () => {
    passwordSection.hidden = !usePassword.checked;
    if (usePassword.checked) return;
    passwordField.value = '';
    hidePasswordError();
  };
  usePassword?.addEventListener('change', () => {
    showPasswordSection();
    if (usePassword.checked) passwordField.focus();
  });
  // A browser may bring back an earlier switch setting when it reloads a page.
  if (usePassword) showPasswordSection();
  // Puts in the hint and the warning by the button that fit the switch. Screen
  // readers announce the hint when its text appears.
  const keepHint = doc.getElementById('keep-hint');
  const linkWarning = doc.getElementById('link-warning');
  const onceWarning = linkWarning?.textContent;
  const showDeleteOnce = () => {
    if (keepHint) keepHint.textContent = deleteOnce.checked ? '' : KEPT_HINT;
    if (linkWarning) linkWarning.textContent = deleteOnce.checked ? onceWarning : LINK_WARNING_KEPT;
  };
  deleteOnce?.addEventListener('change', showDeleteOnce);
  // This switch, too, may come back with an earlier setting.
  if (deleteOnce) showDeleteOnce();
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
  // Leaving the finished screen puts the empty form back, with every setting as
  // on a fresh load, so the browser's back/forward cache has no link or password
  // to bring back. A note that is still being written, or whose create failed,
  // stays.
  win?.addEventListener?.('pagehide', () => {
    if (page?.dataset.result !== 'ready') return;
    for (const id of ['note-link', 'password-out', 'status', 'expires-out']) doc.getElementById(id).textContent = '';
    doc.getElementById('note-link').hidden = true;
    doc.getElementById('password-part').hidden = true;
    form.reset();
    showPasswordSection();
    showDeleteOnce();
    update();
    page.dataset.result = '';
  });
  copyOnClick(doc.getElementById('copy-link'), () => doc.getElementById('note-link').textContent);
  copyOnClick(doc.getElementById('copy-password'), () => doc.getElementById('password-out').textContent);
  // Loads the page again, so nothing of the last note is left in it.
  doc.getElementById('write-another')?.addEventListener('click', () => location.assign('/'));
  update();
  return { settled: () => pending };
}

if (typeof document !== 'undefined') {
  initWritePage(document);
}
