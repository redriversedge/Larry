// netlify/shared/league-pass.mjs
//
// League links: the owner's ESPN sign-in, kept encrypted on the server, so
// people in his league can open Larry from a personal link instead of
// pasting ESPN cookies on every device. Spec: docs/LEAGUE_PASS_SPEC.md.
//
// Two Netlify environment variables turn it on. Without both, every caller
// here answers "not configured" and the rest of Larry works as before:
//
//   LEAGUE_PASS_KEY        32 random bytes, base64url. Encrypts the cookies.
//   LEAGUE_PASS_OWNER_KEY  32 random bytes, base64url. Proves who may save
//                          the sign-in, make links and turn them off.
//
// Set both for the PRODUCTION context only. Blobs stores are shared by every
// deploy of the site and the repo is public, so a deploy preview must never
// hold the key that decrypts this one.
//
// What is stored (Blobs store "larry-league-pass"):
//   league           { leagueId, sealed, savedAt }   sealed = AES-256-GCM
//   expired          { savedAt, at }   written when ESPN refuses the cookies
//   invite/<id>      { id, label, secretHash, createdAt }
//   used/<id>        { lastUsedAt, teamId }
//
// Turning a link off DELETES its invite, and nothing on the read path ever
// writes an invite, so a request in flight cannot bring one back. Usage and
// the chosen team live under a separate key for the same reason.

import {
  createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual,
} from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const STORE_NAME = 'larry-league-pass';
export const COOKIE_NAME = '__Host-larry_pass';
// 400 days is the most browsers accept. It is renewed on use.
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
// Only write "last used" this often, not on every ESPN read.
const USED_WRITE_MS = 60 * 60 * 1000;

export const ALLOWED_ORIGINS = [
  'https://larrybball.netlify.app',
  'http://localhost:3000',
  'http://localhost:5000',
  'http://localhost:8888',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
];
const PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+--larrybball\.netlify\.app$/;

export function originAllowed(origin) {
  return ALLOWED_ORIGINS.indexOf(origin) >= 0 || PREVIEW_ORIGIN.test(origin || '');
}

export function defaultStore() {
  // Strong consistency, so a link that was just turned off is off now.
  return getStore({ name: STORE_NAME, consistency: 'strong' });
}

// --- keys -----------------------------------------------------------------

function encryptionKey(env) {
  const raw = String((env && env.LEAGUE_PASS_KEY) || '').trim();
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64url');
  return key.length === 32 ? key : null;
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest();
}

// Hash both sides first, so the comparison is constant-time at any length.
function sameSecret(a, b) {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function isConfigured(env) {
  return !!encryptionKey(env) && String((env && env.LEAGUE_PASS_OWNER_KEY) || '').trim().length >= 32;
}

export function isOwner(env, provided) {
  const want = String((env && env.LEAGUE_PASS_OWNER_KEY) || '').trim();
  const got = String(provided || '').trim();
  if (want.length < 32 || !got) return false;
  return sameSecret(want, got);
}

// --- encryption -----------------------------------------------------------

// The league id is bound in as associated data, so a sealed value cannot be
// moved onto another league's record.
export function seal(env, leagueId, value) {
  const key = encryptionKey(env);
  if (!key) throw new Error('LEAGUE_PASS_KEY is not set');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('league:' + leagueId));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
    data: data.toString('base64url'),
  };
}

export function unseal(env, leagueId, sealed) {
  const key = encryptionKey(env);
  if (!key) throw new Error('LEAGUE_PASS_KEY is not set');
  const tag = Buffer.from(String(sealed.tag), 'base64url');
  if (tag.length !== 16) throw new Error('bad tag');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(String(sealed.iv), 'base64url'));
  decipher.setAAD(Buffer.from('league:' + leagueId));
  decipher.setAuthTag(tag);
  const out = Buffer.concat([decipher.update(Buffer.from(String(sealed.data), 'base64url')), decipher.final()]);
  return JSON.parse(out.toString('utf8'));
}

// --- input checks ---------------------------------------------------------

// ESPN's espn_s2 is long and mostly percent-encoded. Anything that could end
// the cookie or start a new header is refused.
export function cleanCookies(espnS2, swid) {
  const s2 = String(espnS2 || '').trim();
  const id = String(swid || '').trim();
  if (!/^[\x21-\x3a\x3c-\x7e]{50,4000}$/.test(s2)) return null;
  if (!/^\{?[0-9A-Fa-f-]{8,64}\}?$/.test(id)) return null;
  return { espnS2: s2, swid: id };
}

export function cleanLeagueId(v) {
  const s = String(v == null ? '' : v).trim();
  return /^\d{1,15}$/.test(s) ? s : '';
}

export function cleanLabel(v) {
  // eslint-disable-next-line no-control-regex
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
}

export function cleanTeamId(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 1000 ? n : 0;
}

// --- the saved league -----------------------------------------------------

export async function saveLeague(env, store, leagueId, cookies, now = new Date()) {
  const record = {
    leagueId,
    sealed: seal(env, leagueId, cookies),
    savedAt: now.toISOString(),
  };
  await store.setJSON('league', record);
  await store.delete('expired');
  return record;
}

