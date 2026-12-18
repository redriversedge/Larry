// netlify/shared/widget-move.mjs
//
// Hand-off between Larry's Move and the iPhone widget.
//
// The widget cannot call Larry's Move: a Move needs the whole app state (the
// roster, the engines, the free agents), which only the browser has, and it
// costs a Claude call. So the widget shows the LAST Move the owner got in the
// app. larry-move saves each validated answer here, and larry-widget reads it
// back. No Claude call ever happens on a widget refresh.
//
// Only the league named in LARRY_WIDGET_LEAGUE_ID is saved, so the store
// holds at most one small record per team in that league and nothing for any
// other league that uses Larry. The record is a summary of the card the
// owner already saw: no roster, no free agents, no prompt.
//
// Fails quietly. A widget that misses one Move must never break the Move.

import { getStore } from '@netlify/blobs';

const STORE_NAME = 'larry-widget';

// League order, then anything else the league scores.
export const CATEGORY_ORDER = ['REB', 'AST', 'STL', 'BLK', 'PTS', '3PM', 'FG%', 'FT%', 'TO', 'DD', 'TD'];

// Words that name a category in a Move's text.
const CATEGORY_WORDS = {
  REB: /\b(reb|rebs|rebounds?|boards?)\b/i,
  AST: /\b(ast|assists?|dimes)\b/i,
  STL: /\b(stl|steals?)\b/i,
  BLK: /\b(blk|blocks?)\b/i,
  PTS: /\b(pts|points?|scoring)\b/i,
  '3PM': /\b(3pm|threes|3-pointers?)\b/i,
  'FG%': /\bfg%/i,
  'FT%': /\bft%/i,
  TO: /\bturnovers?\b/i,
};

function text(v, max) {
  // eslint-disable-next-line no-control-regex
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cats(list) {
  return Array.isArray(list) ? list.map((c) => text(c, 8).toUpperCase()).filter(Boolean) : [];
}

function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// The one category this Move is about: a close category that the action's
// own words name, else the first close one it names anywhere, else the first
// close category, else a losing one the words name. Null when nothing fits;
// the widget then shows the Move without a category.
export function swingCategory(move) {
  if (!move || typeof move !== 'object') return null;
  const read = move.matchupRead && typeof move.matchupRead === 'object' ? move.matchupRead : {};
  const close = cats(read.close);
  const losing = cats(read.losing);
  const first = Array.isArray(move.actions) && move.actions[0] ? move.actions[0] : {};
  const actionWords = [first.action, first.reason].map((s) => text(s, 600)).join(' ');
  const allWords = [move.headline, actionWords, read.summary].map((s) => text(s, 600)).join(' ');
  const named = (cat, words) => (CATEGORY_WORDS[cat] ? CATEGORY_WORDS[cat].test(words) : words.toUpperCase().indexOf(cat) >= 0);
  return close.find((c) => named(c, actionWords)) ||
    close.find((c) => named(c, allWords)) ||
    close[0] ||
    losing.find((c) => named(c, allWords)) ||
    null;
}

// What the widget keeps of a Move.
export function summarizeMove(move, body, now = new Date()) {
  const timing = body && body.timing && typeof body.timing === 'object' ? body.timing : {};
  const first = Array.isArray(move.actions) && move.actions[0] ? move.actions[0] : null;
  return {
    savedAt: now.toISOString(),
    planDate: isDate(timing.planDate) ? timing.planDate : (isDate(body && body.today) ? body.today : ''),
    planDay: text(timing.planDay, 12),
    nextMatchup: !!timing.planIsNextMatchup,
    matchupPeriod: Number(body && body.matchup && body.matchup.period) || 0,
    headline: text(move.headline, 160),
    noMove: !!move.noMove,
    action: first ? text(first.action, 200) : '',
    reason: first ? text(first.reason, 300) : '',
    type: first ? text(first.type, 16) : '',
    cat: swingCategory(move),
    confidence: text(move.confidence, 8),
  };
}

// The owner a Move came from, when it is the widget's league. Null otherwise.
export function widgetOwner(body, env = process.env) {
  const league = text(env.LARRY_WIDGET_LEAGUE_ID, 20);
  if (!league) return null;
  const o = body && body.widgetOwner && typeof body.widgetOwner === 'object' ? body.widgetOwner : null;
  if (!o || text(o.leagueId, 20) !== league) return null;
  const teamId = Number(o.teamId);
  if (!Number.isInteger(teamId) || teamId < 1 || teamId > 50) return null;
  return { leagueId: league, teamId };
}

export function moveKey(leagueId, teamId) {
  return 'move/' + leagueId + '/' + teamId;
}

function defaultStore() {
  return getStore({ name: STORE_NAME, consistency: 'strong' });
}

// Called by larry-move after a validated answer. Resolves true when saved.
export async function saveWidgetMove(body, move, { store, env, now } = {}) {
  const owner = widgetOwner(body, env || process.env);
  if (!owner || !move) return false;
  try {
    const s = store || defaultStore();
    await s.setJSON(moveKey(owner.leagueId, owner.teamId), summarizeMove(move, body, now));
    return true;
  } catch (err) {
    console.warn('[widget-move] not saved: ' + (err && err.message ? err.message : err));
    return false;
  }
}

// Called by larry-widget. Null when there is none or Blobs is unreachable.
export async function loadWidgetMove(leagueId, teamId, { store } = {}) {
  try {
    const s = store || defaultStore();
    const rec = await s.get(moveKey(leagueId, teamId), { type: 'json' });
    return rec && typeof rec === 'object' ? rec : null;
  } catch (err) {
    console.warn('[widget-move] not read: ' + (err && err.message ? err.message : err));
    return null;
  }
}
