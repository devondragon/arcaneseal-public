// Key and proof handling for notes. Everything here runs in the browser with
// the built-in Web Crypto API (crypto.subtle and crypto.getRandomValues); no
// encryption library is used.
//
// The link key and the password never leave the browser. The server receives
// only the encrypted note, a hash of the opening proof, the chosen lifetime and
// whether to keep the note until it expires when a note is created, and the
// note ID and the proof when it is opened. The server makes the ID and answers
// with it, so nobody can store a note under an ID that was used before.
//
// Link format: `p` (password) or `n` (no password), a random 16-byte ID, a
// random 32-byte key, `o` (deleted once opened) or `k` (kept until it
// expires), the expiry time and a checksum, joined by dots. ID and key are
// base64url without padding (22 and 43 characters). The expiry time is in
// milliseconds since the Unix epoch, written in lowercase base 36. The checksum
// is the first 8 lowercase hex characters of SHA-256 over everything before the
// last dot.
//
// The opened-once setting and the expiry time are only for the read page to
// show. Anyone can edit their own copy of a link, so they are never sent, and
// the server alone decides when a note is deleted or has expired.
//
// Every secret comes from the link key and the password alone. The ID has no
// part in it: the server chooses it, and only after the note is encrypted.
//
//   salt       HKDF-SHA-256 of the link key, with no salt and the label
//              `arcaneseal/v2/salt`, 16 bytes. Each note has its own key, so
//              each has its own salt.
//   input      the link key, followed by the 32-byte PBKDF2-SHA-256 result
//              (the password, that salt, 600,000 rounds) when there is one.
//   AES key    HKDF-SHA-256 of the input, with that salt and the label
//              `arcaneseal/v2/encrypt`, for AES-256-GCM.
//   proof      the same with the label `arcaneseal/v2/open`.

export const ID_BYTES = 16;
export const KEY_BYTES = 32;
export const IV_BYTES = 12;
export const PBKDF2_ITERATIONS = 600000;
export const SALT_BYTES = 16;
export const SALT_INFO = 'arcaneseal/v2/salt';
export const ENCRYPT_INFO = 'arcaneseal/v2/encrypt';
export const OPEN_INFO = 'arcaneseal/v2/open';

const ID_CHARS = 22;
const KEY_CHARS = 43;
const CHECKSUM_CHARS = 8;
// The latest time a Date can hold, so a parsed expiry time always makes a date.
export const MAX_TIME_MS = 8.64e15;
const LINK_PATTERN =
  /^([pn])\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})\.([ok])\.([1-9a-z][0-9a-z]{0,10})\.([0-9a-f]{8})$/;

const encoder = new TextEncoder();

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function bytesToBase64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64urlToBytes(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

// Password cleanup: Unicode NFKC, lowercase, curly quotes made straight, then
// every whitespace character and dash removed.
export function cleanPassword(password) {
  return password
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[\s\p{Pd}−]/gu, '');
}

export async function linkChecksum(body) {
  return toHex(await sha256(encoder.encode(body))).slice(0, CHECKSUM_CHARS);
}

function isExpiryTime(ms) {
  return Number.isInteger(ms) && ms > 0 && ms <= MAX_TIME_MS;
}

// Throws on a bad expiry time or setting: a link that says something untrue
// about its note is worse than no link.
export async function buildLink({ id, key, hasPassword, opensOnce, expiresAt }) {
  if (typeof opensOnce !== 'boolean') throw new TypeError('opensOnce must be true or false');
  if (!isExpiryTime(expiresAt)) throw new TypeError('expiresAt must be a time in milliseconds');
  const body = [
    hasPassword ? 'p' : 'n',
    bytesToBase64url(id),
    bytesToBase64url(key),
    opensOnce ? 'o' : 'k',
    expiresAt.toString(36),
  ].join('.');
  return `${body}.${await linkChecksum(body)}`;
}

