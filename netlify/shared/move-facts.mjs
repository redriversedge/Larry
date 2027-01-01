// netlify/shared/move-facts.mjs
//
// Checks what a Larry's Move says against the real NBA schedule.
//
// On Dec 29 2026 Move told the owner to drop a player because he "has no
// game today or tomorrow". His line in the prompt listed a game the next
// day. The model had the days and misread them, and nothing compared the
// sentence with the schedule. This does: it finds statements about when a
// named player plays or how many games he has left, and says which ones the
// schedule contradicts.
//
// It only flags what it can prove. A sentence it cannot tie to one player,
// or a day outside the dates the app sent, is left alone. The games line on
// the card (gamesLeft) is written here from the same schedule, so the real
// days are always on screen whatever the model wrote.
//
// It also finds sentences that count a player who is out as starting or
// playing (injuredClaims): on Dec 31 2026 a Move said nine players were
// "already starting", and two of them were out.
//
// ctx.schedule comes from larryMoveSchedule() in js/larry-move.js:
//   { from, to, start, end, planFrom, planTo, teams: { TOR: ["2026-12-30", ...] } }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NUMBERS = { no: 0, zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

export function addDays(date, n) {
  const p = date.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

function weekday(date) {
  const p = date.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
}

// "Wed 12/30", the same label the client uses (shortDayLabel in core.js).
export function dayLabel(date) {
  if (!DATE.test(String(date || ''))) return '';
  const p = date.split('-').map(Number);
  return WEEKDAYS[weekday(date)] + ' ' + p[1] + '/' + p[2];
}

// Same length as the input, so positions carry over: accents off only.
function fold(s) {
  return Array.from(String(s || '')).map((ch) => ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '') || ch).join('');
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function lastName(name) {
  const parts = fold(name).replace(/\s+(Jr|Sr|II|III|IV)\.?$/, '').split(' ');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function list(v) { return Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []; }

// Every player this request knows, with his NBA team. The payload first,
// then whatever the app answered in the tool rounds, because Larry can
// recommend a free agent he looked up.
export function moveFacts(ctx, toolTurns) {
  const c = ctx && typeof ctx === 'object' ? ctx : {};
  const s = c.schedule && typeof c.schedule === 'object' ? c.schedule : null;
  const teams = s && s.teams && typeof s.teams === 'object' ? s.teams : {};
  const today = DATE.test(String(c.today || '')) ? c.today : '';
  const usable = !!(s && today && DATE.test(String(s.from)) && DATE.test(String(s.to)));
  const players = new Map();
  const add = (p, extra) => {
    if (!p || typeof p.name !== 'string' || p.name.trim().length < 4) return;
    const key = fold(p.name).toLowerCase().trim();
    const team = String(p.team || p.nbaTeam || '').toUpperCase();
    const had = players.get(key);
    if (had) { if (!had.team && team) had.team = team; return; }
    players.set(key, Object.assign({ name: p.name.trim(), team: team, status: '', mine: false }, extra));
  };
  list(c.myRoster).forEach((p) => add(p, { mine: true, status: String(p.injury || p.rawInjury || '') }));
  list(c.freeAgents).forEach((p) => add(p, { status: String(p.injury || p.rawInjury || '') }));
  const plan = c.plan && typeof c.plan === 'object' ? c.plan : {};
  list(plan.pickupCandidates).forEach((p) => add(p));
  list(c.oppRoster).forEach((p) => add(p, { status: String(p.injury || '') }));
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 5) return;
    if (Array.isArray(v)) { v.slice(0, 60).forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v.name === 'string' && Object.prototype.hasOwnProperty.call(teams, String(v.team || v.nbaTeam || '').toUpperCase())) {
      add(v, { status: String(v.status || '') });
    }
    Object.keys(v).forEach((k) => walk(v[k], depth + 1));
  };
  list(toolTurns).forEach((t) => list(t.results).forEach((r) => {
    try { walk(JSON.parse(r.content), 0); } catch (e) { /* cut short or an error text: nothing to learn */ }
  }));

  // Full names, plus last names only one known player has.
  const lasts = new Map();
  players.forEach((p) => {
    const l = lastName(p.name);
    if (l.length >= 3) lasts.set(l, lasts.has(l) ? null : p);
  });
  const patterns = [];
  players.forEach((p) => patterns.push([fold(p.name), p]));
  lasts.forEach((p, l) => { if (p) patterns.push([l, p]); });
  patterns.sort((a, b) => b[0].length - a[0].length);

  // For a list of the owner's own players, a last name he shares with a
  // free agent or an opponent means the owner's.
  const own = new Map();
  players.forEach((p) => {
    const l = lastName(p.name);
    if (p.mine && l.length >= 3 && lasts.get(l) === null) own.set(l, own.has(l) ? null : p);
  });
  const ownPatterns = [];
  own.forEach((p, l) => { if (p) ownPatterns.push([l, p]); });

  // Players named in a text, in order: [{ at, end, player }].
  function mentions(text, ownFirst) {
    const src = fold(text);
    const out = [];
    (ownFirst ? patterns.concat(ownPatterns) : patterns).forEach(([n, p]) => {
      const re = new RegExp('(?<![A-Za-z])' + escapeRe(n) + '(?![A-Za-z])', 'g');
      for (let m = re.exec(src); m; m = re.exec(src)) {
        const at = m.index, end = at + n.length;
        if (!out.some((o) => at < o.end && end > o.at)) out.push({ at, end, player: p });
      }
    });
    return out.sort((a, b) => a.at - b.at);
  }

  // Dates the player's team plays between two dates, or null when the
  // schedule for him is not known.
  function games(p, from, to) {
    if (!usable || !p || !p.team || !Array.isArray(teams[p.team])) return null;
    return teams[p.team].filter((d) => DATE.test(String(d)) && d >= from && d <= to);
  }

  return { usable, today, schedule: s || {}, players, mentions, games };
}

