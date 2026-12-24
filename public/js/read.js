// Read page: shows the opened note as plain text. Nothing is requested on
// page load; opening runs only when the reader clicks "Reveal note". The link is
// checked in the page on load and whenever the part after `#` changes, so a
// damaged link is reported (and the button turned off) before any click. Once
// the note is opened or gone, the key is cleared from the address bar.

import { copyOnClick } from './copy.js';
import { formatDateTime } from './dates.js';
import { decryptNote, openRequest, parseLink } from './note-crypto.js';
import { checkPassword, passwordFrom } from './password.js';
import { renderNote } from './render.js';

// What <main>'s data-result can be. style.css and note-seal.js follow it.
//   ''        the note can be opened
//   'wrong'   a password is missing, too short or wrong
//   'opened'  the note was opened
//   'gone'    there is no note to open
//   'damaged' the link is damaged
const TITLES = {
  opened: 'Your note',
  gone: "There's no note here",
  damaged: 'This link is damaged',
};
const SEALED_TITLE = 'A sealed note awaits';
// The visitor's clock can be wrong, so "Reveal note" still works.
const EXPIRED_TITLE = 'This note has probably expired';

// Goes under the title "This link is damaged".
const DAMAGED = 'Some of it may be missing. Ask the sender to send it again.';
const GONE =
  'This note is gone or never existed. It may have been opened already, or it may have expired. Ask the sender for a new one.';
const LAST_TRY = 'Wrong password. That was the last try, so the note is deleted. Ask the sender for a new one.';
export const NEEDS_PASSWORD = 'This note needs its password.';
export const PASSWORD_TOO_SHORT =
  'This password is too short. It has at least 8 characters, not counting spaces and hyphens.';

// The messages about the password a link needs. They belong to the link they
// were shown for, so they go when the part after `#` changes.
function isPasswordMessage(text) {
  // The last wrong try deleted the note, so that message stays like GONE.
  if (text === LAST_TRY) return false;
  return text === NEEDS_PASSWORD || text === PASSWORD_TOO_SHORT || text.startsWith('Wrong password. ');
}

function wrongPasswordMessage(triesLeft) {
  if (triesLeft === 0) return LAST_TRY;
  return `Wrong password. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left before the note is deleted.`;
}

const hasExpired = (expiresAt) => expiresAt !== null && expiresAt <= Date.now();

// Puts a result in the page: the title, and "Write your own note" once there is
// nothing left to open. `expiresAt` is the time in the link, when it is known.
function showResult(doc, result, expiresAt = null) {
  const page = doc.getElementById('page');
  if (!page) return;
  page.dataset.result = result;
  const title = doc.getElementById('title');
  const text = TITLES[result] ?? (hasExpired(expiresAt) ? EXPIRED_TITLE : SEALED_TITLE);
  // Screen readers announce the title when it changes.
  if (title.textContent !== text) title.textContent = text;
  doc.getElementById('write-own').hidden = result !== 'opened' && result !== 'gone';
}

// Shows the time from the link. It is only for the reader: the server decides
// whether the note has expired.
function showExpiry(doc, expiresAt) {
  const line = doc.getElementById('read-expiry');
  if (!line) return;
  if (expiresAt === null) line.textContent = '';
  else if (hasExpired(expiresAt)) line.textContent = `It was set to expire on ${formatDateTime(expiresAt)}`;
  else line.textContent = `Expires ${formatDateTime(expiresAt)}`;
}

// Showing the note, with the text and button that go under it. Called by the
// open flow once the note is decrypted.
export function showNote(doc, text) {
  const container = doc.getElementById('note');
  renderNote(container, text);
  container.hidden = false;
  const after = doc.getElementById('after-note');
  if (after) after.hidden = false;
}

function hideNote(doc) {
  const container = doc.getElementById('note');
  if (container) {
    container.textContent = '';
    container.hidden = true;
  }
  const after = doc.getElementById('after-note');
  if (after) after.hidden = true;
}

function openErrorMessage(status) {
  if (status === 429) return 'Too many tries from here. Wait a minute and try again.';
  return 'This note could not be opened right now. Try again later.';
}

// The request was sent but no readable answer came back, so the note may or
// may not have been handed over (and so deleted). The key stays in the address.
export const CONNECTION_DROPPED =
  "The connection dropped, so we can't tell whether the note was opened. Try again. If the note is gone, ask the sender for a new one.";

// The open request carries only the note ID and the proof. The link key and
// the password stay in the page.
async function sendOpen(body) {
  return fetch('/api/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: body.id, proof: body.proof }),
  });
}

