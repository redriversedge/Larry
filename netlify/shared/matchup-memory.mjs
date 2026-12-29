// netlify/shared/matchup-memory.mjs
//
// Larry's memory of one matchup, on the server side. Two jobs:
//
// 1. Turning the client's memory (js/matchup-memory.js) into prompt lines for
//    Larry's Move, the Game Plan and chat, and making sure a change of plan
//    always arrives with its reason. How the advice is worked out is not
//    touched here: the model still decides, this makes it square the answer
//    with what it said before.
// 2. Checking and merging the records that /api/matchup-memory stores so a
//    second device sees the same advice.
//
// Everything in a memory came from a browser and quotes player names, so it
// is cleaned like any other field and only ever printed inside <data>.

const MAX_ADVICE = 5;
const MAX_CHANGED = 10;
// The same bar the client uses for "this category moved".
const WIN_SHIFT = 15;

function text(value, max) {
  return String(value === null || value === undefined ? '' : value)
    .replace(new RegExp('[\\u0000-\\u001F\\u007F\\u2028\\u2029<>]', 'g'), ' ')
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\u2013/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function catList(v, max) {
  const out = [];
  (Array.isArray(v) ? v : []).forEach((x) => {
    const m = /^\s*([A-Za-z0-9%]{2,4})\b/.exec(String(x || ''));
    const c = m ? m[1].toUpperCase() : '';
    if (c && out.indexOf(c) < 0) out.push(c);
  });
  return out.slice(0, max || 9);
}

function pct(win, cat) {
  const n = win && typeof win === 'object' ? win[cat] : undefined;
  return typeof n === 'number' && isFinite(n) ? Math.round(n) : null;
}

function advice(mem) {
  return mem && typeof mem === 'object' && Array.isArray(mem.advice)
    ? mem.advice.filter((e) => e && typeof e === 'object').slice(-MAX_ADVICE) : [];
}

function changed(mem) {
  return (mem && Array.isArray(mem.changed) ? mem.changed : []).slice(0, MAX_CHANGED).map((s) => text(s, 160)).filter(Boolean);
}

// Data lines for the prompt. Empty when nothing has been said yet.
export function memoryLines(mem) {
  const list = advice(mem);
  if (!list.length) return [];
  const lines = ['EARLIER ADVICE THIS MATCHUP (yours, oldest first):'];
  list.forEach((e) => {
    const withPct = (cats) => catList(cats).map((c) => c + (pct(e.win, c) === null ? '' : ' ' + pct(e.win, c) + '%')).join(', ');
    const going = withPct(e.goingFor);
    const letting = withPct(e.lettingGo);
    const did = (Array.isArray(e.did) ? e.did : []).slice(0, 3).map((s) => text(s, 120)).filter(Boolean).join('; ');
    lines.push('  ' + text(e.when, 24) + ', ' + (e.from === 'plan' ? 'Game Plan' : "Larry's Move") + ': ' + text(e.headline, 200) +
      (going ? ' | going for ' + going : '') +
      (letting ? ' | letting go ' + letting : '') +
      (did ? ' | told them to: ' + did : '') +
      (e.pivot ? ' | changed plan then to: ' + text(e.pivot, 160) : ''));
  });
  const since = changed(mem);
  lines.push('WHAT CHANGED SINCE THE LAST ADVICE: ' + (since.length ? since.join(' ') : 'nothing that matters.'));
  if (mem.gamesOn === true) lines.push('GAMES ARE STILL BEING PLAYED: win % leaves out what tonight\'s players have yet to add, so it reads low or high until they finish.');
  return lines;
}

// A memory for chat is capped here. The Move and Game Plan come first, so what
// gets cut is the oldest of the earlier advice.
const CHAT_CHARS = 6000;

function pivotText(p) {
  if (!p || typeof p !== 'object' || !p.now) return '';
  return 'before: ' + text(p.before, 200) + ' | what changed: ' + text(p.changed, 240) + ' | now: ' + text(p.now, 200);
}

function sinceText(list) {
  const s = changed({ changed: list });
  return '  CHANGED SINCE THEN: ' + (s.length ? s.join(' ') : 'nothing that matters, so it still stands.');
}

function moveLines(title, m) {
  const lines = [title + ' (given ' + text(m.given, 24) + ', for ' + text(m.day, 12) + '): ' + text(m.headline, 200)];
  (Array.isArray(m.actions) ? m.actions : []).slice(0, 3).forEach((a) => {
    if (!a || typeof a !== 'object') return;
    lines.push('  - ' + text(a.action, 200) + ' | why: ' + (text(a.reason, 300) || 'no reason given') +
      (a.detail ? ' ' + text(a.detail, 320) : '') + (a.games ? ' | ' + text(a.games, 200) : ''));
  });
  const going = catList(m.goingFor);
  if (going.length) lines.push('  going for: ' + going.join(', '));
  if (m.read) lines.push('  how the matchup looked: ' + text(m.read, 300));
  const notes = (v) => (Array.isArray(v) ? v : []).slice(0, 2).map((s) => text(s, 160)).filter(Boolean).join('; ');
  if (notes(m.risks)) lines.push('  risks: ' + notes(m.risks));
  if (notes(m.wouldChangeIf)) lines.push('  would change if: ' + notes(m.wouldChangeIf));
  if (pivotText(m.pivot)) lines.push('  CHANGE OF PLAN, ' + pivotText(m.pivot));
  lines.push(sinceText(m.since));
  return lines;
}

function planLines(p) {
  const lines = ['GAME PLAN (Matchup tab, written ' + text(p.given, 24) + '): ' + text(p.headline, 220)];
  (Array.isArray(p.categories) ? p.categories : []).slice(0, 9).forEach((c) => {
    if (c && c.cat) lines.push('  ' + text(c.cat, 4) + ': ' + text(c.label, 16) + (c.note ? ' | why: ' + text(c.note, 160) : ''));
  });
  (Array.isArray(p.steps) ? p.steps : []).slice(0, 6).forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const need = catList(s.needCats, 5).join('/');
    lines.push('  pickup step ' + text(s.when, 20) + ': ' + text(s.title, 120) + ' [' + text(s.status, 10) + ']' +
      (need ? ' for ' + need : '') + (s.detail ? ' | ' + text(s.detail, 240) : '') + (s.waitNote ? ' | ' + text(s.waitNote, 160) : ''));
  });
  [p.gamesNote, p.categoriesNote].forEach((n) => { if (n) lines.push('  ' + text(n, 260)); });
  if (pivotText(p.pivot)) lines.push('  CHANGE OF PLAN, ' + pivotText(p.pivot));
  lines.push(sinceText(p.since));
  return lines;
}