// { leagueId, savedAt, expired } or null. Never returns the cookies.
export async function leagueInfo(store) {
  const record = await store.get('league', { type: 'json' });
  if (!record || !record.leagueId) return null;
  const mark = await store.get('expired', { type: 'json' });
  // The mark names the save it is about, so a slow request that failed on
  // the OLD cookies cannot flag the ones the owner just replaced them with.
  return {
    leagueId: record.leagueId,
    savedAt: record.savedAt,
    expired: !!(mark && mark.savedAt === record.savedAt),
  };
}

// For server-side ESPN calls only. The result must never reach a response.
export async function leagueCookies(env, store) {
  const record = await store.get('league', { type: 'json' });
  if (!record || !record.leagueId || !record.sealed) return null;
  const c = unseal(env, record.leagueId, record.sealed);
  return { leagueId: record.leagueId, savedAt: record.savedAt, espnS2: c.espnS2, swid: c.swid };
}

export async function markExpired(store, savedAt, now = new Date()) {
  await store.setJSON('expired', { savedAt, at: now.toISOString() });
}

// --- links ----------------------------------------------------------------

export async function createInvite(store, label, now = new Date()) {
  const id = randomBytes(9).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  await store.setJSON('invite/' + id, {
    id, label: cleanLabel(label), secretHash: sha256(secret).toString('hex'), createdAt: now.toISOString(),
  });
  return { id, pass: id + '.' + secret };
}

export function parsePass(raw) {
  const m = /^([0-9a-f]{18})\.([A-Za-z0-9_-]{43})$/.exec(String(raw || '').trim());
  return m ? { id: m[1], secret: m[2] } : null;
}

// The invite behind a pass, or null when it is malformed, wrong or off.
export async function findInvite(store, raw) {
  const p = parsePass(raw);
  if (!p) return null;
  const invite = await store.get('invite/' + p.id, { type: 'json' });
  if (!invite || !/^[0-9a-f]{64}$/.test(String(invite.secretHash))) return null;
  if (!timingSafeEqual(sha256(p.secret), Buffer.from(invite.secretHash, 'hex'))) return null;
  return invite;
}

export async function inviteUsage(store, id) {
  return (await store.get('used/' + id, { type: 'json' })) || { lastUsedAt: null, teamId: 0 };
}

export async function touchInvite(store, id, { teamId, now = new Date() } = {}) {
  const used = await inviteUsage(store, id);
  const last = used.lastUsedAt ? Date.parse(used.lastUsedAt) : 0;
  const newTeam = teamId !== undefined && teamId !== used.teamId;
  if (!newTeam && now.getTime() - last < USED_WRITE_MS) return used;
  const next = { lastUsedAt: now.toISOString(), teamId: newTeam ? teamId : (used.teamId || 0) };
  await store.setJSON('used/' + id, next);
  return next;
}

async function keysUnder(store, prefix) {
  const out = await store.list({ prefix });
  return ((out && out.blobs) || []).map((b) => b.key);
}

export async function listInvites(store) {
  const keys = await keysUnder(store, 'invite/');
  const rows = await Promise.all(keys.map(async (key) => {
    const invite = await store.get(key, { type: 'json' });
    if (!invite) return null;
    const used = await inviteUsage(store, invite.id);
    // The hash stays here. Nobody needs it, the owner included.
    return { id: invite.id, label: invite.label, createdAt: invite.createdAt, lastUsedAt: used.lastUsedAt || null };
  }));
  return rows.filter(Boolean).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

export async function revokeInvite(store, id) {
  if (!/^[0-9a-f]{18}$/.test(String(id || ''))) return false;
  await store.delete('invite/' + id);
  await store.delete('used/' + id);
  return true;
}

// Forget the ESPN sign-in and every link.
export async function removeEverything(store) {
  await store.delete('league');
  await store.delete('expired');
  for (const prefix of ['invite/', 'used/']) {
    for (const key of await keysUnder(store, prefix)) await store.delete(key);
  }
}

// --- the browser's cookie -------------------------------------------------

// The pass lives in a cookie the SERVER sets, not in localStorage:
//  - HttpOnly, so no script on the page can read it.
//  - iOS copies cookies, and only cookies, into a web app added to the Home
//    Screen (Safari 17.2 and later), so the link follows it there.
//  - Safari deletes script-written storage after 7 days without a visit.
export function passCookie(pass) {
  return COOKIE_NAME + '=' + pass + '; Path=/; Max-Age=' + COOKIE_MAX_AGE + '; Secure; HttpOnly; SameSite=Lax';
}

export function clearPassCookie() {
  return COOKIE_NAME + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax';
}

export function passFromRequest(req) {
  const parts = String(req.headers.get('cookie') || '').split(';');
  for (const part of parts) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE_NAME) return part.slice(at + 1).trim();
  }
  return '';
}

// --- per-minute limits ----------------------------------------------------

// In memory, like the other functions: a speed bump, reset on a cold start.
export function makeLimiter(max, windowMs = 60 * 1000) {
  const buckets = new Map();
  return function limited(key, now = Date.now()) {
    const b = buckets.get(key);
    if (!b || now - b.at > windowMs) {
      if (buckets.size > 5000) {
        for (const [k, v] of buckets) if (now - v.at > windowMs) buckets.delete(k);
      }
      buckets.set(key, { at: now, n: 1 });
      return false;
    }
    b.n += 1;
    return b.n > max;
  };
}

export function callerIp(req, context) {
  return req.headers.get('x-nf-client-connection-ip') || (context && context.ip) || 'unknown';
}
