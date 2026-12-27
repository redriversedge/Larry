// netlify/functions/larry-widget.mjs
//
// GET /api/widget: the owner's matchup, today's Larry's Move and injury news
// for his own players, as one small JSON reply for the iPhone Home Screen
// widget.
//
// Why this exists. The widget runs on the phone outside the app and cannot
// carry ESPN cookies, a key or a token. Everywhere else in Larry the cookies
// stay in the browser and travel with each espn-proxy request; the widget has
// no browser. So this one function reads ESPN with cookies the OWNER puts in
// Netlify's environment variables, for ONE league:
//
//   LARRY_WIDGET_LEAGUE_ID   required; the widget is off (503) without it
//   LARRY_WIDGET_ESPN_S2     espn_s2 cookie, needed for a private league
//   LARRY_WIDGET_SWID        SWID cookie; also how the owner's team is found
//   LARRY_WIDGET_TEAM_ID     optional; the team, when there is no SWID
//   LARRY_WIDGET_SEASON      optional; seasonId, else worked out from the date
//
// Settings in the app has "Copy widget setup", which copies those lines.
//
// When the owner has saved his ESPN sign-in for league links (see
// netlify/shared/league-pass.mjs) and it is for the same league, that copy is
// used first, so reconnecting ESPN once in the app fixes the widget too. The
// environment variables stay as the fallback.
//
// Read-only and public: anyone with the address sees what the widget shows
// (both team names, the category totals, the owner's injured players and the
// last Move summary). Nothing else from the league is returned, and nothing
// here calls Claude: the Move is the one the owner last got in the app,
// saved by larry-move through netlify/shared/widget-move.mjs.

import { CATEGORY_ORDER, loadWidgetMove } from '../shared/widget-move.mjs';
import { defaultStore, isConfigured, leagueCookies } from '../shared/league-pass.mjs';

export const config = { path: '/api/widget' };

const ESPN_BASE = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/';
const NEWS_API = 'https://site.api.espn.com/apis/fantasy/v2/games/fba/news/players?limit=3&playerId=';
const VIEWS = ['mSettings', 'mTeam', 'mRoster', 'mMatchupScore', 'mScoreboard', 'mStatus'];
const ESPN_TIMEOUT_MS = 7000;
const NEWS_TIMEOUT_MS = 3000;
const CACHE_MS = 2 * 60 * 1000;
const NEWS_CACHE_MS = 20 * 60 * 1000;
const MAX_INJURIES = 6;
const APP_URL = 'https://larrybball.netlify.app/';