// What chat is told: the Move and Game Plan on screen with the reasons they
// gave, then the advice before them. Nothing for a client too old to send it.
//   planHeadline  set when a plan is on screen that predates the memory
export function chatLines(mem, planHeadline) {
  if (!mem || typeof mem !== 'object') return [];
  let lines = [];
  if (mem.nextMove) lines = lines.concat(moveLines("LARRY'S MOVE FOR THE NEXT MATCHUP (Roster tab)", mem.nextMove));
  lines = lines.concat(mem.move ? moveLines("LARRY'S MOVE (Roster tab)", mem.move)
    : ["LARRY'S MOVE: not run yet for this matchup."]);
  if (mem.plan) lines = lines.concat(planLines(mem.plan));
  else if (!planHeadline) lines.push('GAME PLAN: not written yet for this matchup.');

  let left = CHAT_CHARS - lines.join('\n').length;
  const kept = [];
  (Array.isArray(mem.earlier) ? mem.earlier : []).slice(-6).reverse().forEach((e) => {
    if (!e || typeof e !== 'object') return;
    const cats = (v) => catList(v).map((c) => c + (pct(e.win, c) === null ? '' : ' ' + pct(e.win, c) + '%')).join(', ');
    const why = Array.isArray(e.why) ? e.why : [];
    const did = (Array.isArray(e.did) ? e.did : []).slice(0, 3)
      .map((s, i) => text(s, 120) + (why[i] ? ' (why: ' + text(why[i], 200) + ')' : '')).filter(Boolean).join('; ');
    const line = '  ' + text(e.when, 24) + ', ' + (e.from === 'plan' ? 'Game Plan' : "Larry's Move") + ': ' + text(e.headline, 200) +
      (cats(e.goingFor) ? ' | going for ' + cats(e.goingFor) : '') + (cats(e.lettingGo) ? ' | letting go ' + cats(e.lettingGo) : '') +
      (did ? ' | told them to: ' + did : '') + (pivotText(e.pivot) ? ' | change of plan, ' + pivotText(e.pivot) : '');
    left -= line.length;
    if (left > 0) kept.unshift(line);
  });
  if (kept.length) lines.push('EARLIER ADVICE THIS MATCHUP (oldest first; % is the chance to win it then):', ...kept);
  if (mem.gamesOn === true) lines.push('GAMES ARE STILL BEING PLAYED: win % leaves out what tonight\'s players have yet to add, so it reads low or high until they finish.');
  return lines;
}

