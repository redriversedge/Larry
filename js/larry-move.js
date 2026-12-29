// ============================================================
// LARRY'S MOVE
// One answer to "what should I do today to win this matchup".
//
// Never calls the API on render. The card only fetches when the user taps
// the button or Refresh, and only when something that matters has changed
// since the last answer (js/matchup-memory.js). Rendering an LLM call would
// bill on every tab switch.
// ============================================================

var _larryMoveLoading = false;
var _larryMoveError = '';
// When a tap found nothing new, so the card can say the advice still stands.
var _larryMoveCheckedAt = null;

// Cheap non-cryptographic hash. Only needs to change when the payload does.
function larryMoveHash(obj) {
  var str;
  try { str = JSON.stringify(obj); } catch (e) { return ''; }
  var h = 5381;
  for (var i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  }
  return String(h >>> 0) + '-' + str.length;
}

// The last answer, from the matchup's memory (js/matchup-memory.js). It
// stands until something that matters changes: a new sync alone does not,
// or the advice would be rewritten from scratch every two minutes.
function larryMovePlansNext() { return matchupPhase().nextMatchup; }

function larryMoveCache() {
  // lastMove leaves out a Move that never went through the server's checks.
  var m = MatchupMemory.lastMove(larryMovePlansNext());
  return m ? { result: m.result, syncedAt: m.syncedAt } : null;
}

// Stale means: we have an answer, but something changed under it.
function larryMoveIsStale() {
  return MatchupMemory.moveChanges(larryMovePlansNext()).length > 0;
}

function larryMovePlayer(p, includeOwnership) {
  // Whether he plays TODAY, read from the schedule now. p.gamesToday is
  // stamped at sync time, so after midnight, or on the roster's own stub
  // copies, it can describe a different day.
  var todayStr = localDateStr(new Date());
  var today = null;
  (p.schedule || []).forEach(function(g) { if (!today && g && g.date === todayStr) today = g; });
  if (!today && !(p.schedule && p.schedule.length) && p.gamesToday) today = p.gameToday || { opponent: '' };
  var win = getMatchupWindow() || {};
  var gameDays = gameDatesBetween(p, includeOwnership ? pickupStartDateStr() : todayStr, win.endStr || todayStr);
  var slotEligible = (p.eligibleSlots || []).map(function(sid) {
    return ESPN_SLOT_MAP[sid];
  }).filter(Boolean);
  var out = {
    id: p.id,
    name: p.name,
    team: p.nbaTeam,
    pos: p.positions || [],
    slot: p.slot,
    slotEligible: slotEligible,
    injury: Engines.normalizeInjuryStatus(p.injuryStatus),
    rawInjury: p.injuryStatus,
    irEligible: larryMoveIrEligible(p),
    gamesToday: !!today,
    gameToday: today ? {
      opp: today.opponent,
      home: !!today.isHome,
      timeLocal: today.timeLocal || today.time || ''
    } : null,
    // For a free agent, only the games a pickup made now can use (see
    // pickupStartDateStr in core.js); for a rostered player, from today.
    gamesLeftThisWeek: gameDays.length,
    gameDays: gameDays.map(shortDayLabel),
    perGame: larryMovePerGame(p),
    gp: p.gamesPlayed || 0,
    mpg: p.minutesPerGame || 0,
    value: p.durantScore || 0,
    rank: (!p.noEvidence && p.durantRank) ? p.durantRank : null,
    onWaivers: p.poolStatus === 'WAIVERS',
    trend: p.trend || 'stable'
  };
  if (includeOwnership) out.pctOwned = p.percentOwned || 0;
  return out;
}

// Season line blended toward ESPN's projection early on (blendedPerGame
// in core.js). An unplayed player's all-zero line once read as "no
// production" and Larry told the owner to drop Peyton Watson on day two.
function larryMovePerGame(p) {
  var pg = blendedPerGame(p);
  Object.keys(pg).forEach(function(k) { pg[k] = Math.round(pg[k] * 10) / 10; });
  return pg;
}

// ESPN's rule: only OUT or INJURY_RESERVE players may occupy an IR slot,
// and there has to be a free one.
function larryMoveIrEligible(p) {
  if (Engines.normalizeInjuryStatus(p.injuryStatus) !== 'OUT') return false;
  if (p.slotId === 13) return false; // already there
  var irSlots = (S.league && S.league.irSlots) || 0;
  if (!irSlots) return false;
  var used = (S.myTeam.players || []).filter(function(x) { return x.slotId === 13; }).length;
  return used < irSlots;
}

