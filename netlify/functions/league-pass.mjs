// netlify/functions/league-pass.mjs
//
// POST /api/league-pass: everything about league links except reading ESPN,
// which is league-espn.mjs. See netlify/shared/league-pass.mjs for what is
// stored and docs/LEAGUE_PASS_SPEC.md for the design.
//
// Owner actions (need ownerKey):
//   status       what is saved, and the links
//   save-login   check the ESPN cookies, then store them encrypted
//   invite       make one person's link; the link is returned once
//   revoke       turn one link off
//   remove-all   forget the ESPN sign-in and every link
// Link actions:
//   join         { pass } from the link; sets the cookie
//   session      who this browser's cookie belongs to
//   team         remember which team they picked
//   leave        clear this browser's cookie
//
// No reply from any action carries an ESPN cookie, a key or a hash.

import {
  callerIp, cleanCookies, cleanLabel, cleanLeagueId, cleanTeamId, clearPassCookie, createInvite,
  defaultStore, findInvite, inviteUsage, isConfigured, isOwner, leagueInfo, listInvites, makeLimiter,
  originAllowed, passCookie, passFromRequest, removeEverything, revokeInvite, saveLeague, touchInvite,
} from '../shared/league-pass.mjs';
import { currentSeason, readLeague } from '../shared/espn-league.mjs';

export const config = { path: '/api/league-pass' };

const MAX_BODY = 10 * 1024;
const MAX_INVITES = 20;
const OWNER_ACTIONS = ['status', 'save-login', 'invite', 'revoke', 'remove-all'];
const LINK_ACTIONS = ['join', 'session', 'team', 'leave'];
const limited = makeLimiter(30);

function reply(status, body, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      Vary: 'Origin, Cookie',
    }, extra || {}),
  });
}

function fail(status, error, message, extra) {
  return reply(status, { ok: false, error, message }, extra);
}

async function ownerAction(action, body, d) {
  if (!isOwner(d.env, body.ownerKey)) {
    return fail(401, 'owner_key', 'That owner key does not match the one in Netlify.');
  }
  const info = await leagueInfo(d.store);

  if (action === 'status') {
    return reply(200, { ok: true, league: info, invites: await listInvites(d.store) });
  }

  if (action === 'save-login') {
    const leagueId = cleanLeagueId(body.leagueId);
    const cookies = cleanCookies(body.espnS2, body.swid);
    if (!leagueId || !cookies) return fail(400, 'bad_login', 'Connect ESPN on this device first.');
    // Links point at one league. Swapping it under them would be a surprise.
    if (info && info.leagueId !== leagueId) {
      return fail(409, 'other_league', 'Links are set up for a different league. Remove that one first.');
    }
    const check = await readLeague({
      leagueId, season: currentSeason(d.now), views: ['mSettings'], cookies,
    }, d.fetch);
    if (check.status === 401 || check.status === 403) {
      return fail(400, 'espn_refused', 'ESPN did not accept that sign-in. Reconnect ESPN and try again.');
    }
    if (check.status !== 200) return fail(502, 'espn_unavailable', 'ESPN did not answer. Try again in a minute.');
    await saveLeague(d.env, d.store, leagueId, cookies, d.now);
    return reply(200, { ok: true, league: await leagueInfo(d.store), invites: await listInvites(d.store) });
  }

  if (action === 'invite') {
    if (!info) return fail(409, 'no_login', 'Save your ESPN sign-in first.');
    const label = cleanLabel(body.label);
    if (!label) return fail(400, 'no_name', 'Add a name for the link.');
    if ((await listInvites(d.store)).length >= MAX_INVITES) {
      return fail(409, 'too_many', 'Turn off a link you no longer need first.');
    }
    const made = await createInvite(d.store, label, d.now);
    // In the FRAGMENT, which browsers never send, so opening the link does
    // not write the secret into anyone's request log.
    return reply(200, { ok: true, id: made.id, label, link: d.origin + '/join#p=' + made.pass });
  }

  if (action === 'revoke') {
    if (!(await revokeInvite(d.store, body.id))) return fail(400, 'bad_id', 'That link was not found.');
    return reply(200, { ok: true, invites: await listInvites(d.store) });
  }

  await removeEverything(d.store);
  return reply(200, { ok: true, league: null, invites: [] });
}

async function linkAction(action, body, d) {
  if (action === 'leave') return reply(200, { ok: true }, { 'Set-Cookie': clearPassCookie() });

  const raw = action === 'join' ? String(body.pass || '') : passFromRequest(d.req);
  // Not an error: every first visit without a link asks this once.
  if (!raw && action === 'session') return reply(200, { ok: false, error: 'no_link' });

  const invite = await findInvite(d.store, raw);
  if (!invite) {
    return fail(401, 'link_off', 'This Larry link is not active. Ask for a new one.',
      action === 'join' ? {} : { 'Set-Cookie': clearPassCookie() });
  }
  const info = await leagueInfo(d.store);
  if (!info) return fail(409, 'no_login', 'This link is not connected to a league yet.');

  let used;
  if (action === 'team') {
    const teamId = cleanTeamId(body.teamId);
    if (!teamId) return fail(400, 'bad_team', 'Pick a team.');
    used = await touchInvite(d.store, invite.id, { teamId, now: d.now });
  } else {
    await touchInvite(d.store, invite.id, { now: d.now });
    used = await inviteUsage(d.store, invite.id);
  }
  return reply(200, {
    ok: true,
    label: invite.label,
    leagueId: info.leagueId,
    teamId: used.teamId || 0,
    expired: info.expired,
  }, { 'Set-Cookie': passCookie(raw.trim()) });
}

// Everything it touches is injected, so tests need no network and no Blobs.
export async function handle(req, context, deps) {
  const d = Object.assign({ env: process.env, fetch, now: new Date() }, deps || {}, { req });
  const origin = req.headers.get('origin') || '';
  if (req.method !== 'POST') return fail(405, 'post_only', 'POST only');
  // A browser always sends Origin on a POST. Refusing the rest means another
  // site cannot sign a visitor in to a link of its choosing.
  if (!originAllowed(origin)) return fail(403, 'origin', 'Not allowed from here.');
  if ((deps && deps.limited ? deps.limited : limited)(callerIp(req, context), d.now.getTime())) {
    return fail(429, 'rate_limited', 'Too many tries. Wait a minute.', { 'Retry-After': '60' });
  }

  let body;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return fail(413, 'too_big', 'Too much data.');
    body = JSON.parse(text);
  } catch (e) {
    return fail(400, 'bad_json', 'Bad request.');
  }
  const action = String((body && body.action) || '');
  const isOwnerAction = OWNER_ACTIONS.indexOf(action) >= 0;
  if (!isOwnerAction && LINK_ACTIONS.indexOf(action) < 0) return fail(400, 'bad_action', 'Unknown action.');

  if (!isConfigured(d.env)) {
    if (action === 'session') return reply(200, { ok: false, error: 'no_link' });
    return fail(503, 'not_configured', 'League links are not set up on this site yet.');
  }

  try {
    d.store = d.store || defaultStore();
    d.origin = origin;
    return isOwnerAction ? await ownerAction(action, body, d) : await linkAction(action, body, d);
  } catch (e) {
    // The name only. A message could quote what was being processed.
    console.error('[league-pass] ' + action + ' failed:', (e && e.name) || 'error');
    return fail(500, 'server', 'Something went wrong. Try again.');
  }
}

export default (req, context) => handle(req, context);