// Reads the link from the part of the address after `#`, derives the proof in
// the browser, sends the open request and decrypts the answer. A password,
// when the link needs one, comes from getPassword. A missing password, or one
// under the 8-character minimum once cleaned, sends nothing, so it uses no try.
// Resolves to true when the answer means the link is used up: the server
// deletes a note as it hands it over (`opened`, even if the text then does not
// decrypt), and on a wrong password with no tries left; `gone` means there is
// nothing left to open. Resolves to false otherwise.
//
// The messages belong to the link that was read. If the part after `#` has
// changed by the time one would be shown, it is not shown, so it does not
// appear under another link. A decrypted note is still shown, and the page
// offers the other link only once it is loaded again: the server deleted the
// note as it handed it over, so this is the only chance to read it.
export function openFromLink(doc, { getPassword = () => null, location = globalThis.location } = {}) {
  const status = doc.getElementById('status');
  return async (show) => {
    const hash = location.hash;
    let expiresAt = null;
    const say = (text, result = '') => {
      if (location.hash !== hash) return;
      status.textContent = text;
      showResult(doc, result, expiresAt);
    };
    const parsed = await parseLink(hash);
    if (!parsed) {
      say(DAMAGED, 'damaged');
      return false;
    }
    expiresAt = parsed.expiresAt;
    const password = parsed.hasPassword ? getPassword() || null : null;
    if (parsed.hasPassword && password === null) {
      say(NEEDS_PASSWORD, 'wrong');
      return false;
    }
    if (parsed.hasPassword && !checkPassword(password).ok) {
      say(PASSWORD_TOO_SHORT, 'wrong');
      return false;
    }
    say('Opening…');
    let request;
    try {
      request = await openRequest(parsed, { password });
    } catch {
      // Nothing was sent, so the note is untouched.
      say(openErrorMessage(0));
      return false;
    }
    let res;
    try {
      res = await sendOpen(request.body);
    } catch {
      say(CONNECTION_DROPPED);
      return false;
    }
    if (!res.ok) {
      say(openErrorMessage(res.status));
      return false;
    }
    let answer;
    try {
      answer = await res.json();
    } catch {
      say(CONNECTION_DROPPED);
      return false;
    }
    if (answer?.result === 'gone') {
      say(GONE, 'gone');
      return true;
    }
    if (answer?.result === 'wrong') {
      const triesLeft = Number(answer.triesLeft);
      // The last try deletes the note.
      say(wrongPasswordMessage(triesLeft), triesLeft === 0 ? 'gone' : 'wrong');
      return triesLeft === 0;
    }
    if (answer?.result === 'opened' && typeof answer.note === 'string') {
      try {
        show(await decryptNote(answer.note, request.encryptKey));
        // The page is about the note now, also when the link has changed.
        status.textContent = '';
        showResult(doc, 'opened');
      } catch {
        say('This note could not be decrypted.', 'gone');
      }
      return true;
    }
    say(openErrorMessage(0));
    return false;
  };
}