// ESPN's lineupLocktimeType, mapped to something the prompt can reason
// about. This was hard-coded to 'daily'. INDIVIDUAL_GAME is meaningfully
// different: a slot locks when that player's game tips, so you can still
// swap players in later games after the early ones have started.
function larryMoveLineupLock() {
  var t = String((S.league && S.league.lineupLocktimeType) || '').toUpperCase();
  if (t === 'INDIVIDUAL_GAME') return 'individual_game';
  if (t.indexOf('WEEK') >= 0) return 'weekly';
  if (t === 'FIRST_GAME_OF_DAY' || t.indexOf('DAY') >= 0) return 'daily';
  return 'individual_game';
}

// The draft date as a readable local string, or '' when ESPN has not set
// one. settings.draftSettings.date is epoch ms.
function larryMoveDraftDateStr() {
  var ms = S.league && S.league.draftDate;
  if (!ms) return '';
  var d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }) +
    ' at ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

// Nothing to advise on before the draft, so do not spend an API call
// discovering that. The card says when the draft is instead.
function larryMoveIsPreDraft() {
  return !((S.myTeam && S.myTeam.players) || []).length;
}

// Day N of M for the matchup window, from local date strings.
function larryMoveWindowDays(win) {
  if (!win || !win.startStr || !win.endStr) return { dayOf: 0, total: 0 };
  var count = function(a, b) {
    var pa = a.split('-'), pb = b.split('-');
    var da = new Date(Number(pa[0]), Number(pa[1]) - 1, Number(pa[2]));
    var db = new Date(Number(pb[0]), Number(pb[1]) - 1, Number(pb[2]));
    return Math.round((db - da) / 86400000) + 1;
  };
  var total = count(win.startStr, win.endStr);
  var today = localDateStr(new Date());
  var dayOf = today < win.startStr ? 0 : (today > win.endStr ? total : count(win.startStr, today));
  return { dayOf: dayOf, total: total };
}

// What time it is in the fantasy day, for the prompt. See matchupPhase in
// core.js.
function larryMoveTiming() {
  var ph = matchupPhase();
  return {
    phase: ph.phase,
    now: ph.nowLabel,
    firstTip: ph.firstTip,
    lastTip: ph.lastTip,
    planDay: shortDayLabel(ph.planDate),
    planDate: ph.planDate,
    planIsNextMatchup: ph.nextMatchup,
    lastDayOfMatchup: ph.lastDayOfMatchup
  };
}

var LARRY_CORE_RANK = 75; // never dropped to stream (same cut as DON'T DROP)

