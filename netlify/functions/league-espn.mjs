// netlify/functions/league-espn.mjs
//
// GET /api/league-espn: the ESPN reads for someone who opened Larry from a
// league link. The link's cookie says who they are; the owner's saved ESPN
// sign-in is added here and never leaves the server.
//
// Separate from espn-proxy.js on purpose. That one serves everybody who
// pastes their own cookies, and it is unchanged.
//
// A link reaches exactly this much:
//   - the ONE saved league, whatever the request says
//   - the views on VIEWS, which are the ones the app reads. The request goes
//     out as the OWNER, so an open list could hand a rival his pending
//     claims and trade offers.
//   - GET, against ESPN's read-only host

import {
  callerIp, defaultStore, findInvite, isConfigured, leagueCookies, makeLimiter, markExpired,
  passFromRequest, touchInvite,
} from '../shared/league-pass.mjs';
import { currentSeason, readLeague } from '../shared/espn-league.mjs';

export const config = { path: '/api/league-espn' };

// Keep to what js/espn.js asks for. tests/functions/leagueEspn.test.ts reads
// that file and fails if the app starts using a view that is not here.
export const VIEWS = [
  'mTeam', 'mRoster', 'mMatchup', 'mMatchupScore', 'mSettings', 'mSchedule',
  'mScoreboard', 'mStatus', 'mNav', 'mDraftDetail', 'kona_player_info',
];
// Belt and braces: top-level fields that belong to the signed-in manager.
const PRIVATE_FIELDS = ['pendingTransactions', 'transactions', 'communication', 'topics'];
const MAX_FILTER = 4000;

const limitedByIp = makeLimiter(240);
const limitedByLink = makeLimiter(120);

function fail(status, reason, message, extra) {
  return new Response(JSON.stringify({ error: message, reason }), {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      // The app reads this to choose between "ask for a reconnect" and "this
      // link was turned off" without consuming the body.
      'x-larry-reason': reason,
    }, extra || {}),
  });
}

function stripPrivate(text) {
  const data = JSON.parse(text);
  PRIVATE_FIELDS.forEach((f) => { delete data[f]; });
  return JSON.stringify(data);
}

export async function handle(req, context, deps) {
  const d = Object.assign({ env: process.env, fetch, now: new Date() }, deps || {});
  if (req.method !== 'GET') return fail(405, 'get_only', 'GET only');
  if (!isConfigured(d.env)) return fail(503, 'not_configured', 'League links are not set up.');
  const at = d.now.getTime();
  if (limitedByIp(callerIp(req, context), at)) {
    return fail(429, 'rate_limited', 'Too many requests.', { 'Retry-After': '60' });
  }

  const query = new URL(req.url).searchParams;
  const views = query.getAll('view');
  if (!views.length || views.length > VIEWS.length || !views.every((v) => VIEWS.indexOf(v) >= 0)) {
    return fail(400, 'view', 'view not permitted');
  }
  const season = req.headers.get('x-espn-season') || '';
  if (!/^\d{4}$/.test(season)) return fail(400, 'season', 'Missing or invalid x-espn-season');
  const params = {};
  if (query.has('scoringPeriodId')) {
    const period = query.get('scoringPeriodId') || '';
    if (!/^\d{1,4}$/.test(period)) return fail(400, 'period', 'invalid scoringPeriodId');
    params.scoringPeriodId = period;
  }
  let filter = '';
  const rawFilter = req.headers.get('x-fantasy-filter') || '';
  if (rawFilter) {
    try {
      if (rawFilter.length > MAX_FILTER) throw new Error('long');
      filter = JSON.stringify(JSON.parse(rawFilter));
    } catch (e) {
      return fail(400, 'filter', 'invalid x-fantasy-filter');
    }
  }

  try {
    const store = d.store || defaultStore();
    const invite = await findInvite(store, passFromRequest(req));
    if (!invite) return fail(401, 'link-off', 'This Larry link is not active.');
    if (limitedByLink(invite.id, at)) {
      return fail(429, 'rate_limited', 'Too many requests.', { 'Retry-After': '60' });
    }
    const league = await leagueCookies(d.env, store);
    if (!league) return fail(401, 'link-off', 'This Larry link is not connected to a league.');

    const out = await readLeague({
      leagueId: league.leagueId, season, views, params, filter, cookies: league,
    }, d.fetch);

    // Only the current season says anything about the sign-in: ESPN can also
    // refuse an old season the owner was not part of.
    if ((out.status === 401 || out.status === 403) && season === currentSeason(d.now)) {
      await markExpired(store, league.savedAt, d.now);
      return fail(401, 'login-expired', 'The league connection needs a refresh.');
    }
    if (out.status !== 200) {
      const status = out.status === 401 ? 403 : (out.status >= 400 ? out.status : 502);
      return fail(status, 'espn', 'ESPN returned ' + (out.status || 'nothing'));
    }
    // Only a note of when the link was last used; never worth failing a read.
    try { await touchInvite(store, invite.id, { now: d.now }); } catch (e) { /* skipped */ }
    return new Response(stripPrivate(out.body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        // One person's league data must not be served to another from a cache.
        'Cache-Control': 'private, no-store',
        Vary: 'Cookie',
      },
    });
  } catch (e) {
    console.error('[league-espn] failed:', (e && e.name) || 'error');
    return fail(500, 'server', 'Something went wrong.');
  }
}

export default (req, context) => handle(req, context);