// Added to the Move and Game Plan prompts when there is earlier advice.
export const MEMORY_RULES = `YOUR EARLIER ADVICE. You already said what is listed under EARLIER ADVICE THIS MATCHUP, and this manager remembers it. Work out the advice exactly as you normally would, then square it with what you said:
- Build on it. If nothing under WHAT CHANGED and nothing in the numbers supports a switch, stay with the same categories and players.
- When the advice does depart from what you said (a category you were going for is no longer a target, one you let go is worth chasing again, or a move you recommended no longer fits), fill in pivot: what you said before and when, what changed, and what to do now. Adapt whenever the facts call for it; never switch without saying so.
- Do not switch over a category's win % alone while GAMES ARE STILL BEING PLAYED.
- Leave pivot out when you are not switching. A new day's lineup or the next planned pickup is not a switch.`;

export const PIVOT_SCHEMA = {
  type: 'object',
  description: 'Only when this departs from EARLIER ADVICE THIS MATCHUP. Leave out otherwise.',
  properties: {
    before: { type: 'string', description: 'What you said before, and when. One short sentence.' },
    changed: { type: 'string', description: 'The fact that changed, from the data. One short sentence.' },
    now: { type: 'string', description: 'What to do instead. One short sentence.' },
  },
  required: ['before', 'changed', 'now'],
};

export const GOING_FOR_SCHEMA = {
  type: 'array',
  items: { type: 'string' },
  description: 'The categories this advice is trying to win, abbreviations only, most important first.',
};

function cleanPivot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const p = { before: text(raw.before, 200), changed: text(raw.changed, 240), now: text(raw.now, 200) };
  return p.changed && p.now ? p : null;
}

function join(list) {
  return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
}