// The concrete picture for the day a move can affect: who starts and who
// sits for both teams, open slots, which categories are still in play, the
// free agents who play that day, and who on the roster could be dropped.
// Larry used to see only today; at 10:40 PM after the last game it said to
// sit tight when the job was to set up tomorrow before the wire is picked
// over.
function larryMovePlan() {
  var ph = matchupPhase();
  var cats = getOrderedCategories();
  var planDate = ph.planDate;
  var mp = (S.league.currentMatchupPeriod || 0) + (ph.nextMatchup ? 1 : 0);
  var win = ph.nextMatchup && ESPNSync.windowForMatchup ? (ESPNSync.windowForMatchup(mp) || {}) : (getMatchupWindow() || {});
  var endStr = win.endStr || planDate;
  var slots = ((S.league && S.league.rosterSlots) || []).reduce(function(n, x) {
    return n + (x && x.slotId < 12 ? x.count || 0 : 0);
  }, 0) || 10;

  var game = (S.league.schedule || []).find(function(m) {
    return m.matchupPeriodId === mp && ((m.home && m.home.teamId === S.myTeam.teamId) || (m.away && m.away.teamId === S.myTeam.teamId));
  });
  var oppId = game ? (game.home && game.home.teamId === S.myTeam.teamId ? (game.away && game.away.teamId) : game.home.teamId) : null;
  var oppTeam = (S.teams || []).find(function(t) { return t.teamId === oppId; }) || null;

  function full(stub) {
    var f = Engines.enrichPlayer(stub);
    return f && f !== stub ? Object.assign({}, f, { slotId: stub.slotId }) : stub;
  }
  function out(p) { return /^(OUT|SUSPENSION|INJURY_RESERVE|IR)$/i.test(String(p.injuryStatus || '')); }
  function gameOn(p, d) { return (p.schedule || []).find(function(g) { return g && g.date === d; }) || null; }
  function label(p) {
    var g = gameOn(p, planDate);
    return p.name + (g ? ' (' + (g.isHome ? 'vs ' : '@ ') + (g.opponent || '?') + (g.timeLocal ? ' ' + g.timeLocal : '') + ')' : '');
  }
  function day(list) {
    var players = list.map(full);
    var playing = players.filter(function(p) { return p.slotId !== 13 && !out(p) && gameOn(p, planDate); })
      .sort(function(a, b) { return durantKey(b.durantScore) - durantKey(a.durantScore); });
    var starters = playing.slice(0, slots);
    var tot = {};
    cats.forEach(function(c) { tot[c.abbr] = 0; });
    starters.forEach(function(p) {
      var r = blendedPerGame(p);
      cats.forEach(function(c) { tot[c.abbr] += r[c.abbr] || 0; });
    });
    Object.keys(tot).forEach(function(k) { tot[k] = Math.round(tot[k] * 10) / 10; });
    return {
      starters: starters.map(label),
      sitting: playing.slice(slots).map(label),
      openSlots: Math.max(0, slots - playing.length),
      injuredWithGame: players.filter(function(p) { return out(p) && gameOn(p, planDate); }).map(function(p) { return p.name; }),
      projected: tot
    };
  }
  var mine = day(S.myTeam.players || []);
  var theirs = day(oppTeam ? oppTeam.players : []);

  // Categories still worth chasing. Next matchup: everything.
  var strat = (S.matchup && S.matchup.strategy) || {};
  var inPlay = cats.map(function(c) { return c.abbr; }).filter(function(abbr) {
    if (ph.nextMatchup || !strat.winProb || strat.winProb[abbr] === undefined) return true;
    var wp = strat.winProb[abbr];
    return wp >= 0.15 && wp <= 0.85;
  });

  // Free agents who play on the plan day, scored on the categories in play
  // (each category scaled by a typical top-150 rate so 1 block counts like
  // ~8 points, not like 1).
  var top = (S.allPlayers || []).filter(function(p) { return !p.noEvidence && p.durantRank && p.durantRank <= 150; });
  var scale = {};
  cats.forEach(function(c) {
    var sum = 0;
    top.forEach(function(p) { sum += blendedPerGame(p)[c.abbr] || 0; });
    scale[c.abbr] = top.length && sum > 0 ? sum / top.length : 1;
  });
  function fit(p) {
    var r = blendedPerGame(p), v = 0;
    cats.forEach(function(c) { v += (r[c.abbr] || 0) / scale[c.abbr] * (inPlay.indexOf(c.abbr) >= 0 ? 1 : 0.2); });
    return v;
  }
  function daysFrom(p, from) {
    return (p.schedule || []).filter(function(g) { return g && g.date >= from && g.date <= endStr; })
      .map(function(g) { return shortDayLabel(g.date); });
  }
  var pickups = (S.allPlayers || []).filter(function(p) {
    return p.onTeamId === 0 && Engines.isValidAddCandidate(p) && gameOn(p, planDate);
  }).map(function(p) { return { p: p, fit: fit(p) }; })
    .sort(function(a, b) { return b.fit - a.fit; }).slice(0, 10).map(function(x) {
      var p = x.p;
      return {
        name: p.name, team: p.nbaTeam, rank: (!p.noEvidence && p.durantRank) ? p.durantRank : null,
        perGame: larryMovePerGame(p),
        plays: daysFrom(p, planDate),
        onWaivers: p.poolStatus === 'WAIVERS',
        waiverClears: p.waiverClearsAt ? new Date(p.waiverClearsAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''
      };
    });

  // Who could go. Never anyone in the core (Larry rank 75 or better).
  var drops = (S.myTeam.players || []).map(full).filter(function(p) {
    return p.slotId !== 13 && (p.noEvidence || !p.durantRank || p.durantRank > LARRY_CORE_RANK);
  }).sort(function(a, b) { return durantKey(a.durantScore) - durantKey(b.durantScore); }).slice(0, 6).map(function(p) {
    return {
      name: p.name, rank: (!p.noEvidence && p.durantRank) ? p.durantRank : null,
      status: Engines.normalizeInjuryStatus(p.injuryStatus),
      playsPlanDay: !!gameOn(p, planDate),
      plays: daysFrom(p, planDate)
    };
  });

  var allowance = pickupAllowance();
  return {
    day: shortDayLabel(planDate),
    date: planDate,
    nextMatchup: ph.nextMatchup,
    opponent: oppTeam ? oppTeam.name : '',
    matchupEnds: endStr ? shortDayLabel(endStr) : '',
    slots: slots,
    mine: mine,
    theirs: theirs,
    categoriesInPlay: inPlay,
    pickupsLeft: ph.nextMatchup ? allowance.limit : allowance.left,
    pickupCandidates: pickups,
    dropCandidates: drops,
    coreRank: LARRY_CORE_RANK
  };
}

// Every NBA team's game days across the dates a Move can talk about, so the
// server can check what Larry says about who plays when
// (netlify/shared/move-facts.mjs). Not part of the prompt. Null when the
// schedule has not loaded: no check is better than a wrong one.
function larryMoveSchedule() {
  var lookup = S.scheduleLookup || {};
  var ids = Object.keys(lookup);
  if (!ids.length) return null;
  var ph = matchupPhase();
  var today = localDateStr(new Date());
  var now = new Date();
  var tomorrow = localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  var win = getMatchupWindow() || {};
  var next = ph.nextMatchup && ESPNSync.windowForMatchup
    ? (ESPNSync.windowForMatchup((S.league.currentMatchupPeriod || 0) + 1) || {}) : win;
  var start = win.startStr || today;
  var end = win.endStr || today;
  var planTo = next.endStr || ph.planDate;
  var from = start < today ? start : today;
  var to = [end, planTo, tomorrow].sort().pop();
  var teams = {};
  ids.forEach(function(tid) {
    var abbr = ESPN_TEAM_MAP[tid];
    if (!abbr) return;
    teams[abbr] = (lookup[tid] || []).filter(function(g) {
      return g && g.date >= from && g.date <= to;
    }).map(function(g) { return g.date; });
  });
  return { from: from, to: to, start: start, end: end, planFrom: ph.planDate, planTo: planTo, teams: teams };
}

function buildLarryMovePayload() {
  // Same reason as buildChatContext: a sync clears the rank cache and only
  // render paths recompute it, so tapping the Move button first after a
  // sync sent undefined ranks.
  Engines.ensureDURANT(S.allPlayers || []);

  var cats = getOrderedCategories();
  // Roster stubs carry the lineup slot; the live player in S.allPlayers
  // carries the schedule and stats. Merge them, keeping the slot.
  var myPlayers = (S.myTeam.players || []).map(function(stub) {
    var full = Engines.enrichPlayer(stub);
    return full === stub ? stub : Object.assign({}, full, { slot: stub.slot, slotId: stub.slotId });
  });
  var strat = (S.matchup && S.matchup.strategy) || {};
  // The real matchup window. getMatchupDates is a calendar-week guess and
  // reported the wrong day count in opening week and the playoffs.
  var win = getMatchupWindow() || {};
  var winDays = larryMoveWindowDays(win);

  var oppTeam = null;
  for (var i = 0; i < (S.teams || []).length; i++) {
    if (S.teams[i].teamId === S.matchup.opponentTeamId) { oppTeam = S.teams[i]; break; }
  }

  var freeAgents = (S.allPlayers || []).filter(function(p) {
    return p.onTeamId === 0 && Engines.isValidAddCandidate(p);
  });
  freeAgents.sort(byDurantRank);
  // Streaming candidates first: a free agent with no game a pickup made now
  // can use does nothing for this matchup.
  var winNow = getMatchupWindow() || {};
  var pickFrom = pickupStartDateStr();
  freeAgents = freeAgents.filter(function(p) {
    return gameDatesBetween(p, pickFrom, winNow.endStr || pickFrom).length > 0;
  }).concat(freeAgents.filter(function(p) {
    return gameDatesBetween(p, pickFrom, winNow.endStr || pickFrom).length === 0;
  }));

  var engineRecs = [];
  try {
    engineRecs = Engines.generateRecommendations(myPlayers, S.allPlayers || [])
      .slice(0, 5).map(function(r) {
        return {
          type: r.type,
          add: r.player ? r.player.name : '',
          drop: r.dropPlayer ? r.dropPlayer.name : '',
          improvement: r.improvement || 0,
          detail: r.detail || '',
          action: r.action || ''
        };
      });
  } catch (e) {
    engineRecs = [];
  }

  var irUsed = myPlayers.filter(function(p) { return p.slotId === 13; }).length;

  return {
    kind: 'larry-move',
    today: localDateStr(new Date()),
    pickupStartsOn: shortDayLabel(pickupStartDateStr()),
    pickupStartsToday: pickupStartDateStr() === localDateStr(new Date()),
    syncedAt: (S.espn && S.espn.lastSync) || '',
    // Lets the server save this Move for the iPhone widget. Only the league
    // named in LARRY_WIDGET_LEAGUE_ID is saved, and none of this reaches the
    // model (netlify/shared/widget-move.mjs).
    widgetOwner: {
      leagueId: String((S.espn && S.espn.leagueId) || ''),
      teamId: (S.myTeam && S.myTeam.teamId) || 0
    },
    league: {
      scoringType: S.league.scoringType,
      categories: cats.map(function(c) { return c.abbr; }),
      teamCount: S.league.teamCount,
      startingSlots: S.league.startingSlots,
      benchSlots: S.league.benchSlots,
      irSlots: S.league.irSlots || 0,
      irUsed: irUsed,
      // Season cap and per-matchup cap are different numbers. Only the
      // season one used to be sent, so a league with 3 pickups a matchup
      // looked unlimited to Larry.
      acquisitionLimit: S.league.acquisitionLimit,
      acquisitionsUsed: (S.myTeam && S.myTeam.acquisitionsUsed) || 0,
      // pickupAllowance: ESPN's per-matchup cap, or the owner's override
      // from Settings when ESPN does not report one.
      matchupAcquisitionLimit: pickupAllowance().limit,
      matchupAcquisitionsUsed: pickupAllowance().used,
      lineupLock: larryMoveLineupLock()
    },
    matchup: {
      period: S.league.currentMatchupPeriod || 0,
      daysLeft: win.daysLeft || 0,
      // How far into the matchup we are. On day 1 at 0-0 nothing is
      // decided, and Larry needs to be told that in numbers.
      dayOfMatchup: winDays.dayOf,
      matchupDays: winDays.total,
      projected: strat.projected || null,
      // The real matchup window, which is a span of ESPN weeks and not a
      // Monday-to-Sunday calendar week. Opening week is short (Tue through
      // Sun) and playoff matchups run two weeks, so "how many days are
      // left" is not something Larry can infer from the date alone.
      startDate: S.matchup.startDate || '',
      endDate: S.matchup.endDate || '',
      opponentName: S.matchup.opponentName || '',
      myScores: S.matchup.myScores || {},
      oppScores: S.matchup.oppScores || {},
      myGamesLeft: S.matchup.myGamesRemaining || 0,
      oppGamesLeft: S.matchup.oppGamesRemaining || 0,
      winProb: strat.winProb || {},
      strategy: {
        locks: strat.locks || [],
        targets: strat.targets || [],
        punts: strat.punts || []
      }
    },
    timing: larryMoveTiming(),
    schedule: larryMoveSchedule(),
    // This app can send a rejected answer back for a second try.
    canRedo: true,
    plan: larryMovePlan(),
    // The week's Game Plan (Matchup tab), so today's move is its next step.
    gamePlan: (typeof GamePlan !== 'undefined') ? GamePlan.summary() : null,
    // What Larry already said this matchup and what changed since.
    memory: MatchupMemory.forPrompt('move', larryMovePlansNext()),
    myRoster: myPlayers.map(function(p) { return larryMovePlayer(p, false); }),
    // Capped to keep the prompt near 6k tokens.
    freeAgents: freeAgents.slice(0, 15).map(function(p) { return larryMovePlayer(p, true); }),
    oppRoster: oppTeam ? (oppTeam.players || []).slice(0, 13).map(function(p) {
      var e = Engines.enrichPlayer(p);
      return {
        name: e.name,
        team: e.nbaTeam,
        pos: e.positions || [],
        injury: Engines.normalizeInjuryStatus(e.injuryStatus),
        gamesLeftThisWeek: e.gamesRemaining || 0,
        perGame: larryMovePerGame(e)
      };
    }) : [],
    engineRecs: engineRecs,
    ruleSummary: {
      irRule: 'ESPN: only OUT or INJURY_RESERVE players can occupy an IR slot',
      lineupLock: S.league.lineupLock || 'daily'
    }
  };
}

// again: true asks for a new answer even though nothing has changed.
function requestLarryMove(again) {
  if (_larryMoveLoading) return;
  _larryMoveError = '';
  _larryMoveCheckedAt = null;
  // Pre-draft there is no roster to advise on. Previously this still made
  // the API call and Larry answered "roster data isn't showing", which
  // reads like a bug rather than the expected state.
  if (larryMoveIsPreDraft()) {
    renderLarryMoveCard();
    return;
  }
  _larryMoveLoading = true;
  _larryMoveStatus = '';
  renderLarryMoveCard();
  // Another device may have the advice already.
  MatchupMemory.pull(larryMovePlansNext(), 60 * 1000).then(function() {
    if (!again && larryMoveCache() && !larryMoveIsStale()) {
      _larryMoveCheckedAt = new Date();
      return null;
    }
    return askLarryMove(again);
  }).catch(function(e) {
    _larryMoveError = e.message || 'Something went wrong.';
  }).then(function() {
    _larryMoveLoading = false;
    // The answer always opens, even if the last one was collapsed.
    if (!_larryMoveError && S.prefs && S.prefs.collapsedSections) S.prefs.collapsedSections.larryMoveCard = false;
    autosave();
    renderLarryMoveCard();
  });
}

function askLarryMove(again) {
  var payload, snap;
  try {
    payload = buildLarryMovePayload();
    snap = MatchupMemory.snapshot('move', payload.timing.planIsNextMatchup);
  } catch (e) {
    return Promise.reject(new Error('Could not read your roster: ' + e.message));
  }
  // The server replays its answer for a hash it has seen, which is what a
  // retry wants and an "ask again" does not. The clock is left out: a new
  // minute is not new data.
  payload.payloadHash = larryMoveHash(Object.assign({}, payload, {
    timing: Object.assign({}, payload.timing, { now: '' }),
    again: again ? Date.now() : 0
  }));
  return postLarryMoveRounds(payload).then(function(data) {
    if (!data || !data.move) throw new Error('Larry did not return an answer.');
    MatchupMemory.saveMove(data.move, snap);
  });
}

// The function streams newline-delimited JSON: progress lines while the
// model writes, then {"move":...} and {"done":true}, or an {"error":...}
// line if it failed after the stream started. Streaming is what lets the
// answer take longer than Netlify's 10-second limit on a buffered reply.
// The card is structured, so the client simply waits for the whole stream.
function parseLarryMoveStream(text) {
  var out = { move: null, error: '', tools: null, assistant: null, redo: null };
  String(text || '').split('\n').forEach(function(line) {
    if (!line.trim()) return;
    var obj;
    try { obj = JSON.parse(line); } catch (e) { return; }
    if (obj && obj.move) out.move = obj.move;
    if (obj && Array.isArray(obj.tools)) {
      out.tools = obj.tools;
      out.assistant = Array.isArray(obj.assistant) ? obj.assistant : [];
    }
    if (obj && obj.redo) out.redo = obj.redo;
    if (obj && obj.error && !out.move) out.error = String(obj.error);
  });
  return out;
}

// Larry's Move can stop to ask the app something (a player's schedule, who
// plays Sunday, the opponent's roster). The calls run here, through the
// same ChatTools chat uses, and the answers go back as the next round.
// Shown on the loading card so the wait reads as progress.
var _larryMoveStatus = '';
var LARRY_MOVE_MAX_TOOL_ROUNDS = 3;

function postLarryMoveRounds(payload) {
  var toolTurns = [];
  function round() {
    payload.toolTurns = toolTurns;
    return postLarryMove(payload, 1).then(function(data) {
      // The answer failed a check on the server (a pickup without a drop, or
      // game days the schedule contradicts). Larry gets one more try, with
      // what was wrong; the server never asks for a second one.
      if (data.redo && !payload.redo) {
        payload.redo = data.redo;
        _larryMoveStatus = 'Double-checking the schedule and the roster...';
        renderLarryMoveCard();
        return round();
      }
      if (data.move || !data.tools || toolTurns.length >= LARRY_MOVE_MAX_TOOL_ROUNDS) return data;
      var labels = data.tools.map(function(c) { return ChatTools.label(c.name); });
      _larryMoveStatus = labels.filter(function(l, i) { return labels.indexOf(l) === i; }).join(', ') + '...';
      renderLarryMoveCard();
      return Promise.all(data.tools.map(function(c) {
        return ChatTools.run(c.name, c.input).then(function(text) {
          return { tool_use_id: c.id, content: text };
        });
      })).then(function(results) {
        toolTurns.push({ assistant: data.assistant, results: results });
        return round();
      });
    });
  }
  return round();
}

function postLarryMove(payload, retriesLeft) {
  return fetch('/.netlify/functions/larry-move', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(res) {
    return res.text().catch(function() { return ''; }).then(function(text) {
      if (res.ok) {
        var parsed = parseLarryMoveStream(text);
        if (parsed.move) return { move: parsed.move };
        if (parsed.redo) return { redo: parsed.redo };
        if (parsed.tools) return { tools: parsed.tools, assistant: parsed.assistant };
        throw new Error(parsed.error || 'Larry did not return an answer.');
      }
      var data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      // 502/500 are transient upstream failures and worth one more try. A
      // 504 already waited up to 25 seconds, so retrying it would double the
      // wait; a 400 or 429 will not get better on its own.
      var retryable = res.status === 502 || res.status === 500;
      if (retryable && retriesLeft > 0) {
        return postLarryMove(payload, retriesLeft - 1);
      }
      var err = new Error(
        res.status === 504
          ? 'Larry took too long. Tap Retry to try again.'
          : (data && data.error ? data.error : 'Request failed')
      );
      err.status = res.status;
      throw err;
    });
  });
}

var LARRY_MOVE_ICONS = {
  lineup: '\u{1F504}',
  add_drop: '\u{1F501}',
  ir: '\u{1F3E5}',
  hold: '\u{270B}',
  stream: '\u{26A1}'
};

// The card re-renders itself only. Calling render() here would rebuild the
// whole Roster tab and lose date-nav and search state.
function renderLarryMoveCard() {
  var el = document.getElementById('larry-move-card');
  if (!el) return;
  el.innerHTML = larryMoveCardHtml();
}

function larryMoveCardHtml() {
  // Pre-draft state wins over everything: there is genuinely nothing to
  // say until there is a roster.
  if (larryMoveIsPreDraft()) {
    var when = larryMoveDraftDateStr();
    return '<div class="card"><div class="card-header">Larry\'s Move</div>' +
      '<div style="padding:12px" class="text-sm">' +
      (when
        ? 'Your draft is ' + esc(when) + '. Larry\'s Move starts once you have a roster.'
        : 'Larry\'s Move starts once you have a roster.') +
      '</div></div>';
  }

  if (_larryMoveLoading) {
    return '<div class="card"><div class="card-header">Larry\'s Move</div>' +
      '<div style="padding:16px;text-align:center" aria-live="polite">' +
      '<div class="typing-dots"><span>.</span><span>.</span><span>.</span></div>' +
      '<div class="text-xs muted" style="margin-top:6px">' + esc(_larryMoveStatus || 'Larry is thinking...') + '</div></div></div>';
  }

  if (_larryMoveError) {
    return '<div class="card"><div class="card-header">Larry\'s Move</div>' +
      '<div style="padding:12px" role="alert">' +
      '<p class="text-sm">' + esc(_larryMoveError) + '</p>' +
      larryMoveFallbackHtml() +
      '<button class="btn btn-primary" style="min-height:44px;margin-top:8px" ' +
      'onclick="requestLarryMove(false)">Try again</button></div></div>';
  }

  var cache = larryMoveCache();
  if (!cache || !cache.result) return renderLarryMoveButton();
  var m = cache.result;
  var changed = MatchupMemory.moveChanges(larryMovePlansNext());
  var stale = changed.length > 0;

  // The whole answer collapses to its header and headline once read, so it
  // does not push the roster down the page for the rest of the day.
  var collapsed = isSectionCollapsed('larryMoveCard');
  var html = '<div class="card">';
  html += '<button type="button" class="card-header larry-move-toggle" ' +
    'aria-expanded="' + (collapsed ? 'false' : 'true') + '" ' +
    'onclick="toggleLarryMoveCard()">' +
    '<span>Larry\'s Move' +
    (stale ? ' <span class="text-xs muted">(something changed)</span>' : '') + '</span>' +
    '<span class="larry-move-chevron" aria-hidden="true">' + (collapsed ? '\u25B8' : '\u25BE') + '</span></button>';
  if (collapsed) {
    html += '<div style="padding:4px 12px 12px;cursor:pointer" onclick="toggleLarryMoveCard()">' +
      '<p class="larry-move-headline-collapsed">' + esc(m.headline) + '</p></div></div>';
    return html;
  }
  html += '<div style="padding:12px">';

  if (stale) {
    html += '<div class="mm-changed"><strong>Since this advice:</strong> ' +
      changed.slice(0, 4).map(function(c) { return esc(c.text); }).join(' ') + '</div>';
  }
  html += '<p style="font-size:1rem;font-weight:600;margin:0 0 10px">' + esc(m.headline) + '</p>';
  html += MatchupMemory.pivotHtml(m.pivot);
  if (m.goingFor && m.goingFor.length) {
    html += '<p class="text-xs muted" style="margin:0 0 10px">Going for: ' + esc(m.goingFor.join(', ')) + '</p>';
  }

  if (!m.noMove && m.actions && m.actions.length) {
    html += '<div class="larry-move-actions">';
    m.actions.forEach(function(a, i) {
      var icon = LARRY_MOVE_ICONS[a.type] || '\u{1F4A1}';
      var detailId = 'larry-move-detail-' + i;
      html += '<div class="larry-move-action">';
      html += '<button type="button" class="larry-move-row" style="min-height:44px" ' +
        'aria-expanded="false" aria-controls="' + detailId + '" ' +
        'onclick="toggleLarryMoveDetail(this, \'' + detailId + '\')">';
      html += '<span class="larry-move-icon">' + icon + '</span>';
      html += '<span class="larry-move-text"><strong>' + esc(a.action) + '</strong>';
      html += '<span class="text-xs muted">' + esc(a.reason) + '</span>';
      // From the schedule, not from the model. Skipped when it is the reason.
      if (a.games && a.games !== a.reason) html += '<span class="text-xs muted">' + esc(a.games) + '</span>';
      html += '</span>';
      html += '<span class="larry-move-chevron">\u{203A}</span>';
      html += '</button>';
      html += '<div class="larry-move-detail" id="' + detailId + '" hidden>' +
        esc(a.detail || '') + '</div>';
      html += '</div>';
    });
    html += '</div>';
  }

  // "Why" collapses by default and remembers its state.
  var whyCollapsed = isSectionCollapsed('larryMoveWhy');
  html += '<div style="margin-top:10px">';
  html += '<button type="button" class="btn btn-sm btn-secondary" style="min-height:44px" ' +
    'aria-expanded="' + (whyCollapsed ? 'false' : 'true') + '" ' +
    'onclick="toggleSection(\'larryMoveWhy\');renderLarryMoveCard()">' +
    (whyCollapsed ? 'Why?' : 'Hide why') + '</button>';
  if (!whyCollapsed) {
    var mr = m.matchupRead || {};
    html += '<div style="margin-top:10px;font-size:0.85rem">';
    html += '<p>' + esc(mr.summary || '') + '</p>';
    if (mr.winning && mr.winning.length) {
      html += '<p><strong>Winning:</strong> ' + esc(mr.winning.join(', ')) + '</p>';
    }
    if (mr.close && mr.close.length) {
      html += '<p><strong>Close:</strong> ' + esc(mr.close.join(', ')) + '</p>';
    }
    if (mr.losing && mr.losing.length) {
      html += '<p><strong>Losing:</strong> ' + esc(mr.losing.join(', ')) + '</p>';
    }
    if (m.risks && m.risks.length) {
      html += '<p><strong>Risks</strong></p><ul>';
      m.risks.forEach(function(r) { html += '<li>' + esc(r) + '</li>'; });
      html += '</ul>';
    }
    if (m.wouldChangeIf && m.wouldChangeIf.length) {
      html += '<p><strong>What would change this</strong></p><ul>';
      m.wouldChangeIf.forEach(function(r) { html += '<li>' + esc(r) + '</li>'; });
      html += '</ul>';
    }
    var du = m.dataUsed || {};
    if (du.acquisitions) {
      html += '<p class="text-xs muted">Pickups: ' + esc(du.acquisitions) + '</p>';
    }
    html += '<p class="text-xs muted">Confidence: ' + esc(m.confidence || 'medium') + '</p>';
    var earlier = MatchupMemory.historyHtml('move', larryMovePlansNext());
    if (earlier) html += '<p><strong>Also said this matchup</strong></p>' + earlier;
    html += '</div>';
  }
  html += '</div>';

  html += '<div class="text-xs muted" style="margin-top:10px;display:flex;' +
    'align-items:center;gap:8px;flex-wrap:wrap">';
  html += '<span>Based on sync at ' +
    esc(cache.syncedAt ? new Date(cache.syncedAt).toLocaleTimeString() : 'unknown') + '</span>';
  html += '<button class="btn btn-sm btn-secondary" style="min-height:44px" ' +
    'onclick="requestLarryMove(false)">' + (stale ? 'Update the advice' : 'Check again') + '</button>';
  if (_larryMoveCheckedAt && !stale) {
    html += '<span>Checked ' + esc(_larryMoveCheckedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) +
      '. Nothing that matters has changed, so this still stands.</span>' +
      '<button class="btn btn-sm btn-secondary" style="min-height:44px" onclick="requestLarryMove(true)">Ask again anyway</button>';
  }
  html += '</div>';

  html += '</div></div>';
  return html;
}

// Collapse or expand the answer card without rebuilding the whole tab
// (toggleSection re-renders everything and loses scroll position).
function toggleLarryMoveCard() {
  S.prefs.collapsedSections = S.prefs.collapsedSections || {};
  S.prefs.collapsedSections.larryMoveCard = !S.prefs.collapsedSections.larryMoveCard;
  autosave();
  renderLarryMoveCard();
}

function toggleLarryMoveDetail(btn, id) {
  var el = document.getElementById(id);
  if (!el) return;
  var open = !el.hidden;
  el.hidden = open;
  btn.setAttribute('aria-expanded', open ? 'false' : 'true');
}

// When the AI call fails, the engine's own top suggestions are still worth
// showing: they are computed locally and never depend on the network.
function larryMoveFallbackHtml() {
  var recs;
  try {
    recs = Engines.generateRecommendations(S.myTeam.players || [], S.allPlayers || []);
  } catch (e) {
    return '';
  }
  var list = [];
  var seen = {};
  (Array.isArray(recs) ? recs : []).forEach(function(r) {
    if (list.length >= 2 || !r || !r.player || seen[r.player.id]) return;
    seen[r.player.id] = true;
    list.push('Add ' + (r.player.name || '') + (r.dropPlayer ? ', drop ' + (r.dropPlayer.name || '') : ''));
  });
  if (!list.length) return '';
  return '<div class="text-xs muted" style="margin-top:6px">Meanwhile, Larry\'s numbers suggest:</div>' +
    '<ul class="text-sm" style="margin:4px 0 0 18px">' +
    list.map(function(s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
}

// The call to action at the top of the Roster tab. A full-width button
// with a label, because the old 20px logo was not recognisable as one.
function renderLarryMoveButton() {
  var stale = larryMoveIsStale();
  return '<button id="larry-move-btn" type="button" class="larry-move-cta' +
    (stale ? ' pulse-once' : '') + '" onclick="requestLarryMove(false)" ' +
    'aria-label="Get Larry\'s Move: what to do today to win this matchup">' +
    '<span class="larry-move-cta-icon">' + getLarryAvatar(36) + '</span>' +
    '<span class="larry-move-cta-text"><strong>Get Larry\'s Move</strong>' +
    '<span>What to do today to win this matchup</span></span>' +
    '<span class="larry-move-cta-arrow">\u203A</span></button>';
}