const DAY = '(?:[Tt]oday|[Tt]onight|[Tt]omorrow(?: night)?|(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs?)?|Fri|Sat(?:ur)?|Sun)(?:day)?(?: night)?(?: \\d{1,2}/\\d{1,2})?)(?![A-Za-z])';
const DAYS = DAY + '(?:(?:,? (?:and|or) |, ?| ?/ ?)(?:on )?' + DAY + ')*';
const NUM = '(?:' + Object.keys(NUMBERS).join('|') + '|\\d{1,2})';
const NOT = "(?:does not|doesn't|do not|don't|will not|won't|is not|isn't|are not|aren't)";

// Order matters: a negative is blanked before the positive patterns look, so
// "no game tomorrow" is never also read as "game tomorrow".
const CLAIMS = [
  { kind: 'next', re: new RegExp('\\b(?:(?:no games?|' + NOT + ' play(?:ing)?(?: again)?|off|idle) until|next (?:game (?:is|comes)|plays)) (?:on )?(' + DAY + ')', 'g') },
  { kind: 'off', games: true, re: new RegExp('\\b(?:(?:no|without an?|' + NOT + ' have an?) (?:more )?games? (?:on |for |scheduled )?)(' + DAYS + ')', 'g') },
  { kind: 'off', re: new RegExp('\\b(?:' + NOT + ' play(?:ing)?(?: again)?|(?:is|are) (?:off|idle)) (?:on )?(' + DAYS + ')', 'g') },
  { kind: 'count', re: new RegExp('\\b(' + NUM + ') (?:more )?(?:games?|times?) (?:left|remaining|(?:in |during )?this (?:week|matchup)|the rest of (?:the|this) (?:week|matchup))', 'gi') },
  { kind: 'count', re: new RegExp('\\b(' + NUM + ') more (?:games?|times?)\\b', 'gi') },
  { kind: 'plays', re: new RegExp('\\b(?:plays?|playing|has a game|has games|games?) (?:(?:again|both|next) )?(?:on )?(' + DAYS + ')', 'g') },
];
const BOUNDARY = /[,;:()]|\b(?:and|but|while|so|because|since|whereas|though|although)\b/g;
const SKIP_SUBJECT = /\b(?:you|your|yours|we|our|they|their|them|opponent|opponents|both|nobody|everyone|everybody|each|all|if|last|previous)\b/i;
const FILLER = /^[\s'"-]*(?:(?:also|then|still|only|just|has|have|gets?|got|with|plus|plays?|now|even|already|a|the|is|drop|add|start)\s*)*$/i;

function daysIn(text, today) {
  const out = [];
  const re = new RegExp(DAY, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const w = m[0].toLowerCase();
    if (w.startsWith('today') || w.startsWith('tonight')) out.push(today);
    else if (w.startsWith('tomorrow')) out.push(addDays(today, 1));
    else {
      const idx = WEEKDAYS.findIndex((d) => w.startsWith(d.toLowerCase()));
      for (let i = 0; i < 7; i++) if (weekday(addDays(today, i)) === idx) { out.push(addDays(today, i)); break; }
    }
  }
  return out;
}

// true, false, or null when the schedule cannot say.
function holds(claim, p, facts) {
  const { today, schedule: s, games } = facts;
  if (claim.kind === 'count') {
    // "This week" may start on the matchup's first day, today, tomorrow
    // ("tonight and three more") or the first day a pickup counts.
    const froms = [s.start, today, addDays(today, 1), s.planFrom].filter((d) => DATE.test(String(d || '')));
    const tos = [s.end, s.planTo].filter((d) => DATE.test(String(d || '')));
    if (!tos.length) return null;
    const all = [];
    froms.forEach((f) => tos.forEach((t) => { if (f <= t) all.push(games(p, f, t)); }));
    if (!all.length || all.some((g) => !g)) return null;
    return all.some((g) => g.length === claim.n);
  }
  const known = games(p, s.from, s.to);
  if (!known || claim.days.some((d) => d < s.from || d > s.to)) return null;
  if (claim.kind === 'next') {
    return [today, addDays(today, 1)].some((f) => known.find((d) => d >= f) === claim.days[0]);
  }
  if (claim.kind === 'plays') return claim.days.every((d) => known.indexOf(d) >= 0);
  // "Does not play" is right for an injured player whatever the schedule
  // says. "No game" is a statement about the schedule.
  if (!claim.games && p.status && !/^(ACTIVE|NORMAL|HEALTHY)$/i.test(p.status)) return null;
  return claim.days.every((d) => known.indexOf(d) < 0);
}

// "Jr. for" and "vs. Denver" do not end a sentence.
function sentences(text) {
  const src = String(text || '').replace(/\b(Jr|Sr|vs)\.(?=\s+[a-z])|\b(vs)\.(?=\s)/g, (m) => m.slice(0, -1) + '\u0001');
  return (src.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*\s*/g) || []).map((s) => s.replace(/\u0001/g, '.'));
}

