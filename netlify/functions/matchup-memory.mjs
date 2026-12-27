// netlify/functions/matchup-memory.mjs
//
// POST /api/matchup-memory: Larry's memory of a matchup, shared between one
// person's devices. js/matchup-memory.js keeps the working copy and this only
// stores it, so if it fails Larry carries on with what the device knows.
//
//   { action: 'load', leagueId, season, teamId, matchup, login? }
//   { action: 'save', ..., record }   merges, stores, returns the result
//
// Whose memory it is never comes from the request's own say-so:
//  - a device opened from a league link is the link in its HttpOnly cookie
//  - any other sends the ESPN login it already uses for every sync, and ESPN
//    has to accept it for that league first
// The key is a hash of that identity, so two people always have two records,
// even in the same league or looking at the same team. The login is used for
// the check and is never stored or logged.
//
// No Claude call happens here.

import { createHash } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import {
  callerIp, cleanCookies, cleanLeagueId, cleanTeamId, defaultStore as linkStore, findInvite,
  isConfigured, leagueInfo, makeLimiter, originAllowed, passFromRequest,
} from '../shared/league-pass.mjs';
import { readLeague } from '../shared/espn-league.mjs';
import { cleanRecord, mergeRecords } from '../shared/matchup-memory.mjs';

export const config = { path: '/api/matchup-memory' };

const STORE_NAME = 'larry-matchup-memory';
const MAX_BODY = 80 * 1024;
const LOGIN_OK_MS = 30 * 60 * 1000;
const limited = makeLimiter(40);
// Logins ESPN accepted recently, by hash, so each save does not cost a call.
const loginOk = new Map();

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin, Cookie' },
  });
}

function fail(status, error) { return reply(status, { ok: false, error }); }

function hash(value) { return createHash('sha256').update(value).digest('hex').slice(0, 40); }

// A stable id for the person asking, or a Response saying why not.
async function whoIs(req, body, leagueId, season, d) {
  if (!body.login) {
    if (!isConfigured(d.env)) return fail(401, 'no_login');
    const links = d.links || linkStore();
    const invite = await findInvite(links, passFromRequest(req));
    const league = invite && await leagueInfo(links);
    if (!league || league.leagueId !== leagueId) return fail(401, 'link_off');
    return 'link:' + invite.id;
  }
  const cookies = cleanCookies(body.login.espnS2, body.login.swid);
  if (!cookies) return fail(401, 'bad_login');
  const at = d.now.getTime();
  const mark = hash(leagueId + '|' + cookies.espnS2 + '|' + cookies.swid);
  if (at - (d.loginOk.get(mark) || 0) > LOGIN_OK_MS) {
    const check = await readLeague({ leagueId, season, views: ['mSettings'], cookies }, d.fetch);
    if (check.status !== 200) return fail(check.status === 401 || check.status === 403 ? 401 : 502, 'espn');
    if (d.loginOk.size > 500) d.loginOk.clear();
    d.loginOk.set(mark, at);
  }
  return 'swid:' + cookies.swid.replace(/[{}]/g, '').toLowerCase();
}

// Everything it touches is injected, so tests need no network and no Blobs.
export async function handle(req, context, deps) {
  const d = Object.assign({ env: process.env, fetch, now: new Date(), loginOk, limited }, deps || {});
  if (req.method !== 'POST') return fail(405, 'post_only');
  if (!originAllowed(req.headers.get('origin') || '')) return fail(403, 'origin');
  if (d.limited(callerIp(req, context), d.now.getTime())) return fail(429, 'rate_limited');

  let body;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return fail(413, 'too_big');
    body = JSON.parse(raw);
  } catch (e) {
    return fail(400, 'bad_json');
  }
  const leagueId = cleanLeagueId(body && body.leagueId);
  const teamId = cleanTeamId(body && body.teamId);
  const season = String((body && body.season) || '');
  const matchup = Number(body && body.matchup);
  if (!leagueId || !teamId || !/^\d{4}$/.test(season) || !Number.isInteger(matchup) || matchup < 1 || matchup > 60) {
    return fail(400, 'bad_matchup');
  }
  const record = body.action === 'save' ? cleanRecord(body.record) : null;
  if (body.action !== 'load' && !record) return fail(400, body.action === 'save' ? 'bad_record' : 'bad_action');

  try {
    const who = await whoIs(req, body, leagueId, season, d);
    if (who instanceof Response) return who;
    const store = d.store || getStore({ name: STORE_NAME, consistency: 'strong' });
    const folder = hash(who) + '/' + season + '-' + leagueId + '-' + teamId + '/';
    const saved = cleanRecord(await store.get(folder + matchup, { type: 'json' }));
    if (body.action === 'load') return reply(200, { ok: true, record: saved });
    const merged = mergeRecords(saved, record);
    await store.setJSON(folder + matchup, merged);
    // Old matchups are never read again.
    await store.delete(folder + (matchup - 2));
    return reply(200, { ok: true, record: merged });
  } catch (e) {
    // The name only. A message could quote what was being processed.
    console.error('[matchup-memory] ' + body.action + ' failed:', (e && e.name) || 'error');
    return fail(500, 'server');
  }
}

export default (req, context) => handle(req, context);