const STAT_ABBR = { 0: 'PTS', 1: 'BLK', 2: 'STL', 3: 'AST', 6: 'REB', 17: '3PM', 19: 'FG%', 20: 'FT%', 11: 'TO', 37: 'DD', 39: 'TD' };
const PRO_TEAMS = { 1: 'ATL', 2: 'BOS', 3: 'NOP', 4: 'CHI', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GSW', 10: 'HOU', 11: 'IND', 12: 'LAC', 13: 'LAL', 14: 'MIA', 15: 'MIL', 16: 'MIN', 17: 'BKN', 18: 'NYK', 19: 'ORL', 20: 'PHI', 21: 'PHX', 22: 'POR', 23: 'SAC', 24: 'SAS', 25: 'OKC', 26: 'UTA', 27: 'WAS', 28: 'TOR', 29: 'MEM', 30: 'CHA' };
const POSITIONS = { 1: 'PG', 2: 'SG', 3: 'SF', 4: 'PF', 5: 'C' };

// ESPN injury codes, most serious first.
const INJURY = {
  OUT: { label: 'Out', rank: 0 },
  INJURY_RESERVE: { label: 'IR', rank: 0 },
  SUSPENSION: { label: 'Suspended', rank: 1 },
  DOUBTFUL: { label: 'Doubtful', rank: 2 },
  DAY_TO_DAY: { label: 'Day-to-day', rank: 3 },
  QUESTIONABLE: { label: 'Questionable', rank: 3 },
  PROBABLE: { label: 'Probable', rank: 4 },
};

// A category counts as close when the gap is within this share of the
// larger side, or within these raw amounts (a 2-steal gap is close at any
// size). Percentages are close within a point.
const CLOSE_SHARE = 0.08;
const CLOSE_ABS = { REB: 4, AST: 3, STL: 2, BLK: 2, PTS: 10, '3PM': 3, TO: 2, DD: 1, TD: 1 };

let cached = null; // { at, key, body }
const newsCache = new Map(); // playerId -> { at, note }
const hits = new Map(); // ip -> { at, n }

function text(v, max) {
  // eslint-disable-next-line no-control-regex
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normSwid(s) {
  return String(s || '').replace(/[{}]/g, '').trim().toUpperCase();
}

// YYYY-MM-DD in Central time, the league's clock.
export function centralDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

// The calendar year the season ENDS in: Dec 2026 is season 2027.
export function seasonFor(now = new Date(), env = process.env) {
  if (/^\d{4}$/.test(String(env.LARRY_WIDGET_SEASON || ''))) return String(env.LARRY_WIDGET_SEASON);
  const [y, m] = centralDay(now).split('-').map(Number);
  return String(m >= 8 ? y + 1 : y);
}

function teamName(t) {
  if (!t) return '';
  return text(t.name || [t.location, t.nickname].filter(Boolean).join(' '), 40);
}

function liveScore(side) {
  if (!side) return null;
  const live = side.cumulativeScoreLive;
  if (live && live.scoreByStat && Object.keys(live.scoreByStat).length) return live;
  return side.cumulativeScore || null;
}

export function findMyTeam(data, env = process.env) {
  const teams = Array.isArray(data && data.teams) ? data.teams : [];
  const byId = Number(env.LARRY_WIDGET_TEAM_ID);
  if (Number.isInteger(byId) && byId > 0) return teams.find((t) => t.id === byId) || null;
  const swid = normSwid(env.LARRY_WIDGET_SWID);
  if (!swid) return null;
  return teams.find((t) => (Array.isArray(t.owners) && t.owners.some((o) => normSwid(o) === swid)) ||
    normSwid(t.primaryOwner) === swid) || null;
}

function leagueCategories(data) {
  const items = data && data.settings && data.settings.scoringSettings &&
    Array.isArray(data.settings.scoringSettings.scoringItems) ? data.settings.scoringSettings.scoringItems : [];
  const list = items.map((i) => ({ id: i.statId, abbr: STAT_ABBR[i.statId], reverse: !!i.isReverseItem || STAT_ABBR[i.statId] === 'TO' }))
    .filter((c) => c.abbr);
  const at = (a) => { const i = CATEGORY_ORDER.indexOf(a); return i < 0 ? 99 : i; };
  return list.sort((a, b) => at(a.abbr) - at(b.abbr));
}

function round(v, pct) {
  const n = Number(v) || 0;
  return pct ? Math.round(n * 1000) / 1000 : Math.round(n * 10) / 10;
}

export function isClose(abbr, me, opp) {
  const pct = abbr.indexOf('%') >= 0;
  const gap = Math.abs(me - opp);
  if (pct) return gap <= 0.01;
  if (gap <= (CLOSE_ABS[abbr] || 0)) return true;
  const big = Math.max(Math.abs(me), Math.abs(opp));
  return big > 0 && gap / big <= CLOSE_SHARE;
}

// The current matchup by category, from the owner's side.
export function buildMatchup(data, myTeam) {
  const status = (data && data.status) || {};
  const period = Number(status.currentMatchupPeriod || data.currentMatchupPeriod) || 0;
  const schedule = Array.isArray(data && data.schedule) ? data.schedule : [];
  const game = schedule.find((m) => m.matchupPeriodId === period &&
    ((m.home && m.home.teamId === myTeam.id) || (m.away && m.away.teamId === myTeam.id)));
  if (!game) return null;
  const home = game.home && game.home.teamId === myTeam.id;
  const mine = home ? game.home : game.away;
  const theirs = home ? game.away : game.home;
  const oppTeam = theirs ? (data.teams || []).find((t) => t.id === theirs.teamId) : null;
  const myStats = (liveScore(mine) || {}).scoreByStat || {};
  const oppStats = (liveScore(theirs) || {}).scoreByStat || {};
  let wins = 0; let losses = 0; let ties = 0;
  const cats = leagueCategories(data).map((c) => {
    const pct = c.abbr.indexOf('%') >= 0;
    const me = round(myStats[String(c.id)] ? myStats[String(c.id)].score : 0, pct);
    const opp = round(oppStats[String(c.id)] ? oppStats[String(c.id)].score : 0, pct);
    let leader = 'tie';
    if (me !== opp) leader = (c.reverse ? me < opp : me > opp) ? 'me' : 'opp';
    if (leader === 'me') wins++; else if (leader === 'opp') losses++; else ties++;
    return { cat: c.abbr, me, opp, leader, close: isClose(c.abbr, me, opp) };
  });
  return {
    period,
    opponent: oppTeam ? { name: teamName(oppTeam), abbrev: text(oppTeam.abbrev, 6) } : null,
    wins, losses, ties,
    cats,
  };
}

function injuryOf(player) {
  const code = String(player.injuryStatus || '').toUpperCase();
  if (INJURY[code]) return { code, ...INJURY[code] };
  if (player.injured) return { code: 'INJURED', label: 'Injured', rank: 2 };
  return null;
}

// The owner's players with an injury status, most serious first.
export function buildInjuries(myTeam) {
  const entries = myTeam && myTeam.roster && Array.isArray(myTeam.roster.entries) ? myTeam.roster.entries : [];
  return entries.map((e) => {
    const p = e && e.playerPoolEntry && e.playerPoolEntry.player;
    if (!p) return null;
    const inj = injuryOf(p);
    if (!inj) return null;
    return {
      id: p.id,
      name: text(p.fullName, 40),
      pos: POSITIONS[p.defaultPositionId] || '',
      team: PRO_TEAMS[p.proTeamId] || '',
      status: inj.code,
      label: inj.label,
      onIR: e.lineupSlotId === 13,
      rank: inj.rank,
    };
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).slice(0, MAX_INJURIES);
}

async function getJson(url, headers, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers, signal: ctrl.signal });
    if (!r.ok) { const err = new Error('status ' + r.status); err.status = r.status; throw err; }
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

// The latest news line for one player, or '' when there is none.
async function newsFor(playerId, now) {
  const hit = newsCache.get(playerId);
  if (hit && now - hit.at < NEWS_CACHE_MS) return hit.note;
  let note = { text: '', published: '' };
  try {
    const data = await getJson(NEWS_API + encodeURIComponent(playerId), { Accept: 'application/json' }, NEWS_TIMEOUT_MS);
    const item = ((data && data.feed) || []).find((n) => n && n.headline);
    if (item) note = { text: text(item.headline, 140), published: text(item.published || item.lastModified, 30) };
  } catch (e) {
    note = { text: '', published: '' };
  }
  newsCache.set(playerId, { at: now, note });
  return note;
}

function rateLimited(ip, now) {
  const h = hits.get(ip);
  if (!h || now - h.at > 60000) { hits.set(ip, { at: now, n: 1 }); return false; }
  h.n++;
  return h.n > 30;
}

export async function buildWidget(env = process.env, now = new Date(), deps = {}) {
  const leagueId = text(env.LARRY_WIDGET_LEAGUE_ID, 20);
  const season = seasonFor(now, env);
  const url = ESPN_BASE + season + '/segments/0/leagues/' + encodeURIComponent(leagueId) + '?' +
    VIEWS.map((v) => 'view=' + v).join('&');
  const headers = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' };
  if (env.LARRY_WIDGET_ESPN_S2 && env.LARRY_WIDGET_SWID) {
    headers.Cookie = 'espn_s2=' + String(env.LARRY_WIDGET_ESPN_S2).trim() + '; SWID=' + String(env.LARRY_WIDGET_SWID).trim();
  }
  const data = await (deps.espn || getJson)(url, headers, ESPN_TIMEOUT_MS);
  const me = findMyTeam(data, env);
  if (!me) return { status: 404, body: { ok: false, error: 'team_not_found', message: 'Your team was not found. Check LARRY_WIDGET_SWID or LARRY_WIDGET_TEAM_ID.' } };

  const injuries = buildInjuries(me);
  const notes = await Promise.all(injuries.map((p) => (deps.news || newsFor)(p.id, now.getTime())));
  injuries.forEach((p, i) => { p.note = notes[i].text; p.noteDate = notes[i].published; delete p.rank; delete p.id; });

  const stored = await (deps.loadMove || loadWidgetMove)(leagueId, me.id);
  const today = centralDay(now);
  const move = stored && stored.planDate && stored.planDate >= today ? {
    headline: text(stored.headline, 160),
    action: text(stored.action, 200),
    reason: text(stored.reason, 300),
    type: text(stored.type, 16),
    cat: stored.cat ? text(stored.cat, 8) : null,
    noMove: !!stored.noMove,
    planDate: stored.planDate,
    planDay: text(stored.planDay, 12),
    forToday: stored.planDate === today,
    savedAt: text(stored.savedAt, 30),
  } : null;

  const rec = me.record && me.record.overall ? me.record.overall : {};
  return {
    status: 200,
    body: {
      ok: true,
      asOf: now.toISOString(),
      today,
      team: { name: teamName(me), abbrev: text(me.abbrev, 6), record: { wins: rec.wins || 0, losses: rec.losses || 0, ties: rec.ties || 0 } },
      matchup: buildMatchup(data, me),
      move,
      injuries,
      appUrl: APP_URL,
    },
  };
}

// The environment to read ESPN with: the saved sign-in when there is one for
// this league, or null when there is not. Never throws, because the widget
// worked before league links existed and has to keep working without them.
export async function savedLoginEnv(env = process.env, store) {
  if (!isConfigured(env)) return null;
  try {
    const saved = await leagueCookies(env, store || defaultStore());
    if (!saved || saved.leagueId !== text(env.LARRY_WIDGET_LEAGUE_ID, 20)) return null;
    return Object.assign({}, env, { LARRY_WIDGET_ESPN_S2: saved.espnS2, LARRY_WIDGET_SWID: saved.swid });
  } catch (e) {
    console.warn('[larry-widget] saved sign-in skipped:', (e && e.name) || 'error');
    return null;
  }
}

// Saved sign-in first, environment variables if there is none or it fails.
export async function readWidget(env = process.env, now = new Date(), deps = {}) {
  const saved = await savedLoginEnv(env, deps.store);
  if (saved) {
    try {
      const out = await buildWidget(saved, now, deps);
      if (out.status === 200) return out;
    } catch (e) {
      if (!e || (e.status !== 401 && e.status !== 403)) throw e;
    }
  }
  return buildWidget(env, now, deps);
}

export default async (req, context) => {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const json = (status, body, extra) => new Response(JSON.stringify(body), { status, headers: Object.assign({}, headers, extra || {}) });
  if (req.method !== 'GET') return json(405, { ok: false, error: 'GET only' });

  if (!process.env.LARRY_WIDGET_LEAGUE_ID) {
    return json(503, { ok: false, error: 'not_configured', message: 'The widget is not set up. Add the LARRY_WIDGET_ variables in Netlify.' });
  }
  const now = Date.now();
  const ip = req.headers.get('x-nf-client-connection-ip') || (context && context.ip) || 'unknown';
  if (rateLimited(ip, now)) return json(429, { ok: false, error: 'rate_limited' }, { 'Retry-After': '60' });

  if (cached && now - cached.at < CACHE_MS) return json(200, cached.body);
  try {
    const out = await readWidget(process.env, new Date(now));
    if (out.status === 200) cached = { at: now, body: out.body };
    return json(out.status, out.body);
  } catch (e) {
    const status = e && e.status;
    console.error('[larry-widget] ESPN read failed:', status || (e && e.name) || 'error');
    if (status === 401 || status === 403) {
      return json(502, { ok: false, error: 'espn_auth', message: 'ESPN sign-in for the widget has expired. Reconnect ESPN in Larry, or update LARRY_WIDGET_ESPN_S2 and LARRY_WIDGET_SWID.' });
    }
    return json(502, { ok: false, error: 'espn_unavailable', message: 'ESPN did not answer.' });
  }
};

export const _internal = { buildWidget, readWidget, savedLoginEnv, buildMatchup, buildInjuries, findMyTeam, isClose, seasonFor, centralDay };