// Statements in a text that the schedule contradicts:
// [{ sentence, player }]. about: the players the text is about, for a
// sentence that names nobody ("He plays four times this week").
export function falseGameClaims(text, facts, about) {
  if (!facts.usable || !text) return [];
  const out = [];
  let earlier = (about || []).slice();
  sentences(text).forEach((sentence) => {
    const named = facts.mentions(sentence);
    let rest = sentence;
    CLAIMS.forEach((c) => {
      const re = new RegExp(c.re.source, c.re.flags);
      const found = [];
      for (let m = re.exec(rest); m; m = re.exec(rest)) found.push(m);
      found.forEach((m) => {
        const claim = { kind: c.kind, games: !!c.games };
        if (c.kind === 'count') {
          const w = m[1].toLowerCase();
          claim.n = NUMBERS[w] !== undefined ? NUMBERS[w] : Number(w);
        } else claim.days = daysIn(m[1], facts.today);

        let cut = 0;
        const b = new RegExp(BOUNDARY.source, 'g');
        for (let x = b.exec(sentence); x && x.index < m.index; x = b.exec(sentence)) cut = x.index + x[0].length;
        const lead = sentence.slice(cut, m.index);
        const inLead = named.filter((n) => n.at >= cut && n.end <= m.index);
        const before = named.filter((n) => n.end <= m.index).map((n) => n.player);
        let who = [];
        if (SKIP_SUBJECT.test(lead)) who = [];
        else if (inLead.length) who = [inLead[inLead.length - 1].player];
        else if (/\b(?:who|whose)\b/i.test(lead)) who = before.slice(-1);
        // "Pick up A for B, he plays tonight": he could be either, so it is
        // only wrong when it is wrong for both.
        else if (/\b(?:he|his)\b/i.test(lead) || FILLER.test(lead)) who = before.length ? before : earlier;
        if (!who.length) return;
        const says = who.map((p) => holds(claim, p, facts));
        if (says.every((v) => v === false)) out.push({ sentence: sentence.trim(), player: who[who.length - 1] });
      });
      if (c.kind !== 'plays') rest = rest.replace(re, (m) => '#'.repeat(m.length));
    });
    if (named.length) earlier = named.map((n) => n.player);
  });
  return out;
}

// ---------- players who are out ----------