// Reads a link (with or without the leading `#`). Returns null when its shape
// or checksum is wrong, when the expiry time is later than a date can be, or
// when the ID or key is not written the one way buildLink writes it (unused
// low bits in the last character must be zero), so the ID text sent to the
// server always names the bytes the key derivation used.
export async function parseLink(fragment) {
  const link = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  const match = LINK_PATTERN.exec(link);
  if (!match) return null;
  const [, prefix, idText, keyText, setting, expiryText, checksum] = match;
  if ((await linkChecksum(link.slice(0, link.lastIndexOf('.')))) !== checksum) return null;
  const id = base64urlToBytes(idText);
  const key = base64urlToBytes(keyText);
  if (id.length !== ID_BYTES || key.length !== KEY_BYTES) return null;
  if (idText.length !== ID_CHARS || keyText.length !== KEY_CHARS) return null;
  if (bytesToBase64url(id) !== idText || bytesToBase64url(key) !== keyText) return null;
  const expiresAt = parseInt(expiryText, 36);
  if (!isExpiryTime(expiresAt)) return null;
  return { hasPassword: prefix === 'p', id, idText, key, opensOnce: setting === 'o', expiresAt };
}

// The salt for PBKDF2 and HKDF that belongs to a link key.
async function saltFrom(key) {
  const material = await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']);
  const params = { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(SALT_INFO) };
  return new Uint8Array(await crypto.subtle.deriveBits(params, material, SALT_BYTES * 8));
}

async function passwordBits(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(cleanPassword(password)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    material,
    256,
  );
  return new Uint8Array(bits);
}

// The two 32-byte values a link key and optional password give: the raw AES
// key bytes and the opening proof. Page code uses deriveSecrets instead, which
// keeps the encryption key non-extractable.
export async function deriveSecretBytes({ key, password = null }) {
  const salt = await saltFrom(key);
  let input = key;
  if (password !== null) {
    const stretched = await passwordBits(password, salt);
    input = new Uint8Array(KEY_BYTES + stretched.length);
    input.set(key);
    input.set(stretched, KEY_BYTES);
    stretched.fill(0);
  }
  let material;
  try {
    material = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
  } finally {
    if (input !== key) input.fill(0);
  }
  const hkdf = (info) =>
    crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(info) }, material, 256);
  const [encryptKey, proof] = await Promise.all([hkdf(ENCRYPT_INFO), hkdf(OPEN_INFO)]);
  return { encryptKey: new Uint8Array(encryptKey), proof: new Uint8Array(proof) };
}

export async function deriveSecrets({ key, password = null }) {
  const { encryptKey: raw, proof } = await deriveSecretBytes({ key, password });
  try {
    const encryptKey = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    return { encryptKey, proof };
  } catch (error) {
    proof.fill(0);
    throw error;
  } finally {
    raw.fill(0);
  }
}

export async function hashProof(proof) {
  return bytesToBase64url(await sha256(proof));
}

// base64url(IV || AES-GCM ciphertext || 16-byte tag), with a fresh IV.
export async function encryptNote(text, encryptKey) {
  const iv = randomBytes(IV_BYTES);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encryptKey, encoder.encode(text)));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return bytesToBase64url(out);
}

// Throws when the key is wrong or the text was changed.
export async function decryptNote(note, encryptKey) {
  const bytes = base64urlToBytes(note);
  const iv = bytes.subarray(0, IV_BYTES);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, encryptKey, bytes.subarray(IV_BYTES));
  return new TextDecoder('utf-8', { fatal: true }).decode(plain);
}

// Everything needed to create a note: the create request body, and the parts
// of the link that the browser knows. The key is only in linkParts. The link
// also needs the note's ID and expiry time from the server's answer, so the
// caller finishes it with buildLink and then wipes linkParts.key. If anything
// here fails, the key is wiped before the error reaches the caller.
export async function sealNote(text, { password = null } = {}) {
  const key = randomBytes(KEY_BYTES);
  const hasPassword = password !== null;
  let proof = null;
  try {
    const secrets = await deriveSecrets({ key, password });
    proof = secrets.proof;
    const body = {
      note: await encryptNote(text, secrets.encryptKey),
      proofHash: await hashProof(proof),
    };
    return { body, linkParts: { key, hasPassword } };
  } catch (error) {
    key.fill(0);
    throw error;
  } finally {
    proof?.fill(0);
  }
}

// Everything needed to open a parsed link: the open request body and the key
// that decrypts the answer.
export async function openRequest(parsed, { password = null } = {}) {
  if (parsed.hasPassword && password === null) throw new Error('this link needs its password');
  const { encryptKey, proof } = await deriveSecrets({
    key: parsed.key,
    password: parsed.hasPassword ? password : null,
  });
  const body = { id: parsed.idText, proof: bytesToBase64url(proof) };
  proof.fill(0);
  return { body, encryptKey };
}