// Checks the link in the part of the address after `#` without sending
// anything. Runs on page load and whenever that part changes (`hashchange` on
// `win`), so a damaged link is reported before the reader clicks "Reveal note".
// openFromLink checks the link again on click.
//
// Once an open says the link is used up, the key is cleared from the address:
// `history` replaces the current entry with the same path and no `#` part. That
// adds no history entry, reloads nothing, and fires no `hashchange`. The note
// or message stays, "Reveal note" stays off and the password field is emptied
// and hidden, until a new link appears after the `#`.
export function initReadPage(
  doc,
  { open, getPassword, location = globalThis.location, win = globalThis.window, history = globalThis.history } = {},
) {
  const button = doc.getElementById('show-note');
  const status = doc.getElementById('status');
  const passwordSection = doc.getElementById('password-section');
  const passwordField = doc.getElementById('password');
  const page = doc.getElementById('page');
  const openNote = open ?? openFromLink(doc, { getPassword: getPassword ?? (() => passwordFrom(passwordField)), location });
  // The running open, so callers (and tests) can wait for it to finish.
  let pending = Promise.resolve();
  let opening = false;
  let linkOk = true;
  // True once the key was cleared from the address after the link was used up.
  let spent = false;
  // The part after `#` of the link that was used up. It is kept when that link
  // is pasted back, and forgotten once a different link arrives.
  let spentHash = '';
  const updateButton = () => {
    button.disabled = opening || spent || !linkOk;
  };

  // The latest link check, so callers (and tests) can wait for it. A later
  // check supersedes an earlier one that is still running.
  let checking = Promise.resolve();
  let checkRun = 0;
  const currentHash = () => String(location?.hash ?? '');
  // The part after `#` the status was last set for.
  let shownHash = currentHash();
  const clearPasswordMessage = () => {
    if (!isPasswordMessage(status.textContent)) return;
    status.textContent = '';
    showResult(doc, '');
  };
  const checkLink = () => {
    const hash = currentHash();
    // The address left after the key was cleared is not a damaged link.
    if (spent && hash === '') return checking;
    spent = false;
    const run = ++checkRun;
    // A note or message shown for one link does not belong to another, so for
    // a different link the page starts over as on a fresh load. The used-up
    // link pasted back keeps them, apart from a password message, and a
    // different link after that still starts over.
    if (hash !== shownHash || (spentHash !== '' && hash !== spentHash)) {
      if (spentHash !== '' && hash === spentHash) {
        clearPasswordMessage();
      } else {
        status.textContent = '';
        hideNote(doc);
        showResult(doc, '');
        spentHash = '';
      }
      shownHash = hash;
    }
    checking = parseLink(hash)
      .catch(() => null)
      .then((parsed) => {
        if (run !== checkRun) return;
        linkOk = parsed !== null;
        // The password field is there only for a valid link that says it has
        // a password. (A link without one never uses the field's text.)
        if (passwordSection) passwordSection.hidden = !(linkOk && parsed.hasPassword);
        showExpiry(doc, linkOk ? parsed.expiresAt : null);
        if (!linkOk && page?.dataset.result !== 'opened') {
          status.textContent = DAMAGED;
          showResult(doc, 'damaged');
        } else if (linkOk) {
          if (status.textContent === DAMAGED) status.textContent = '';
          // A result the page already shows for this link stays.
          if (!['wrong', 'opened', 'gone'].includes(page?.dataset.result)) showResult(doc, '', parsed.expiresAt);
        }
        updateButton();
      });
    return checking;
  };

  // Replaces the address with the same path and no `#` part. Without a usable
  // history (or if the browser refuses), the key stays and the page is as
  // before.
  const clearKey = () => {
    const path = `${location?.pathname ?? ''}${location?.search ?? ''}`;
    // An empty URL would keep the `#` part.
    if (typeof history?.replaceState !== 'function' || !path.startsWith('/')) return;
    // The address being cleared, read before it changes.
    const clearedHash = currentHash();
    try {
      history.replaceState(history.state, '', path);
    } catch {
      return;
    }
    spent = true;
    spentHash = clearedHash;
    // A link check still running for the cleared link would show the password
    // field again, so it no longer counts. Its result would have marked the
    // link good again, so a damaged link seen in between no longer counts
    // either ("Reveal note" stays off while the link is used up).
    checkRun += 1;
    linkOk = true;
    // So a password message goes if the same link is pasted back.
    shownHash = currentHash();
    if (passwordField) passwordField.value = '';
    if (passwordSection) passwordSection.hidden = true;
  };

  // "Reveal note" is gone once a note is opened, so the note gets the focus,
  // with the page at the top. A wrong password puts it back in the field.
  const moveFocus = () => {
    if (page?.dataset.result === 'opened') {
      doc.getElementById('note').focus({ preventScroll: true });
      win?.scrollTo?.(0, 0);
    }
    if (page?.dataset.result === 'wrong') passwordField.focus();
    // Turning the button off took the focus from it. If the note can still be
    // opened, the button gets it back.
    if (page?.dataset.result === '' && doc.activeElement === doc.body) button.focus();
  };

  const startOpen = () => {
    if (button.disabled) return;
    // The button stays off while a request runs.
    opening = true;
    updateButton();
    const openedHash = currentHash();
    shownHash = openedHash;
    let usedUp = false;
    pending = Promise.resolve(openNote((text) => showNote(doc, text)))
      .then((result) => {
        usedUp = result === true;
      })
      .finally(() => {
        opening = false;
        // A password message for a link that changed while the request ran
        // does not belong to the link now shown, and the new address is left
        // alone.
        if (currentHash() !== openedHash) clearPasswordMessage();
        else if (usedUp) clearKey();
        // The link may have been damaged while the request ran; its message
        // wins over the request's result, but not over an opened note.
        if (!linkOk && page?.dataset.result !== 'opened') {
          status.textContent = DAMAGED;
          showResult(doc, 'damaged');
        }
        updateButton();
        moveFocus();
      });
  };
  button.addEventListener('click', startOpen);
  // Enter in the password field does what "Reveal note" does.
  passwordField?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    startOpen();
  });

  copyOnClick(doc.getElementById('copy-note'), () => doc.getElementById('note').textContent);

  if (location) {
    checkLink();
    win?.addEventListener?.('hashchange', checkLink);
  }
  return { settled: () => pending, checked: () => checking };
}

if (typeof document !== 'undefined') {
  initReadPage(document);
}