// Checks an answer against the memory. The prompt asks for a pivot when the
// plan changes; this makes it true.
//   goingFor   what the new advice is trying to win
//   lettingGo  what it gives up on (Game Plan only)
//   win(cat)   the win % now, or null
//   raw        the model's own pivot
// Returns { goingFor, pivot }.
//  - No earlier advice: nothing to pivot from.
//  - The model explained itself: its words are used.
//  - It dropped a category without a word and the numbers support that: the
//    explanation is written here from the same numbers.
//  - It dropped one without a word and nothing supports it: the category
//    stays on the list, so tomorrow's advice still knows about it.
export function reconcile({ mem, goingFor, lettingGo, win, raw }) {
  const going = catList(goingFor);
  const letting = catList(lettingGo);
  const list = advice(mem);
  if (!list.length) return { goingFor: going, pivot: null };
  const own = cleanPivot(raw);
  if (own || !going.length) return { goingFor: going, pivot: own };

  const last = list.slice().reverse().find((e) => catList(e.goingFor).length);
  if (!last) return { goingFor: going, pivot: null };
  const before = catList(last.goingFor);
  const gaveUp = catList(last.lettingGo);
  const moved = (c) => {
    const was = pct(last.win, c), is = win(c);
    return was !== null && is !== null && mem.gamesOn !== true && Math.abs(is - was) >= WIN_SHIFT;
  };
  const dropped = before.filter((c) => going.indexOf(c) < 0 && (moved(c) || letting.indexOf(c) >= 0));
  const back = gaveUp.filter((c) => going.indexOf(c) >= 0);
  const kept = before.filter((c) => going.indexOf(c) < 0 && dropped.indexOf(c) < 0 && !Array.isArray(lettingGo));
  const all = going.concat(kept);
  if (!dropped.length && !back.length) return { goingFor: all, pivot: null };

  const numbers = dropped.concat(back).map((c) => {
    const was = pct(last.win, c), is = win(c);
    if (is === null) return '';
    return was === null ? c + ' is now at ' + is + '% to win.' : c + ' went from ' + was + '% to ' + is + '% to win.';
  }).filter(Boolean);
  // The numbers already say it, so skip the client's copy of the same fact.
  const events = changed(mem).filter((s) => !/^(That advice was for|Your chance to win)/.test(s)).slice(0, 2);
  const ahead = dropped.filter((c) => win(c) !== null && win(c) >= 70);
  const lost = dropped.filter((c) => ahead.indexOf(c) < 0);
  return {
    goingFor: all,
    pivot: {
      before: text(text(last.when, 24) + ': go for ' + join(before) + '.', 200),
      changed: text(events.concat(numbers).join(' ') || 'The matchup has moved since then.', 240),
      now: text('Go for ' + join(all) + '.' +
        (lost.length ? ' Stop chasing ' + join(lost) + '.' : '') +
        (ahead.length ? ' ' + join(ahead) + (ahead.length > 1 ? ' look' : ' looks') + ' safe.' : ''), 200),
    },
  };
}

// ---------- stored records ----------

export const MAX_LOG = 12;
const MAX_RECORD_CHARS = 60 * 1024;

function isoTime(v) {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) ? v : '';
}

function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }

// Keeps only the fields the app writes. The contents go back to the same
// person's browser, which escapes everything it draws.
export function cleanRecord(raw) {
  if (!obj(raw) || raw.v !== 1 || !Array.isArray(raw.log)) return null;
  if (JSON.stringify(raw).length > MAX_RECORD_CHARS) return null;
  const move = obj(raw.move), plan = obj(raw.plan), calls = obj(raw.calls);
  return {
    v: 1,
    at: isoTime(raw.at),
    log: raw.log.filter((e) => obj(e) && isoTime(e.at) && typeof e.id === 'string' && e.id.length < 60).slice(-MAX_LOG),
    move: move && isoTime(move.at) && obj(move.result) && obj(move.facts) ? move : null,
    plan: plan && isoTime(plan.generatedAt) && obj(plan.plan) ? plan : null,
    calls: calls && isoTime(calls.at) && Array.isArray(calls.list) ? { at: calls.at, list: calls.list.slice(-6) } : null,
  };
}

function later(a, b, field) {
  if (!a) return b;
  if (!b) return a;
  return b[field] > a[field] ? b : a;
}

// Two devices' copies of one matchup. All the advice is kept; for the latest
// Move, Game Plan and calls, the newer one wins.
export function mergeRecords(a, b) {
  if (!a) return b;
  if (!b) return a;
  const seen = new Set();
  return {
    v: 1,
    at: a.at > b.at ? a.at : b.at,
    log: a.log.concat(b.log).filter((e) => !seen.has(e.id) && seen.add(e.id))
      .sort((x, y) => x.at.localeCompare(y.at)).slice(-MAX_LOG),
    move: later(a.move, b.move, 'at'),
    plan: later(a.plan, b.plan, 'generatedAt'),
    calls: later(a.calls, b.calls, 'at'),
  };
}
