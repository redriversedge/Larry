// ============================================================
// LARRY -- MATCHUP MEMORY
// What Larry already told the owner this matchup, so the next answer builds
// on it and a change of plan comes with a reason.
//
// This does not work out any advice. Larry's Move and the Game Plan do that
// exactly as before; this keeps what they said, notices what has changed
// since, and hands both to the next request.
//
// One record per league, team and matchup, in S.matchupMemory:
//   log    every piece of advice: when, which feature, the headline, the
//          categories it was going for, and the pivot if there was one
//   move   the last Larry's Move, with the facts it was based on
//   plan   the last Game Plan (the same object as S.gamePlan)
//   calls  the owner's own calls ("Punt AST")
// A new matchup is a new record, so nothing carries over.
//
// The record is also saved on the server (/api/matchup-memory) so a second
// device starts from the same advice. If that is unreachable, this device's
// own copy still works.
// ============================================================

var MatchupMemory = (function() {
  var API = '/api/matchup-memory';
  var MAX_LOG = 12;
  var MAX_RECORDS = 4;
  // A category's win chance has to move this far to count as news. Smaller
  // moves happen on every sync.
  var WIN_SHIFT = 15;
  // Matches LARRY_CORE_RANK. The wider band stops a player who drifts from
  // 76 to 75 from looking like someone just dropped him.
  var TOP_FREE_AGENT = 75;
  var TOP_FREE_AGENT_SEEN = 90;

  var _pulledAt = {};   // key -> time of the last load from the server
  var _pulling = {};    // key -> promise in flight

  // ---------- records ----------
  function period(next) {
    return (Number(S.league && S.league.currentMatchupPeriod) || 0) + (next ? 1 : 0);
  }

  function keyFor(next) {
    var league = String((S.espn && S.espn.leagueId) || '');
    var team = Number(S.myTeam && S.myTeam.teamId) || 0;
    var mp = period(next);
    if (!league || !team || !mp) return '';
    return [Number(S.league.seasonId) || 0, league, team, mp].join('|');
  }

  function all() {
    if (!S.matchupMemory || typeof S.matchupMemory !== 'object') S.matchupMemory = {};
    return S.matchupMemory;
  }

  function get(key) { return (key && all()[key]) || null; }

  // How far the server checked a Move: 1 is drops and game days (Dec 30
  // 2026), 2 is also injured players and unnamed pickups (Dec 31 2026).
  // Before each, a real Move told the owner something untrue. Such a Move is not advice to stand by: the card asks
  // again, and Claude is told what it recommended but not the reasons.
  var CHECKS = 2;
  function checkedMove(rec) {
    var m = rec && rec.move;
    return m && m.result && m.result.checked >= CHECKS ? m : null;
  }

  // One log entry, without the reasons nothing checked.
  function trusted(e) {
    if (e.from !== 'move' || e.checked >= CHECKS) return e;
    return Object.assign({}, e, { why: [], pivot: null });
  }

  function ensure(key) {
    if (!key) return null;
    var m = all();
    if (!m[key]) m[key] = { v: 1, at: new Date().toISOString(), log: [], move: null, plan: null, calls: null };
    var keys = Object.keys(m).sort(function(a, b) { return String(m[b].at).localeCompare(String(m[a].at)); });
    keys.slice(MAX_RECORDS).forEach(function(k) { if (k !== key) delete m[k]; });
    return m[key];
  }

  // ---------- the facts advice rests on ----------
  function full(stub) {
    var f = Engines.enrichPlayer(stub);
    return f && f !== stub ? Object.assign({}, f, { slotId: stub.slotId }) : stub;
  }

  // Games still being played, including last night's late ones after
  // midnight. Until they end, ESPN's score is partial and the projection has
  // already stopped counting them, so every win chance is off.
  function gamesOn(now) {
    now = now || new Date();
    if (matchupPhase(now).phase === 'live') return true;
    var y = localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
    var mins = now.getHours() * 60 + now.getMinutes() + 24 * 60;
    var lookup = S.scheduleLookup || {};
    return Object.keys(lookup).some(function(tid) {
      return (lookup[tid] || []).some(function(g) {
        if (!g || g.date !== y) return false;
        var tip = tipMinutes(g.timeLocal);
        return tip !== null && mins < tip + GAME_LENGTH_MINUTES;
      });
    });
  }

  function winPct() {
    var wp = (S.matchup && S.matchup.strategy && S.matchup.strategy.winProb) || null;
    if (!wp) return null;
    var out = {};
    getOrderedCategories().forEach(function(c) {
      if (typeof wp[c.abbr] === 'number') out[c.abbr] = Math.round(wp[c.abbr] * 100);
    });
    return out;
  }

  function slotKind(slotId) { return slotId === 13 ? 'IR' : (slotId === 12 ? 'bench' : 'lineup'); }

  function facts() {
    var ph = matchupPhase();
    var live = gamesOn();
    var mine = {}, theirs = {};
    ((S.myTeam && S.myTeam.players) || []).map(full).forEach(function(p) {
      mine[p.id] = { n: p.name, s: Engines.normalizeInjuryStatus(p.injuryStatus), l: slotKind(p.slotId) };
    });
    if (!ph.nextMatchup) {
      var opp = (S.teams || []).find(function(t) { return t.teamId === S.matchup.opponentTeamId; });
      ((opp && opp.players) || []).map(full).forEach(function(p) {
        theirs[p.id] = { n: p.name, s: Engines.normalizeInjuryStatus(p.injuryStatus) };
      });
    }
    return {
      planDate: ph.planDate,
      live: live,
      mine: mine,
      theirs: theirs,
      used: pickupAllowance().used,
      win: live || ph.nextMatchup ? null : winPct(),
      free: (S.allPlayers || []).filter(function(p) {
        return p.onTeamId === 0 && !p.noEvidence && p.durantRank && p.durantRank <= TOP_FREE_AGENT_SEEN;
      }).map(function(p) { return p.id; }).slice(0, 40),
      calls: callTexts()
    };
  }

  function callTexts() {
    return typeof GamePlan !== 'undefined' ? (GamePlan.summary().intents || []) : [];
  }

  function statusWord(s) {
    return s === 'OUT' ? 'out' : (s === 'GTD' ? 'a game-time decision' : 'healthy');
  }

  function findByName(name) {
    var n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    return (S.allPlayers || []).find(function(p) { return String(p.name || '').toLowerCase() === n; }) || null;
  }

  // Everything since `was` that could change advice, as plain sentences.
  // Empty means asking again should get the same answer.
  // move (optional): the Move given then, to check the players it named.
  function changes(was, move) {
    if (!was) return [];
    var now = facts();
    var out = [];
    function add(kind, text) { out.push({ kind: kind, text: text }); }

    if (was.planDate !== now.planDate) add('day', 'That advice was for ' + shortDayLabel(was.planDate) + '.');
    else if (was.live && !now.live) add('day', 'The games are over and the scores are final.');

    Object.keys(now.mine).forEach(function(id) {
      var a = was.mine[id], b = now.mine[id];
      if (!a) { add('move', 'You added ' + b.n + '.'); return; }
      if (a.s !== b.s) add('injury', b.n + ' went from ' + statusWord(a.s) + ' to ' + statusWord(b.s) + '.');
      if (a.l !== b.l && was.planDate === now.planDate) {
        add('move', 'You moved ' + b.n + (b.l === 'lineup' ? ' into the lineup.' : ' to ' + (b.l === 'IR' ? 'IR.' : 'the bench.')));
      }
    });
    Object.keys(was.mine).forEach(function(id) {
      if (!now.mine[id]) add('move', 'You dropped ' + was.mine[id].n + '.');
    });

    // The opponent's players only matter here when a good one starts or
    // stops playing.
    Object.keys(now.theirs).forEach(function(id) {
      var a = was.theirs[id], b = now.theirs[id];
      if (!a || (a.s === 'OUT') === (b.s === 'OUT')) return;
      var p = (S.allPlayers || []).find(function(x) { return String(x.id) === String(id); });
      if (!p || p.noEvidence || !p.durantRank || p.durantRank > TOP_FREE_AGENT) return;
      add('opponent', 'Their ' + b.n + (b.s === 'OUT' ? ' is now out.' : ' is back.'));
    });

    var named = {};
    ((move && move.actions) || []).forEach(function(a) {
      if (a.type !== 'add_drop' && a.type !== 'stream') return;
      var p = findByName(a.players && a.players.in);
      if (!p || named[p.id] || now.mine[p.id]) return;
      named[p.id] = true;
      if (p.onTeamId > 0) add('target', p.name + ' is no longer a free agent.');
      else if (Engines.normalizeInjuryStatus(p.injuryStatus) === 'OUT') add('target', p.name + ' is now out.');
    });

    (S.allPlayers || []).forEach(function(p) {
      if (p.onTeamId !== 0 || p.noEvidence || !p.durantRank || p.durantRank > TOP_FREE_AGENT) return;
      if ((was.free || []).indexOf(p.id) >= 0 || was.mine[p.id] || !Engines.isValidAddCandidate(p)) return;
      add('target', p.name + ' (Larry rank #' + p.durantRank + ') is now a free agent.');
    });

    if (was.win && now.win) {
      Object.keys(now.win).forEach(function(c) {
        if (was.win[c] === undefined || Math.abs(now.win[c] - was.win[c]) < WIN_SHIFT) return;
        add('category', 'Your chance to win ' + c + ' went from ' + was.win[c] + '% to ' + now.win[c] + '%.');
      });
    }

    now.calls.forEach(function(t) { if ((was.calls || []).indexOf(t) < 0) add('call', 'You told Larry: ' + t + '.'); });
    (was.calls || []).forEach(function(t) { if (now.calls.indexOf(t) < 0) add('call', 'You took back: ' + t + '.'); });
    return out;
  }

  // ---------- writing ----------
  // Taken when a request STARTS, because a sync can land while Larry is
  // still answering and the answer is about the numbers he was sent. Games in
  // progress give no win chances, so the last good ones are kept.
  function snapshot(from, next) {
    var key = keyFor(next);
    var rec = get(key);
    var f = facts();
    var prev = rec && ((rec[from] && rec[from].facts) || (rec.plan && rec.plan.facts) || (checkedMove(rec) && rec.move.facts));
    if (!f.win && !next && prev && prev.win) f.win = prev.win;
    return { key: key, facts: f };
  }

  function note(rec, entry) {
    entry.at = entry.at || new Date().toISOString();
    entry.id = entry.from + ':' + entry.at;
    rec.log = rec.log.concat([entry]).slice(-MAX_LOG);
    rec.at = entry.at;
  }

  function saveMove(result, snap) {
    var rec = ensure(snap.key);
    if (!rec) return;
    note(rec, {
      from: 'move', headline: result.headline || '',
      goingFor: result.goingFor || [], lettingGo: [],
      did: (result.actions || []).map(function(a) { return a.action; }).slice(0, 3),
      // Kept so chat can still say why on Thursday about a move from Monday.
      why: (result.actions || []).map(function(a) { return String(a.reason || '').slice(0, 200); }).slice(0, 3),
      pivot: result.pivot || null, win: snap.facts.win, checked: Number(result.checked) || 0
    });
    rec.move = { at: rec.at, syncedAt: (S.espn && S.espn.lastSync) || '', facts: snap.facts, result: result };
    autosave();
    push(snap.key);
  }

  var GOING = ['Fight for it', 'Chase', 'Chase late'];

  // gp is S.gamePlan, already holding the new version.
  function savePlan(gp, snap) {
    var rec = ensure(snap.key);
    if (!rec) return;
    gp.key = snap.key;
    gp.facts = snap.facts;
    var cats = (gp.plan && gp.plan.categories) || [];
    note(rec, {
      from: 'plan', at: gp.generatedAt, headline: gp.plan.headline || '',
      goingFor: cats.filter(function(c) { return GOING.indexOf(c.label) >= 0; }).map(function(c) { return c.cat; }),
      lettingGo: cats.filter(function(c) { return c.label === 'Let it go'; }).map(function(c) { return c.cat; }),
      did: [], pivot: gp.plan.pivot || null, win: gp.facts.win
    });
    rec.plan = gp;
    autosave();
    push(snap.key);
  }

  function saveCalls(list) {
    var key = keyFor(false);
    var rec = ensure(key);
    if (!rec) return;
    rec.at = new Date().toISOString();
    rec.calls = { at: rec.at, list: list };
    push(key);
  }

  // ---------- reading ----------
  function lastMove(next) {
    return checkedMove(get(keyFor(next)));
  }

  function moveChanges(next) {
    var m = lastMove(next);
    return m ? changes(m.facts, m.result) : [];
  }

  function planChanges() {
    var rec = get(keyFor(false));
    return rec && rec.plan && rec.plan.facts ? changes(rec.plan.facts) : null;
  }

  function whenLabel(iso) {
    return new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  }

  // What goes to the model: the last few pieces of advice, one line each,
  // and what changed since. Kept short because every line is paid for.
  function forPrompt(asking, next) {
    var rec = get(keyFor(next));
    if (!rec || !rec.log.length) return null;
    var move = checkedMove(rec), plan = rec.plan;
    var since = [];
    if (move && (asking === 'move' || !plan || !plan.facts)) since = changes(move.facts, move.result);
    else if (plan && plan.facts) since = changes(plan.facts);
    return {
      advice: rec.log.slice(-5).map(trusted).map(function(e) {
        return {
          when: whenLabel(e.at), from: e.from, headline: e.headline,
          goingFor: e.goingFor, lettingGo: e.lettingGo, did: e.did, win: e.win || null,
          pivot: e.pivot ? e.pivot.now : ''
        };
      }),
      changed: since.map(function(c) { return c.text; }).slice(0, 10),
      gamesOn: gamesOn()
    };
  }

  // ---------- chat ----------
  function texts(list) { return list.map(function(c) { return c.text; }).slice(0, 8); }

  function moveForChat(rec) {
    var m = checkedMove(rec), r = m && m.result;
    if (!r) return null;
    return {
      given: whenLabel(m.at), day: shortDayLabel(m.facts.planDate), headline: r.headline,
      actions: (r.actions || []).map(function(a) { return { action: a.action, reason: a.reason, detail: a.detail, games: a.games }; }),
      read: (r.matchupRead || {}).summary || '', goingFor: r.goingFor || [],
      risks: r.risks || [], wouldChangeIf: r.wouldChangeIf || [], pivot: r.pivot || null,
      since: texts(changes(m.facts, r))
    };
  }

  function planForChat(rec) {
    var g = rec && rec.plan, p = g && g.plan;
    if (!p) return null;
    return {
      given: whenLabel(g.generatedAt), headline: p.headline, gamesNote: p.gamesNote,
      categories: p.categories || [], categoriesNote: p.categoriesNote,
      steps: (p.pickupSteps || []).map(function(s) {
        return { when: s.when, title: s.title, detail: s.detail, status: s.status, needCats: s.needCats, waitNote: s.waitNote };
      }),
      pivot: p.pivot || null, since: g.facts ? texts(changes(g.facts)) : []
    };
  }

  // Chat is the same Larry, so it gets the Move and Game Plan the owner is
  // looking at, with the reasons given, and not only their headlines. A null
  // move or plan means it has not been run for this matchup, and chat says so.
  function forChat() {
    var key = keyFor(false);
    if (!key) return null;
    var rec = get(key);
    var shown = [checkedMove(rec) && 'move:' + rec.move.at, rec && rec.plan && 'plan:' + rec.plan.generatedAt];
    return {
      move: moveForChat(rec),
      plan: planForChat(rec),
      // On the last night the card has moved on to the next matchup.
      nextMove: matchupPhase().nextMatchup ? moveForChat(get(keyFor(true))) : null,
      earlier: (rec ? rec.log : []).filter(function(e) { return shown.indexOf(e.from + ':' + e.at) < 0; })
        .slice(-6).map(trusted).map(function(e) {
          return { when: whenLabel(e.at), from: e.from, headline: e.headline, goingFor: e.goingFor,
            lettingGo: e.lettingGo, did: e.did, why: e.why || [], win: e.win || null, pivot: e.pivot };
        }),
      gamesOn: gamesOn()
    };
  }

  // ---------- screen ----------
  function pivotHtml(p) {
    if (!p || !p.now) return '';
    function row(label, text) {
      return text ? '<div class="mm-row"><span>' + label + '</span><span>' + esc(text) + '</span></div>' : '';
    }
    return '<div class="mm-pivot"><div class="mm-pivot-title">Change of plan</div>' +
      row('Before', p.before) + row('What changed', p.changed) + row('Now', p.now) + '</div>';
  }

  // Everything else Larry has said this matchup, newest first. `from` is the
  // feature asking, whose latest advice is already on screen.
  function historyHtml(from, next) {
    var rec = get(keyFor(next));
    var shown = rec && (from === 'plan' ? rec.plan && rec.plan.generatedAt : checkedMove(rec) && rec.move.at);
    var list = rec ? rec.log.filter(function(e) { return !(e.from === from && e.at === shown); }).map(trusted).reverse() : [];
    if (!list.length) return '';
    return '<div class="mm-history">' + list.map(function(e) {
      return '<div class="mm-row"><span>' + esc(whenLabel(e.at)) + '</span><span>' +
        '<strong>' + (e.from === 'plan' ? 'Game Plan' : 'Larry\'s Move') + ':</strong> ' + esc(e.headline) +
        (e.pivot && e.pivot.now ? ' <em>Changed: ' + esc(e.pivot.changed || e.pivot.now) + '</em>' : '') +
        '</span></div>';
    }).join('') + '</div>';
  }

  // ---------- other devices ----------
  function request(action, key, record) {
    var parts = key.split('|');
    var body = {
      action: action, season: parts[0], leagueId: parts[1], teamId: Number(parts[2]), matchup: Number(parts[3])
    };
    if (record) body.record = record;
    // A device opened from a league link is known by its cookie. Any other
    // proves who it is with the ESPN login it already uses for every sync.
    if (!(S.espn && S.espn.pass)) {
      if (!S.espn || !S.espn.espnS2 || !S.espn.swid) return Promise.resolve(null);
      body.login = { espnS2: S.espn.espnS2, swid: S.espn.swid };
    }
    return fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }).then(function(resp) { return resp.ok ? resp.json() : null; })
      .then(function(data) { return data && data.ok ? data : null; })
      .catch(function() { return null; });
  }

  function later(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return String(b.at || b.generatedAt) > String(a.at || a.generatedAt) ? b : a;
  }

  // Fold the server's copy into this device's. Returns true if it added
  // anything.
  function adopt(key, theirs) {
    if (!theirs || !Array.isArray(theirs.log)) return false;
    var rec = ensure(key);
    var had = JSON.stringify([rec.log, rec.move && rec.move.at, rec.plan && rec.plan.generatedAt, rec.calls]);
    var seen = {};
    rec.log = rec.log.concat(theirs.log).filter(function(e) {
      if (!e || !e.id || seen[e.id]) return false;
      seen[e.id] = true;
      return true;
    }).sort(function(a, b) { return String(a.at).localeCompare(String(b.at)); }).slice(-MAX_LOG);
    rec.move = later(rec.move, theirs.move);
    rec.plan = later(rec.plan, theirs.plan);
    rec.calls = later(rec.calls, theirs.calls);
    if (String(theirs.at) > String(rec.at)) rec.at = theirs.at;
    if (key === keyFor(false) && typeof GamePlan !== 'undefined') GamePlan.adopt(rec.plan, rec.calls);
    autosave();
    return JSON.stringify([rec.log, rec.move && rec.move.at, rec.plan && rec.plan.generatedAt, rec.calls]) !== had;
  }

  function push(key) {
    var rec = get(key);
    if (!rec) return Promise.resolve();
    return request('save', key, rec).then(function(data) { if (data) adopt(key, data.record); });
  }

  // Load the server's copy unless that happened within maxAgeMs. Never
  // rejects, and never holds a request up for more than a few seconds.
  function pull(next, maxAgeMs) {
    var key = keyFor(next);
    if (!key || Date.now() - (_pulledAt[key] || 0) < maxAgeMs) return Promise.resolve(false);
    if (!_pulling[key]) {
      _pulling[key] = request('load', key).then(function(data) {
        delete _pulling[key];
        // A failed load waits its turn too, or it would be retried on every
        // sync while the server is down.
        _pulledAt[key] = Date.now();
        return data ? adopt(key, data.record) : false;
      });
    }
    return Promise.race([_pulling[key], new Promise(function(resolve) {
      setTimeout(function() { resolve(false); }, 3000);
    })]);
  }

  // After each sync: pick up advice given on another device.
  function afterSync() {
    var next = matchupPhase().nextMatchup;
    pull(next, 10 * 60 * 1000).then(function(changed) {
      if (!changed) return;
      if (typeof renderLarryMoveCard === 'function') renderLarryMoveCard();
      if (typeof GamePlan !== 'undefined') GamePlan.repaint();
    });
  }

  return {
    keyFor: keyFor, snapshot: snapshot, saveMove: saveMove, savePlan: savePlan, saveCalls: saveCalls,
    lastMove: lastMove, moveChanges: moveChanges, planChanges: planChanges,
    forPrompt: forPrompt, forChat: forChat, pivotHtml: pivotHtml, historyHtml: historyHtml,
    pull: pull, afterSync: afterSync,
    _internal: { facts: facts, changes: changes, adopt: adopt, get: get, gamesOn: gamesOn }
  };
})();