const OUT = /^(?:OUT|SUSPENSION|SUSPENDED|INJURY_RESERVE|IR)$/i;
export function isOut(p) { return !!p && OUT.test(String(p.status || '')); }

// A run of names: "Towns, Daniels and Fox". \u0002n\u0003 stands for a known
// player; other capitalized words are names this request does not know.
const NAME = "(?:\u0002\\d+\u0003|[A-Z][A-Za-z'.-]*)";
const NAMES = NAME + '(?:(?:,? (?:and|plus|&) |, ?| )' + NAME + ')*';
const PLAYING = '(?:starting(?! to\\b)|starts?(?! \\w+ing\\b)|active|healthy|available|good to go|playing|plays?|suits? up|suiting up|in (?:your|the|his) (?:starting )?(?:lineup|five)|(?:have|has) (?:a )?games? (?:today|tonight|tomorrow))(?![A-Za-z])';
const ALSO = '(?:(?:are|is|all|both|each|already|still|also|now|currently|will|should|set to|can) )*';
const PLAYING_AFTER = new RegExp('(' + NAMES + ')(?:\\)|, (?:all|both|who|each))? ' + ALSO + PLAYING, 'g');
const PLAYING_BEFORE = new RegExp('\\b(?:[Ss]tart(?:ing)?|[Pp]lay|[Rr]oll with|[Ll]ock in|[Ss]tarters|(?:[Aa]ctive|[Hh]ealthy|[Aa]vailable) (?:players|starters|bodies|guys)|[Ll]ineup of)(?: (?:are|is|like|both|with))?(?:: ?| ?\\(| )(' + NAMES + ')', 'g');
// Talk about a return or a condition is not a claim that he plays now.
const HEDGE = /\b(?:if|once|when|until|unless|whether|return(?:s|ed|ing)?|could|might|may|would|were|cleared|instead of|rather than|don't|do not|not|never|avoid|stop)\b|(?<!-)\bback\b(?!-)/i;

// Statements that count a player who is out as starting or playing:
// [{ sentence, player }].
export function injuredClaims(text, facts) {
  const out = [];
  sentences(text).forEach((sentence) => {
    // Clause by clause, so "wait until Friday; Fox is starting" still counts.
    sentence.split(/;|, but |, so /).forEach((part) => {
      const named = facts.mentions(part, true);
      if (!named.some((n) => isOut(n.player))) return;
      let src = '';
      let at = 0;
      named.forEach((n, i) => { src += fold(part.slice(at, n.at)) + '\u0002' + i + '\u0003'; at = n.end; });
      src += fold(part.slice(at));
      if (HEDGE.test(src)) return;
      [PLAYING_AFTER, PLAYING_BEFORE].forEach((base) => {
        const re = new RegExp(base.source, 'g');
        for (let m = re.exec(src); m; m = re.exec(src)) {
          (m[1].match(/\u0002\d+/g) || []).forEach((t) => {
            const p = named[Number(t.slice(1))].player;
            if (isOut(p) && !out.some((o) => o.sentence === sentence.trim() && o.player === p)) out.push({ sentence: sentence.trim(), player: p });
          });
        }
      });
    });
  });
  return out;
}

// The text without the sentences the schedule or the injury list contradicts.
export function withoutFalseClaims(text, facts, about) {
  const bad = falseGameClaims(text, facts, about).concat(injuredClaims(text, facts)).map((f) => f.sentence);
  if (!bad.length) return text;
  return sentences(text).filter((s) => bad.indexOf(s.trim()) < 0).join('').trim();
}

export function findPlayer(facts, name) {
  const hit = facts.mentions(String(name || ''));
  return hit.length ? hit[0].player : null;
}

// "Karl Dropman 3 (Wed, Fri, Sun)", or '' when his schedule is not known.
export function gamesLeft(facts, p) {
  const s = facts.schedule;
  const from = DATE.test(String(s.planFrom || '')) ? s.planFrom : facts.today;
  const to = s.planTo || s.end;
  if (!facts.usable || !DATE.test(String(to || ''))) return '';
  const g = facts.games(p, from, to);
  if (!g) return '';
  // Two weeks can hold the same weekday twice, so long windows get dates.
  const short = to <= addDays(from, 6);
  return p.name + ' ' + g.length + (g.length ? ' (' + g.map((d) => (short ? WEEKDAYS[weekday(d)] : dayLabel(d))).join(', ') + ')' : '');
}
