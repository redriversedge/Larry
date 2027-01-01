// ============================================================
// LARRY v3.0 -- CORE MODULE
// State management, setup flow, navigation, utilities
// ============================================================

var S = null;
var SAVE_TIMER = null;
var SYNC_TIMER = null;
// Set while a sync is running, so the service-worker update handler knows
// not to reload the page out from under it.
var SYNC_IN_PROGRESS = false;
var AUTO_REFRESH_TIMER = null;

// --- STAT ORDER: enforced everywhere ---
var STAT_ORDER = ['REB','AST','STL','BLK','PTS','3PM','FG%','FT%','TO','DD','TD'];

function getOrderedCategories() {
  if (!S || !S.league || !S.league.categories) return [];
  var ordered = [];
  STAT_ORDER.forEach(function(abbr) {
    var cat = S.league.categories.find(function(c) { return c.abbr === abbr; });
    if (cat) ordered.push(cat);
  });
  // Append any league cats not in STAT_ORDER
  S.league.categories.forEach(function(c) {
    if (!ordered.find(function(o) { return o.abbr === c.abbr; })) ordered.push(c);
  });
  return ordered;
}

// --- ESPN MAPPINGS ---
// ESPN stat id -> category abbreviation.
//
// Ids 13-16 and 40-41 were previously mapped wrong. Verified against Jokic in
// a real snapshot: the old map produced FGM 480 on FGA 399 (more makes than
// attempts), and its "FTM/FTA" of 644/1132 came out to .5689, which was
// exactly his stored FG%. Id 40 held 2265, which is 65 games x 34.85 minutes,
// i.e. total minutes rather than offensive rebounds.
//
// Correct: 13=FGM, 14=FGA, 15=FTM, 16=FTA, 40=MIN, 41=GS, 42=GP. OREB and
// DREB are dropped rather than guessed; their ids are unconfirmed.
//
// The five scored categories (0, 1, 2, 3, 6) were always correct, so this
// only affects display columns.
var ESPN_STAT_MAP = {0:'PTS',1:'BLK',2:'STL',3:'AST',6:'REB',17:'3PM',19:'FG%',20:'FT%',11:'TO',37:'DD',39:'TD',13:'FGM',14:'FGA',15:'FTM',16:'FTA',40:'MIN',41:'GS',42:'GP'};
var ESPN_STAT_REVERSE = {};
Object.keys(ESPN_STAT_MAP).forEach(function(k){ ESPN_STAT_REVERSE[ESPN_STAT_MAP[k]] = parseInt(k); });

var ESPN_SLOT_MAP = {0:'PG',1:'SG',2:'SF',3:'PF',4:'C',5:'G',6:'F',7:'SG/SF',8:'G/F',9:'PF/C',10:'F/C',11:'UTIL',12:'BE',13:'IR'};
var ESPN_SLOT_REVERSE = {};
Object.keys(ESPN_SLOT_MAP).forEach(function(k){ ESPN_SLOT_REVERSE[ESPN_SLOT_MAP[k]] = parseInt(k); });

var ESPN_POS_MAP = {1:'PG',2:'SG',3:'SF',4:'PF',5:'C'};
var ESPN_TEAM_MAP = {1:'ATL',2:'BOS',3:'NOP',4:'CHI',5:'CLE',6:'DAL',7:'DEN',8:'DET',9:'GSW',10:'HOU',11:'IND',12:'LAC',13:'LAL',14:'MIA',15:'MIL',16:'MIN',17:'BKN',18:'NYK',19:'ORL',20:'PHI',21:'PHX',22:'POR',23:'SAC',24:'SAS',25:'OKC',26:'UTA',27:'WAS',28:'TOR',29:'MEM',30:'CHA'};
var DEFAULT_CAT_COLORS = {'PTS':'#3b82f6','REB':'#f97316','AST':'#22c55e','STL':'#a855f7','BLK':'#ef4444','3PM':'#06b6d4','FG%':'#8b5cf6','FT%':'#ec4899','TO':'#f43f5e','DD':'#14b8a6','TD':'#eab308'};

var ESPN_TEAM_COLORS = {
  ATL:'#E03A3E',BOS:'#007A33',NOP:'#0C2340',CHI:'#CE1141',CLE:'#860038',
  DAL:'#00538C',DEN:'#0E2240',DET:'#C8102E',GSW:'#1D428A',HOU:'#CE1141',
  IND:'#002D62',LAC:'#C8102E',LAL:'#552583',MIA:'#98002E',MIL:'#00471B',
  MIN:'#0C2340',BKN:'#000000',NYK:'#006BB6',ORL:'#0077C0',PHI:'#006BB6',
  PHX:'#1D1160',POR:'#E03A3E',SAC:'#5A2D81',SAS:'#C4CED4',OKC:'#007AC1',
  UTA:'#002B5C',WAS:'#002B5C',TOR:'#CE1141',MEM:'#5D76A9',CHA:'#1D1160'
};

// --- TAB CONFIG ---
var TABS = [
  { id: 'roster', label: 'Roster', icon: '\u{1F4CB}' },
  { id: 'matchup', label: 'Matchup', icon: '\u{1F3C6}' },
  { id: 'players', label: 'Players', icon: '\u{1F465}' },
  { id: 'larry', label: 'Larry', icon: '\u{1F989}' },
  { id: 'league', label: 'League', icon: '\u{1F3C0}' }
];

// Phase 7 of docs/HANDOFF.md reshaped this menu.
//
// Removed: Draft Center (its tiers were computed from weekly value, so
// "projected round" was meaningless mid-season), and Notifications (the
// page rendered S.notifications, which nothing ever writes to; the one
// genuinely useful alert now lives on the Roster dashboard).
//
// Merged: Standings, Projected Standings and Playoff Projector were three
// pages answering one question. They are now one page with a toggle.
//
// Added: statsTrends, schedule and opponentScout had full renderers that
// no menu entry pointed at, so they were unreachable dead code.
var LEAGUE_MENU = [
  { id: 'draftRoom', label: 'Draft Room', icon: '\u{1F3C0}' },
  { id: 'standings', label: 'Standings', icon: '\u{1F3C6}' },
  { id: 'teamOfWeek', label: 'Team of the Week', icon: '\u{1F947}' },
  { id: 'lastNight', label: 'Last Night', icon: '\u{1F319}' },
  { id: 'rookies', label: 'Rookie Report', icon: '\u{1F331}' },
  { id: 'lmNotes', label: 'LM Notes', icon: '\u{1F4DD}' },
  { id: 'trades', label: 'Trade Center', icon: '\u{1F4E6}' },
  { id: 'teamAnalyzer', label: 'Team Analyzer', icon: '\u{1F50D}' },
  { id: 'opponentScout', label: 'Opponent Scout', icon: '\u{1F575}' },
  { id: 'streaming', label: 'Streaming', icon: '\u{26A1}' },
  { id: 'statsTrends', label: 'Stats & Trends', icon: '\u{1F4C8}' },
  { id: 'projections', label: 'ROS Projections', icon: '\u{1F52E}' },
  { id: 'schedule', label: 'Schedule', icon: '\u{1F4C5}' },
  { id: 'news', label: 'News & Injuries', icon: '\u{1F4F0}' },
  { id: 'timeline', label: 'Season Timeline', icon: '\u{23F3}' },
  { id: 'settings', label: 'Settings & Data', icon: '\u{2699}\u{FE0F}' }
];

// --- SEASON ---
// ESPN's seasonId is the calendar year the season ENDS in: the 2025-26
// season is seasonId 2026. This was hardcoded to 2026, so once the real
// calendar passed into the 2026-27 season the app kept querying last season
// and showed matchup 21 of 21 with the playoffs already clinched.
//
// The NBA season starts in October, so from September onward we are in the
// season that ends next calendar year.
var APP_VERSION = '3.10.0';
var SEASON_START_MONTH = 8; // September, zero-indexed

function computeSeasonId(now) {
  var d = now || new Date();
  return d.getMonth() >= SEASON_START_MONTH ? d.getFullYear() + 1 : d.getFullYear();
}

// --- STATE ---
function initState() {
  return {
    version: APP_VERSION,
    initialized: false,
    setupComplete: false,
    currentTab: 0,
    leagueSubPage: null,
    lastActivity: new Date().toISOString(),
    espn: {
      leagueId: '', espnS2: '', swid: '', connected: false,
      lastSync: null, syncInterval: 2, autoSync: true,
      syncLog: [], syncMethod: 'proxy',
      // Set on a device opened from a league link (js/league-links.js):
      // { label, teamSaved, off }. Such a device holds no ESPN cookies.
      pass: null
    },
    league: {
      name: '', seasonId: computeSeasonId(), segmentId: 0, teamCount: 0,
      scoringType: '', categories: [], rosterSlots: [],
      startingSlots: 0, benchSlots: 0, irSlots: 0,
      acquisitionLimit: -1, matchupPeriodLength: 7,
      playoffTeams: 0, playoffStartMatchup: 0, playoffLength: 0,
      currentMatchupPeriod: 0, currentScoringPeriodId: 0, schedule: []
    },
    myTeam: {
      teamId: 0, name: '', abbrev: '', owner: '',
      record: { wins: 0, losses: 0, ties: 0 },
      pointsFor: 0, pointsAgainst: 0,
      playoffSeed: 0, waiverRank: 0, acquisitionsUsed: 0, acquisitionsTotal: 0,
      players: []
    },
    teams: [],
    matchup: {
      matchupPeriodId: 0, startDate: '', endDate: '',
      myTeamId: 0, opponentTeamId: 0, opponentName: '',
      myScores: {}, oppScores: {},
      myRecord: { wins: 0, losses: 0, ties: 0 },
      daysRemaining: 0, myGamesRemaining: 0, oppGamesRemaining: 0,
      strategy: { locks: [], targets: [], punts: [], categoryWeights: {}, summary: '' }
    },
    allPlayers: [],
    freeAgents: [],
    watchlist: [],
    // Last injury status the user acknowledged per watched player id, so
    // the watchlist can flag a change. See watchlistAlerts in tabs.js.
    watchlistSeen: {},
    notifications: [],
    notifBadgeCount: 0,
    // NBA schedule, fetched once per season from proTeamSchedules_wl and
    // keyed by proTeamId. scheduleSeasonId guards the cache so a rollover
    // refetches instead of reusing last season's dates.
    scheduleLookup: {},
    scheduleSeasonId: 0,
    // Set when a rollover probe finds ESPN has not created the new
    // season's league yet, so the banner can say that instead of telling
    // the user to sync again.
    seasonNotOpen: false,
    needsResync: false,
    resyncReason: '',
    resyncDismissed: false,
    prefs: {
      theme: 'larry-dark',
      defaultStatView: 'season', chartTheme: 'dark',
      collapsedSections: {}, claudeApiKey: '',
      recencyWeight: 0.3,
      // Larry's own Marcel projections instead of ESPN's. OFF because the
      // backtest says ESPN's rates rank players better (value rank
      // correlation 0.839 against 0.794 on a held-out season). The one
      // component that does win is expected games played. Full numbers in
      // docs/PROJECTIONS_BACKTEST.md.
      useLarryProjections: false
    },
    analysisCache: {
      zScores: null, projections: null, tradeTargets: null,
      puntAnalysis: null, lastComputed: null,
      durantComputedAt: null, durantPlayerCount: 0, larryMove: null
    },
    draft: { active: false, picks: [], myPicks: [], draftedIds: [], puntCats: [] }
  };
}

function loadState() {
  try {
    var raw = localStorage.getItem('larry_state');
    if (raw) {
      var loaded = JSON.parse(raw);
      var priorVersion = loaded.version || '3.0.0';
      S = mergeDeep(initState(), loaded);
      migrateState(priorVersion);
      S.version = APP_VERSION;
    } else {
      S = initState();
    }
  } catch (e) {
    console.error('State load failed:', e);
    S = initState();
  }
}

// Visit every stored player object. S.allPlayers, S.teams[].players and
// S.myTeam.players are separate deserialized copies of the same players, so
// a migration that touches one has to touch all three.
function eachStoredPlayer(fn) {
  var all = S.allPlayers || [];
  var i;
  for (i = 0; i < all.length; i++) fn(all[i]);
  for (var t = 0; t < (S.teams || []).length; t++) {
    var roster = (S.teams[t] && S.teams[t].players) || [];
    for (i = 0; i < roster.length; i++) fn(roster[i]);
  }
  var mine = (S.myTeam && S.myTeam.players) || [];
  for (i = 0; i < mine.length; i++) fn(mine[i]);
}

// One-time upgrades for state saved by an older build. Keyed on the version
// that produced the stored object, and written to be safe to run twice.
function migrateState(priorVersion) {
  if (priorVersion === APP_VERSION) return;

  // 3.9.0: stats.<split> changed from season TOTALS to per-game rates, and
  // the ESPN stat id map was corrected. Converting the stored totals keeps
  // the app usable before the next sync; the corrected FG/FT columns only
  // arrive with fresh data, so we also ask for a resync.
  var players = S.allPlayers || [];
  var migrated = 0;
  for (var i = 0; i < players.length; i++) {
    if (ESPNSync.migrateStatsToPerGame(players[i])) migrated++;
  }
  // S.teams[].players and S.myTeam.players are separate deserialized copies.
  for (var t = 0; t < (S.teams || []).length; t++) {
    var roster = S.teams[t].players || [];
    for (var r = 0; r < roster.length; r++) ESPNSync.migrateStatsToPerGame(roster[r]);
  }
  var mine = (S.myTeam && S.myTeam.players) || [];
  for (var m = 0; m < mine.length; m++) ESPNSync.migrateStatsToPerGame(mine[m]);

  // 3.10.0: the preseason board needs projectedRate (projection divided by
  // the games ESPN expects, not by 82) and projectedGP. Both are derivable
  // from the stored projectedSeason totals, so nobody has to resync to get
  // a working board.
  eachStoredPlayer(function(p) { ESPNSync.addProjectedRate(p); });

  if (migrated > 0) {
    S.needsResync = true;
    S.resyncReason = 'Stat handling was corrected. Sync to refresh shooting ' +
      'percentages and real game schedules.';
  }
  // Ranks and projections were computed from the old shape.
  S.analysisCache = S.analysisCache || {};
  S.analysisCache.durantComputedAt = null;
  S.analysisCache.lastComputed = null;
  console.log('Migrated state from ' + priorVersion + ' to ' + APP_VERSION +
    ' (' + migrated + ' players)');
}

// True when the stored season no longer matches the calendar. Drives the
// resync banner so the app stops silently showing last season.
function seasonIsStale() {
  if (!S || !S.league || !S.league.seasonId) return false;
  return S.league.seasonId !== computeSeasonId();
}

// Which resync prompt to show, if any. Season drift wins because it makes
// everything else on screen wrong.
function resyncBannerMessage() {
  if (!S || S.resyncDismissed) return '';
  if (seasonIsStale()) {
    // A probe already established that ESPN has not created the new
    // season's league yet, so telling the user to sync is useless advice;
    // syncing is exactly what discovered this.
    if (S.seasonNotOpen) {
      return "ESPN hasn't opened your " + computeSeasonId() + ' league yet. ' +
        'Showing the ' + S.league.seasonId + ' season until it does.';
    }
    return 'This data is from the ' + S.league.seasonId + ' season. Sync to load ' +
      'the ' + computeSeasonId() + ' season.';
  }
  if (S.needsResync) {
    return S.resyncReason || 'Your saved data needs a refresh. Sync to update it.';
  }
  return '';
}

// True when the banner's action button would accomplish nothing.
function resyncBannerIsInformational() {
  return !!(S && S.seasonNotOpen && seasonIsStale());
}

function renderResyncBanner(message) {
  var html = '<div class="banner banner-warning" style="display:flex;align-items:center;' +
    'gap:8px;padding:10px 12px;margin-bottom:8px;background:var(--bg-input);' +
    'border-left:3px solid var(--warning,#f59e0b);border-radius:8px">' +
    '<div style="flex:1;font-size:13px">' + esc(message) + '</div>';
  // Only offer Sync when syncing would actually change something.
  if (!resyncBannerIsInformational()) {
    html += '<button class="btn btn-sm btn-primary" style="min-height:44px" ' +
      'onclick="dismissResyncBanner();ESPNSync.syncAll()">Sync</button>';
  }
  html += '<button class="btn btn-sm btn-secondary" style="min-height:44px" ' +
    'aria-label="Dismiss" onclick="dismissResyncBanner();render()">Later</button>' +
    '</div>';
  return html;
}

function dismissResyncBanner() {
  S.resyncDismissed = true;
  S.needsResync = false;
  autosave();
}

function saveState() {
  try {
    S.lastActivity = new Date().toISOString();
    localStorage.setItem('larry_state', JSON.stringify(S));
  } catch (e) { console.error('State save failed:', e); }
}

function autosave() {
  if (SAVE_TIMER) clearTimeout(SAVE_TIMER);
  SAVE_TIMER = setTimeout(saveState, 400);
}

function mergeDeep(target, source) {
  var result = Object.assign({}, target);
  for (var key in source) {
    if (source.hasOwnProperty(key)) {
      if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key]) && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
        result[key] = mergeDeep(target[key], source[key]);
      } else {
        result[key] = source[key];
      }
    }
  }
  return result;
}

// --- EXPORT/IMPORT ---
function exportData() {
  var blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = 'larry-backup-' + localDateStr() + '.json'; a.click();
  URL.revokeObjectURL(url);
}

function importData(file) {
  var reader = new FileReader();
  reader.onload = function(e) {
    try {
      var data = JSON.parse(e.target.result);
      S = mergeDeep(initState(), data);
      saveState(); render();
      showToast('Data imported successfully', 'success');
    } catch (err) { showToast('Import failed: ' + err.message, 'error'); }
  };
  reader.readAsText(file);
}

// --- NAVIGATION ---
function switchTab(index) {
  S.currentTab = index;
  S.leagueSubPage = null;
  autosave(); render(); updateNav();
  var tc = document.getElementById('tab-content');
  if (tc) tc.scrollTop = 0;
}

function openLeagueSub(pageId) {
  S.currentTab = 4;
  S.leagueSubPage = pageId;
  autosave(); render(); updateNav();
}

function backToLeagueMenu() {
  S.leagueSubPage = null;
  render();
}

function updateNav() {
  var nav = document.getElementById('bottom-nav');
  if (!nav) return;
  var btns = nav.querySelectorAll('.nav-tab');
  btns.forEach(function(btn, i) { btn.classList.toggle('active', i === S.currentTab); });
  // The Notifications page and its badge were removed in phase 7:
  // S.notifications is never written to, so the count was always zero.
  // The one alert worth having (a free agent better than your worst
  // starter) lives on the Roster dashboard.
  var badge = document.getElementById('notif-badge');
  if (badge) badge.style.display = 'none';
}

function buildNav() {
  var nav = document.getElementById('bottom-nav');
  if (!nav) return;
  var html = '';
  TABS.forEach(function(tab, i) {
    var badge = '';
    if (tab.id === 'league') badge = '<span class="notif-badge" id="notif-badge" style="display:none">0</span>';
    var isLarry = tab.id === 'larry';
    html += '<button class="nav-tab' + (i === S.currentTab ? ' active' : '') + (isLarry ? ' nav-larry' : '') + '" onclick="switchTab(' + i + ')">';
    if (isLarry) {
      html += '<span class="nav-icon larry-glow-wrap"><span class="larry-glow"></span>';
      html += '<img src="assets/larry-logo.svg" class="larry-nav-icon" width="28" height="28" alt="Larry"></span>';
    } else {
      html += '<span class="nav-icon">' + tab.icon + '</span>';
    }
    html += '<span class="nav-label">' + tab.label + '</span>' + badge + '</button>';
  });
  nav.innerHTML = html;
}

// --- KEYBOARD ---
function initKeyboard() {
  document.addEventListener('keydown', function(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.key >= '1' && e.key <= '5') { e.preventDefault(); switchTab(parseInt(e.key) - 1); }
    else if (e.key === '/') { e.preventDefault(); openSearch(); }
    else if (e.key === '?') { e.preventDefault(); toggleHelp(); }
    else if (e.key === 'Escape') { closeSearch(); closePlayerPopup(); closeStatsKey(); }
  });
}

// --- SORT STATE ---
var sortState = {};

function sortTable(tableKey, col, sortDir) {
  var st = sortState[tableKey];
  if (st && st.col === col) { st.dir = st.dir === 'asc' ? 'desc' : 'asc'; }
  else { sortState[tableKey] = { col: col, dir: sortDir || 'desc' }; }
  render();
}

function applySortState(data, tableKey, colAccessor) {
  var st = sortState[tableKey];
  if (!st) return data;
  data.sort(function(a, b) {
    var va = colAccessor(a, st.col);
    var vb = colAccessor(b, st.col);
    if (va === null || va === undefined) va = -Infinity;
    if (vb === null || vb === undefined) vb = -Infinity;
    if (typeof va === 'string') { va = va.toLowerCase(); vb = (vb || '').toLowerCase(); }
    if (st.dir === 'asc') return va > vb ? 1 : va < vb ? -1 : 0;
    return va < vb ? 1 : va > vb ? -1 : 0;
  });
  return data;
}

function sortIcon(tableKey, col) {
  var st = sortState[tableKey];
  if (!st || st.col !== col) return '';
  return st.dir === 'asc' ? ' \u25B2' : ' \u25BC';
}

// --- SECTION COLLAPSE ---
function toggleSection(key) {
  S.prefs.collapsedSections[key] = !S.prefs.collapsedSections[key];
  autosave(); render();
}

function isSectionCollapsed(key) { return !!S.prefs.collapsedSections[key]; }

// --- RENDER SYSTEM ---
function render() {
  var container = document.getElementById('tab-content');
  if (!container) return;
  if (typeof LeagueLinks !== 'undefined' && LeagueLinks.renderScreen(container)) return;
  if (!S.setupComplete) { renderSetup(container); return; }
  if (needsTeamSelection()) { renderTeamSelector(container); return; }
  safeRender(container);
}

function needsTeamSelection() {
  return S.espn.connected && S.teams.length > 0 && S.myTeam.teamId === 0;
}

function safeRender(container) {
  try {
    var renderers = [renderRoster, renderMatchup, renderPlayers, renderChat, renderLeague];
    if (S.currentTab >= 0 && S.currentTab < renderers.length) {
      renderers[S.currentTab](container);
      // Phase 2: prepend the expired-cookies banner if flagged. Done
      // here instead of inside each tab so tabs do not need to know
      // about the cookie-expired state.
      if (S.espn && S.espn.cookieExpired && typeof renderEspnExpiredBanner === 'function') {
        container.insertAdjacentHTML('afterbegin', renderEspnExpiredBanner());
      }
      if (typeof LeagueLinks !== 'undefined') {
        var installTip = LeagueLinks.renderInstallTip();
        if (installTip) container.insertAdjacentHTML('afterbegin', installTip);
      }
      // Same idea for stale data: either the stored season no longer matches
      // the calendar, or a migration reshaped stats that only a sync can
      // fully refresh.
      var resyncMsg = resyncBannerMessage();
      if (resyncMsg) {
        container.insertAdjacentHTML('afterbegin', renderResyncBanner(resyncMsg));
      }
    }
  } catch (e) {
    // Escape the error text. An exception message can carry attacker-shaped
    // content (an ESPN team name that landed in a thrown string, say), and
    // this is the one path that renders it raw into innerHTML.
    container.innerHTML = '<div class="error-card"><h3>Something went wrong</h3><p>' + esc(e.message) + '</p>' +
      '<pre>' + esc((e.stack || '').substring(0, 500)) + '</pre>' +
      '<p>Tab: ' + esc(S.currentTab) + ' | Sub: ' + esc(S.leagueSubPage) + '</p>' +
      '<p>TeamId: ' + S.myTeam.teamId + ' | Players: ' + (S.myTeam.players ? S.myTeam.players.length : 0) + ' | Teams: ' + S.teams.length + '</p>' +
      '<button class="btn btn-primary" onclick="render()">Retry</button> ' +
      '<button class="btn btn-secondary" onclick="switchTab(0)">Go to Roster</button> ' +
      '<button class="btn btn-warning" onclick="changeTeam()">Change Team</button> ' +
      '<button class="btn btn-danger" onclick="if(confirm(\'Reset all data?\')){if(typeof forgetChats===\'function\')forgetChats();S=initState();saveState();render();}">Reset App</button></div>';
  }
}

// --- TEAM SELECTOR (post-setup team change) ---
function renderTeamSelector(container) {
  var html = '<div class="setup-container">';
  html += '<div class="setup-logo"><div class="larry-avatar large">' + getLarryAvatar(80) + '</div>';
  html += '<h1 class="setup-title">Select Your Team</h1>';
  html += '<p class="setup-subtitle">' + esc(S.league.name) + ' &mdash; ' + S.league.teamCount + ' teams</p></div>';
  html += '<div class="setup-card">';
  html += renderTeamList(function(teamId) { return 'selectMyTeam(' + teamId + ')'; });
  html += '<button class="btn btn-secondary btn-full" onclick="resetSetup()" style="margin-top:16px;">Start Over</button>';
  html += '</div></div>';
  container.innerHTML = html;
}

function selectMyTeam(teamId) {
  if (ESPNSync.selectTeam(teamId)) {
    if (ESPNSync._lastLeagueData) ESPNSync.parseMatchup(ESPNSync._lastLeagueData);
    S.myTeam.owner = (S.teams.find(function(t) { return t.teamId === teamId; }) || {}).owner || '';
    saveState(); render(); updateNav();
    showToast('Team selected: ' + S.myTeam.name, 'success');
  } else { showToast('Failed to select team.', 'error'); }
}

function changeTeam() {
  S.myTeam.teamId = 0; S.myTeam.name = ''; S.myTeam.players = [];
  saveState(); render();
}

// --- SHARED TEAM LIST RENDERER ---
function renderTeamList(onclickBuilder) {
  var html = '<div class="team-selector-list">';
  var detectedTeam = S.teams.find(function(t) { return t.isMyTeam; });
  if (detectedTeam) {
    html += '<div class="alert alert-info" style="margin-bottom:10px">Auto-detected your team based on your ESPN account.</div>';
  }
  S.teams.forEach(function(team) {
    var isDetected = detectedTeam && team.teamId === detectedTeam.teamId;
    var record = team.record.wins + '-' + team.record.losses + '-' + team.record.ties;
    html += '<button class="team-selector-item' + (isDetected ? ' detected' : '') + '" onclick="' + onclickBuilder(team.teamId) + '">';
    if (isDetected) html += '<span class="detected-badge">Your Team</span>';
    html += '<div class="team-selector-name">' + esc(team.name) + '</div>';
    html += '<div class="team-selector-meta">';
    if (team.owner) html += '<span>' + esc(team.owner) + '</span> &middot; ';
    html += record + ' &middot; ' + (team.players ? team.players.length : 0) + ' players</div></button>';
  });
  html += '</div>';
  return html;
}

// ============================================================
// SETUP WIZARD (4-step)
// ============================================================
var _setupStep = 1;
var _wizardData = { leagueId: '', espnS2: '', swid: '' };
var _wizardConnecting = false;
var _wizardError = null;
var _wizardConnectTriggered = false;

// --- VALIDATION HELPERS ---
function extractLeagueId(input) {
  if (!input) return '';
  input = input.trim();
  if (/^\d+$/.test(input)) return input;
  var match = input.match(/leagueId=(\d+)/);
  if (match) return match[1];
  match = input.match(/\/league\/(\d+)/);
  if (match) return match[1];
  return input;
}

function validateSWID(value) {
  if (!value) return { valid: false, hint: 'SWID is required' };
  value = value.trim();
  if (!/^\{?[A-Fa-f0-9-]+\}?$/.test(value)) {
    return { valid: false, hint: 'SWID should look like {XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}' };
  }
  if (!value.startsWith('{')) value = '{' + value;
  if (!value.endsWith('}')) value = value + '}';
  return { valid: true, value: value };
}

function validateEspnS2(value) {
  if (!value) return { valid: false, hint: 'espn_s2 is required' };
  value = value.trim();
  if (value.length < 100) {
    return { valid: false, hint: 'espn_s2 looks too short. It\'s usually 200+ characters.' };
  }
  return { valid: true, value: value };
}

function tryParseBothCookies(pastedText) {
  var result = { espnS2: '', swid: '' };
  if (!pastedText) return result;
  var swidMatch = pastedText.match(/SWID\s*[=:]\s*(\{[^}]+\})/i);
  if (swidMatch) result.swid = swidMatch[1];
  var s2Match = pastedText.match(/espn_s2\s*[=:]\s*([A-Za-z0-9%+/=]{100,})/i);
  if (s2Match) {
    try { result.espnS2 = decodeURIComponent(s2Match[1]); }
    catch(e) { result.espnS2 = s2Match[1]; }
  }
  return result;
}

// --- PROGRESS BAR ---
function renderSetupProgress(currentStep) {
  var steps = ['Welcome', 'League ID', 'Cookies', 'Connect'];
  var html = '<div class="setup-progress"><div class="setup-progress-bar">';
  steps.forEach(function(label, i) {
    var stepNum = i + 1;
    var status = stepNum < currentStep ? 'done' : (stepNum === currentStep ? 'active' : 'pending');
    html += '<div class="setup-step-dot ' + status + '">';
    html += '<span class="step-number">' + (status === 'done' ? '&#10003;' : stepNum) + '</span></div>';
    if (i < steps.length - 1) {
      html += '<div class="setup-step-line ' + (stepNum < currentStep ? 'done' : '') + '"></div>';
    }
  });
  html += '</div><div class="setup-progress-labels">';
  steps.forEach(function(label, i) {
    html += '<span class="step-label ' + ((i + 1) === currentStep ? 'active' : '') + '">' + label + '</span>';
  });
  html += '</div></div>';
  return html;
}

// --- MAIN SETUP RENDERER ---
function renderSetup(container) {
  // Pre-fill wizard data from saved state
  if (S.espn.leagueId && !_wizardData.leagueId) _wizardData.leagueId = S.espn.leagueId;
  if (S.espn.espnS2 && !_wizardData.espnS2) _wizardData.espnS2 = S.espn.espnS2;
  if (S.espn.swid && !_wizardData.swid) _wizardData.swid = S.espn.swid;

  // Skip to step 4 if already connected
  if (S.espn.connected && S.teams.length > 0 && !S.setupComplete) {
    _setupStep = 4;
  }

  var html = '<div class="setup-container">';
  html += renderSetupProgress(_setupStep);

  switch (_setupStep) {
    case 1: html += renderSetupStep1(); break;
    case 2: html += renderSetupStep2(); break;
    case 3: html += renderSetupStep3(); break;
    case 4: html += renderSetupStep4(); break;
  }

  html += '</div>';
  container.innerHTML = html;
}

// --- STEP 1: WELCOME + THEME ---
function renderSetupStep1() {
  var html = '<div class="setup-logo">';
  html += '<div class="larry-avatar large">' + getLarryAvatar(120) + '</div>';
  html += '<h1 class="setup-title">Meet Larry</h1>';
  html += '<p class="setup-subtitle">Your AI-powered fantasy basketball command center.<br>Named after the Larry O\'Brien Trophy.</p></div>';
  html += '<div class="setup-card"><h2>Choose Your Theme</h2>';
  html += '<p class="text-sm muted" style="margin-bottom:12px">Pick a color scheme. You can always change this later in Settings.</p>';
  html += renderThemePicker(getCurrentThemeId());
  html += '<button class="btn btn-primary btn-full" onclick="_setupStep=2;render()">Get Started</button>';
  html += '<button class="btn btn-secondary btn-full" style="min-height:44px;margin-top:8px" onclick="LeagueLinks.paste()">I have a Larry link</button></div>';
  return html;
}

// --- STEP 2: LEAGUE ID ---
function renderSetupStep2() {
  var html = '<div class="setup-card"><h2>Your ESPN League</h2>';
  html += '<p class="text-sm muted" style="margin-bottom:16px">Enter your ESPN Fantasy Basketball league ID or paste the full league URL.</p>';
  html += '<div class="form-group"><label>ESPN League ID or URL</label>';
  html += '<input type="text" class="form-input" id="setup-league-id" ';
  html += 'placeholder="e.g. 62378 or paste full ESPN league URL" ';
  html += 'value="' + esc(_wizardData.leagueId) + '" ';
  html += 'oninput="wizardValidateLeagueId(this.value)" />';
  html += '<div id="league-id-feedback" class="form-feedback"></div></div>';
  html += '<div class="how-to-find"><h4>Where to find your League ID</h4>';
  html += '<p>Open your league on ESPN and look at the URL:</p>';
  html += '<code style="word-break:break-all;display:block;margin:8px 0;padding:6px;background:var(--bg-input);border-radius:4px">fantasy.espn.com/basketball/league?leagueId=<strong>12345</strong></code>';
  html += '<p>The number after <code>leagueId=</code> is what you need. Or just paste the whole URL above.</p></div>';
  html += '<div class="setup-nav-buttons">';
  html += '<button class="btn btn-secondary" onclick="_setupStep=1;render()">Back</button>';
  html += '<button class="btn btn-primary" onclick="wizardStep2Next()">Next</button></div></div>';
  return html;
}

function wizardValidateLeagueId(value) {
  var extracted = extractLeagueId(value);
  var feedback = document.getElementById('league-id-feedback');
  if (!feedback) return;
  if (!value.trim()) { feedback.innerHTML = ''; return; }
  if (extracted && /^\d+$/.test(extracted)) {
    if (value.trim() !== extracted) {
      feedback.innerHTML = '<span class="form-hint success">Detected League ID: ' + extracted + '</span>';
    } else {
      feedback.innerHTML = '<span class="form-hint success">Looks good!</span>';
    }
  } else {
    feedback.innerHTML = '<span class="form-hint error">Could not detect a valid League ID</span>';
  }
}

function wizardStep2Next() {
  var raw = document.getElementById('setup-league-id').value;
  var leagueId = extractLeagueId(raw);
  if (!leagueId || !/^\d+$/.test(leagueId)) {
    showToast('Please enter a valid League ID', 'error');
    return;
  }
  _wizardData.leagueId = leagueId;
  _setupStep = 3;
  render();
}

// --- STEP 3: COOKIES ---
function renderSetupStep3() {
  var html = '<div class="setup-card"><h2>ESPN Authentication</h2>';
  html += '<p class="text-sm muted" style="margin-bottom:16px">Larry needs your ESPN cookies to access your private league data.</p>';

  // Phase 2: bookmarklet path. Promoted above manual paste for iPhone users.
  html += '<div class="bookmarklet-promo" style="background:var(--bg-surface);border:1px solid var(--accent-blue);border-radius:var(--radius-sm);padding:12px;margin-bottom:14px;">';
  html += '<div style="font-weight:600;font-size:0.95rem;margin-bottom:4px">iPhone? Use Larry Link bookmarklet</div>';
  html += '<div class="text-sm muted" style="margin-bottom:10px">Skip the copy/paste. Install once, then tap on ESPN Fantasy to send cookies to Larry.</div>';
  html += '<button class="btn btn-primary btn-full" onclick="gotoBookmarkletInstall()">Use Bookmarklet (recommended for iPhone)</button>';
  html += '<div class="text-xs muted" style="margin-top:8px;text-align:center">or paste cookies manually below</div>';
  html += '</div>';

  // Quick paste
  html += '<div class="form-group"><label>Quick Paste (try pasting both cookies at once)</label>';
  html += '<textarea class="form-input" id="setup-paste-all" rows="3" ';
  html += 'placeholder="Paste cookies here -- Larry will try to detect both espn_s2 and SWID" ';
  html += 'oninput="wizardParseCookies(this.value)"></textarea>';
  html += '<div id="paste-all-feedback" class="form-feedback"></div></div>';

  html += '<div class="setup-divider"><span>or enter individually</span></div>';

  // espn_s2
  html += '<div class="form-group"><label>espn_s2 Cookie</label>';
  html += '<input type="text" class="form-input" id="setup-s2" ';
  html += 'placeholder="Long string (200+ characters)" ';
  html += 'value="' + esc(_wizardData.espnS2) + '" ';
  html += 'oninput="wizardValidateS2(this.value)" />';
  html += '<div id="s2-feedback" class="form-feedback"></div></div>';

  // SWID
  html += '<div class="form-group"><label>SWID Cookie</label>';
  html += '<input type="text" class="form-input" id="setup-swid" ';
  html += 'placeholder="{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}" ';
  html += 'value="' + esc(_wizardData.swid) + '" ';
  html += 'oninput="wizardValidateSwid(this.value)" />';
  html += '<div id="swid-feedback" class="form-feedback"></div></div>';

  // Collapsible guide
  html += '<details class="cookie-guide"><summary>How to find your ESPN cookies</summary>';
  html += '<div class="cookie-guide-content">';
  html += '<div class="cookie-step"><span class="cookie-step-num">1</span>';
  html += '<div>Go to <a href="https://fantasy.espn.com" target="_blank" rel="noopener">fantasy.espn.com</a> and make sure you\'re logged in</div></div>';
  html += '<div class="cookie-step"><span class="cookie-step-num">2</span>';
  html += '<div>Open DevTools: <kbd>F12</kbd> (Windows) or <kbd>Cmd+Opt+I</kbd> (Mac)</div></div>';
  html += '<div class="cookie-step"><span class="cookie-step-num">3</span>';
  html += '<div>Click the <strong>Application</strong> tab, then expand <strong>Cookies</strong> in the left sidebar</div></div>';
  html += '<div class="cookie-step"><span class="cookie-step-num">4</span>';
  html += '<div>Click on <code>https://fantasy.espn.com</code></div></div>';
  html += '<div class="cookie-step"><span class="cookie-step-num">5</span>';
  html += '<div>Find <code>espn_s2</code> and <code>SWID</code> in the list. Double-click each value to select it, then copy.</div></div>';
  html += '</div></details>';

  if (_wizardError) {
    html += '<div class="alert alert-danger" style="margin-top:12px">' + esc(_wizardError) + '</div>';
  }

  html += '<div class="setup-nav-buttons">';
  html += '<button class="btn btn-secondary" onclick="_setupStep=2;render()">Back</button>';
  html += '<button class="btn btn-primary" onclick="wizardStep3Next()">Next</button></div></div>';
  return html;
}

function wizardParseCookies(value) {
  var result = tryParseBothCookies(value);
  var feedback = document.getElementById('paste-all-feedback');
  if (!feedback) return;
  var found = [];
  if (result.espnS2) {
    found.push('espn_s2');
    _wizardData.espnS2 = result.espnS2;
    var s2Input = document.getElementById('setup-s2');
    if (s2Input) s2Input.value = result.espnS2;
    wizardValidateS2(result.espnS2);
  }
  if (result.swid) {
    found.push('SWID');
    _wizardData.swid = result.swid;
    var swidInput = document.getElementById('setup-swid');
    if (swidInput) swidInput.value = result.swid;
    wizardValidateSwid(result.swid);
  }
  if (found.length === 2) {
    feedback.innerHTML = '<span class="form-hint success">Found both cookies!</span>';
  } else if (found.length === 1) {
    feedback.innerHTML = '<span class="form-hint warning">Found ' + found[0] + ' but not the other. Enter the missing one below.</span>';
  } else if (value.trim()) {
    feedback.innerHTML = '<span class="form-hint error">Could not detect cookies. Try pasting them individually below.</span>';
  } else {
    feedback.innerHTML = '';
  }
}

function wizardValidateS2(value) {
  var result = validateEspnS2(value);
  var feedback = document.getElementById('s2-feedback');
  if (!feedback) return;
  if (!value || !value.trim()) { feedback.innerHTML = ''; return; }
  feedback.innerHTML = result.valid
    ? '<span class="form-hint success">Length OK (' + value.trim().length + ' chars)</span>'
    : '<span class="form-hint error">' + result.hint + '</span>';
}

function wizardValidateSwid(value) {
  var result = validateSWID(value);
  var feedback = document.getElementById('swid-feedback');
  if (!feedback) return;
  if (!value || !value.trim()) { feedback.innerHTML = ''; return; }
  feedback.innerHTML = result.valid
    ? '<span class="form-hint success">Format looks correct</span>'
    : '<span class="form-hint error">' + result.hint + '</span>';
}

function wizardStep3Next() {
  var s2 = (document.getElementById('setup-s2').value || '').trim();
  var swid = (document.getElementById('setup-swid').value || '').trim();
  var s2Result = validateEspnS2(s2);
  var swidResult = validateSWID(swid);
  if (!s2Result.valid) { _wizardError = s2Result.hint; render(); return; }
  if (!swidResult.valid) { _wizardError = swidResult.hint; render(); return; }
  _wizardData.espnS2 = s2Result.value || s2;
  _wizardData.swid = swidResult.value || swid;
  _wizardError = null;
  _wizardConnectTriggered = false;
  _setupStep = 4;
  render();
}

// --- STEP 4: CONNECT + TEAM SELECTION ---
function renderSetupStep4() {
  var html = '<div class="setup-card">';

  if (_wizardConnecting) {
    html += '<div class="setup-connecting">';
    html += '<div class="setup-spinner"></div>';
    html += '<h2>Connecting to ESPN...</h2>';
    html += '<p class="text-sm muted">Fetching your league data. This may take a few seconds.</p></div>';
  } else if (S.espn.connected && S.teams.length > 0) {
    html += '<div class="success-badge">&#9989;</div>';
    html += '<h2>Connected to ' + esc(S.league.name) + '</h2>';
    html += '<p class="text-sm muted" style="margin-bottom:4px">' + esc(S.league.scoringType) + ' &middot; ' + S.league.teamCount + ' teams &middot; ' + S.league.categories.map(function(c){return c.abbr;}).join(', ') + '</p>';
    html += '<h3 style="margin:16px 0 8px;font-size:0.95rem">Select Your Team</h3>';
    html += renderTeamList(function(teamId) { return 'wizardSelectTeam(' + teamId + ')'; });
    html += '<div class="setup-nav-buttons" style="margin-top:16px">';
    html += '<button class="btn btn-secondary" onclick="_setupStep=3;S.espn.connected=false;render()">Back</button></div>';
  } else if (_wizardError) {
    html += '<div class="error-icon">&#10060;</div>';
    html += '<h2>Connection Failed</h2>';
    html += '<div class="alert alert-danger" style="margin:12px 0">' + esc(_wizardError) + '</div>';
    html += '<div class="setup-nav-buttons">';
    html += '<button class="btn btn-secondary" onclick="_setupStep=3;_wizardError=null;render()">Back to Cookies</button>';
    html += '<button class="btn btn-primary" onclick="_wizardConnectTriggered=false;wizardConnect()">Retry</button></div>';
  } else if (!_wizardConnectTriggered) {
    _wizardConnectTriggered = true;
    html += '<div class="setup-connecting">';
    html += '<div class="setup-spinner"></div>';
    html += '<p class="muted">Preparing connection...</p></div>';
    setTimeout(wizardConnect, 100);
  }

  html += '</div>';
  return html;
}

async function testConnection() {
  S.espn.leagueId = _wizardData.leagueId;
  S.espn.espnS2 = _wizardData.espnS2;
  S.espn.swid = _wizardData.swid;
  autosave();

  try {
    var data = await ESPNSync.fetchLeague();
    if (data) {
      ESPNSync._lastLeagueData = data;
      ESPNSync.parseLeagueSettings(data);
      ESPNSync.parseTeams(data);
      if (S.myTeam.teamId > 0) ESPNSync.parseMatchup(data);
      S.espn.connected = true;
      S.espn.lastSync = new Date().toISOString();
      addSyncLog('success', 'Connected. ' + S.teams.length + ' teams, ' + S.allPlayers.length + ' players.');
      autosave();
      return { success: true, data: data };
    } else {
      return { success: false, errorType: 'empty', message: 'No data returned. Double-check your League ID.' };
    }
  } catch (e) {
    var msg = e.message || '';
    var hint = '';
    if (msg.indexOf('401') >= 0 || msg.indexOf('403') >= 0) {
      hint = 'Your cookies appear to be invalid or expired. Try copying fresh espn_s2 and SWID values from your browser.';
    } else if (msg.indexOf('404') >= 0) {
      hint = 'League not found. Double-check the League ID and make sure it\'s a current season league.';
    } else if (msg.indexOf('Failed to fetch') >= 0 || msg.indexOf('NetworkError') >= 0 || msg.indexOf('timed out') >= 0) {
      hint = 'Network error. Check your internet connection and try again.';
    } else {
      hint = 'Unexpected error: ' + msg;
    }
    addSyncLog('error', msg);
    return { success: false, errorType: 'error', message: hint };
  }
}

async function wizardConnect() {
  _wizardConnecting = true;
  _wizardError = null;
  render();

  var result = await testConnection();
  _wizardConnecting = false;

  if (result.success) {
    render();
  } else {
    _wizardError = result.message;
    render();
  }
}

function wizardSelectTeam(teamId) {
  if (ESPNSync.selectTeam(teamId)) {
    if (ESPNSync._lastLeagueData) ESPNSync.parseMatchup(ESPNSync._lastLeagueData);
    S.myTeam.owner = (S.teams.find(function(t) { return t.teamId === teamId; }) || {}).owner || '';
    completeSetup();
  } else {
    showToast('Failed to select team', 'error');
  }
}

function completeSetup() {
  S.setupComplete = true; S.initialized = true; S.currentTab = 0;
  saveState(); buildNav(); render(); updateNav();
  startAutoRefresh();
  showToast('Welcome to Larry! Your command center is ready.', 'success');
}

function resetSetup() {
  if (typeof LeagueLinks !== 'undefined') LeagueLinks.forget();
  if (typeof forgetChats === 'function') forgetChats();
  S.espn = initState().espn; S.league = initState().league; S.myTeam = initState().myTeam;
  S.teams = []; S.setupComplete = false; S.espn.connected = false;
  _setupStep = 1; _wizardData = { leagueId: '', espnS2: '', swid: '' };
  _wizardError = null; _wizardConnecting = false; _wizardConnectTriggered = false;
  saveState(); render();
}

// Phase 2: bookmarklet handoff. Persist league ID to state so it
// survives the navigation to /connect (and the bookmarklet redirect
// through /link back to /), then go to the install page.
function gotoBookmarkletInstall() {
  if (_wizardData.leagueId && !S.espn.leagueId) {
    S.espn.leagueId = _wizardData.leagueId;
    saveState();
  }
  window.location.href = '/connect';
}

// Phase 2: clear ESPN cookies and cached league/team/roster data, then
// drop the user back at the wizard. Theme, watchlist, prefs are kept. The
// saved Larry chat goes too: it is about this league and this team.
function disconnectEspn() {
  if (typeof LeagueLinks !== 'undefined') LeagueLinks.forget();
  if (typeof forgetChats === 'function') forgetChats();
  S.espn = initState().espn;
  S.league = initState().league;
  S.myTeam = initState().myTeam;
  S.teams = [];
  S.matchup = initState().matchup;
  S.allPlayers = [];
  S.freeAgents = [];
  S.analysisCache = initState().analysisCache;
  S.matchupMemory = {};
  S.setupComplete = false;
  _setupStep = 1;
  _wizardData = { leagueId: '', espnS2: '', swid: '' };
  _wizardError = null;
  _wizardConnecting = false;
  _wizardConnectTriggered = false;
  saveState();
  if (typeof showToast === 'function') showToast('Disconnected from ESPN', 'info');
  render();
}

// Phase 2: when ESPN returns 401, surface a banner instead of failing
// silently. Setting this flag is what triggers renderEspnExpiredBanner
// from tabs.js to render a top-of-screen alert.
function setEspnExpired(expired) {
  if (!S.espn) S.espn = {};
  S.espn.cookieExpired = !!expired;
  if (expired) S.espn.connected = false;
  saveState();
}

// Phase 2: re-link CTA from the expired banner. Routes the user
// straight to the bookmarklet install page (skipping the wizard) so
// they can re-link without re-entering league ID.
function reconnectEspn() {
  window.location.href = '/connect';
}

// Normally only a connected app syncs by itself. Two others must try on load:
// a linked device, because someone else fixes an expired login and nothing
// here would notice, and a device that just came back from /link, which
// clears lastSync and leaves the new cookies unproven.
function shouldAutoRefresh() {
  return !!(S.espn.connected || S.espn.pass || (S.espn.espnS2 && S.espn.lastSync === null));
}

// --- AUTO REFRESH (v3: on load + every 2 min) ---
function startAutoRefresh() {
  if (AUTO_REFRESH_TIMER) clearInterval(AUTO_REFRESH_TIMER);
  if (!shouldAutoRefresh()) return;
  // Sync immediately on load
  ESPNSync.syncAll();
  // Then every 2 minutes
  AUTO_REFRESH_TIMER = setInterval(function() {
    ESPNSync.syncAll();
  }, 2 * 60 * 1000);
}

function startAutoSync() { startAutoRefresh(); }

function addSyncLog(status, message) {
  S.espn.syncLog.unshift({ timestamp: new Date().toISOString(), status: status, message: message });
  if (S.espn.syncLog.length > 10) S.espn.syncLog.length = 10;
}

// --- UTILITY FUNCTIONS ---
function fmt(n, decimals) {
  if (n === null || n === undefined || isNaN(n)) return '-';
  decimals = decimals !== undefined ? decimals : 1;
  return parseFloat(n).toFixed(decimals);
}

function pct(n) {
  if (n === null || n === undefined || isNaN(n)) return '-';
  return (parseFloat(n) * 100).toFixed(1) + '%';
}

function esc(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Shared debounce. Players search, trade search and chat each had their own
// timer variable and their own copy of this; one of them had a different
// delay for no reason.
//
// Note for search inputs: debounce the RE-RENDER, never re-render the input
// element itself. Replacing a focused input is what dismisses the mobile
// keyboard mid-typing.
function debounce(fn, wait) {
  var timer = null;
  return function() {
    var args = arguments;
    var self = this;
    if (timer) clearTimeout(timer);
    timer = setTimeout(function() {
      timer = null;
      fn.apply(self, args);
    }, wait || 250);
  };
}

function localDateStr(date) {
  var d = date ? new Date(date) : new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function localNow() { return new Date(); }

function daysUntil(dateStr) {
  var now = localNow(); var target = new Date(dateStr);
  return Math.ceil((target - now) / (1000 * 60 * 60 * 24));
}

function getMatchupDates() {
  // Estimate current matchup period dates
  // ESPN matchup periods are typically Mon-Sun (7 days)
  var now = new Date();
  var dayOfWeek = now.getDay(); // 0=Sun, 1=Mon
  // Matchup starts Monday
  var startOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  var start = new Date(now);
  start.setDate(start.getDate() + startOffset);
  start.setHours(0,0,0,0);
  var end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23,59,59,999);
  return { start: start, end: end, daysLeft: Math.max(0, Math.ceil((end - now) / (1000*60*60*24))) };
}

// Sort key for a DURANT score that may be null.
//
// Null means "no games played and no projection", i.e. no evidence at all.
// It has to sort BELOW every number including negatives. Writing
// `(p.durantScore || 0)` in a comparator is the bug this exists to prevent:
// it places an unknown player at exactly 0, which is average-starter, above
// every real player who is merely below average.
function durantKey(v) {
  return (v === null || v === undefined) ? -Infinity : v;
}

// Comparator: best Larry rank first, no-evidence players last. Use this for
// any list a user reads as "ranked". durantScore and durantRank are
// different orders (in season the rank is rest-of-season value, preseason
// it is the market blend), so sorting on the score shows ranks out of order.
function byDurantRank(a, b) {
  var aNo = !a || a.noEvidence || a.durantScore === null || a.durantScore === undefined;
  var bNo = !b || b.noEvidence || b.durantScore === null || b.durantScore === undefined;
  if (aNo !== bNo) return aNo ? 1 : -1;
  var ar = (a && a.durantRank) || Infinity;
  var br = (b && b.durantRank) || Infinity;
  if (ar !== br) return ar - br;
  return durantKey(b && b.durantScore) - durantKey(a && a.durantScore);
}

// A player's expected per-game line for forward-looking math (matchup
// projections, Larry's Move). Early in the season the season line is
// a handful of games or nothing at all; a player who has not played yet
// reads as all zeros, which made the matchup projection add almost
// nothing and told Larry's Move a starter had "no production". So blend
// toward ESPN's projection: with g games played the season line gets
// weight g / (g + 5). By mid-season the projection barely counts.
var BLEND_PRIOR_GAMES = 5;
function blendedPerGame(p) {
  var cats = getOrderedCategories();
  var stats = (p && p.stats) || {};
  var season = stats.season || {};
  var proj = stats.projectedRate || stats.projectedPerGame || null;
  var gp = (stats.gp && stats.gp.season) || (p && p.gamesPlayed) || 0;
  var w = proj ? gp / (gp + BLEND_PRIOR_GAMES) : 1;
  var out = {};
  cats.forEach(function(cat) {
    var s = season[cat.abbr];
    s = typeof s === 'number' && isFinite(s) ? s : 0;
    var pr = proj && typeof proj[cat.abbr] === 'number' && isFinite(proj[cat.abbr]) ? proj[cat.abbr] : s;
    out[cat.abbr] = w * s + (1 - w) * pr;
  });
  return out;
}

// Has this scheduled game already tipped off? Its stats are then (partly)
// in ESPN's live score, so a projection must not count it again.
// timeLocal is like "6:30 PM" on the game's local date string.
function gameHasStarted(game, now) {
  if (!game || !game.date) return false;
  now = now || new Date();
  var todayStr = localDateStr(now);
  if (game.date < todayStr) return true;
  if (game.date > todayStr) return false;
  var m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(game.timeLocal || '').trim());
  if (!m) return false;
  var h = Number(m[1]) % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0);
  var mins = h * 60 + Number(m[2]);
  return now.getHours() * 60 + now.getMinutes() >= mins;
}

// Projected stats for the REST of the current matchup, per category.
// For each remaining day, the players with a game that day fill the
// team's starting slots best-first (by Larry value), which is what a
// manager setting a daily lineup does. Positions are ignored, so this is
// a slight overestimate on crowded days. Games already started are left
// out because the live score already has them. OUT, suspended and IR
// players are left out entirely.
// opts.cv (optional): per-category coefficient of variation per game. When
// given, the result also carries variance[cat], summed over the same
// player-games the totals count, for the strategy engine's win odds.
function projectRestOfMatchup(players, now, opts) {
  now = now || new Date();
  var cv = (opts && opts.cv) || null;
  var cats = getOrderedCategories();
  var win = getMatchupWindow();
  var todayStr = localDateStr(now);
  var fromStr = todayStr > win.startStr ? todayStr : win.startStr;
  var slots = ((S.league && S.league.rosterSlots) || []).reduce(function(n, s) {
    return n + (s && s.slotId < 12 ? s.count || 0 : 0);
  }, 0) || 10;
  var byDate = {};
  (players || []).forEach(function(p) {
    if (!p || p.slotId === 13) return;
    var st = String(p.injuryStatus || '').toUpperCase();
    if (st === 'OUT' || st === 'SUSPENSION' || st === 'INJURY_RESERVE') return;
    (p.schedule || []).forEach(function(g) {
      if (!g || !g.date || g.date < fromStr || g.date > win.endStr) return;
      if (gameHasStarted(g, now)) return;
      (byDate[g.date] = byDate[g.date] || []).push(p);
    });
  });
  var totals = {};
  var variance = {};
  cats.forEach(function(cat) { totals[cat.abbr] = 0; variance[cat.abbr] = 0; });
  var games = 0;
  Object.keys(byDate).forEach(function(d) {
    var list = byDate[d].slice().sort(function(a, b) {
      return durantKey(b.durantScore) - durantKey(a.durantScore);
    }).slice(0, slots);
    list.forEach(function(p) {
      var pg = blendedPerGame(p);
      cats.forEach(function(cat) {
        var v = pg[cat.abbr] || 0;
        totals[cat.abbr] += v;
        if (cv) {
          var sd = v * (cv[cat.abbr] || 0.6);
          variance[cat.abbr] += sd * sd;
        }
      });
      games++;
    });
  });
  return { totals: totals, games: games, variance: variance, days: Object.keys(byDate).length };
}

// Games a roster can still USE this matchup: each remaining day, the
// healthy non-IR players with a game, capped at the starting slots, games
// already tipped today excluded. This is the number the Schedule Advantage
// card and Larry's Move show. Counting every rostered player's games
// overstated it: bench players beyond the slots, OUT players, and (through a
// UTC date parse) the day after the matchup ended all got counted.
function matchupGamesLeft(rosterStubs, now) {
  var all = (S && S.allPlayers) || [];
  var byId = {};
  for (var i = 0; i < all.length; i++) byId[all[i].id] = all[i];
  var players = (rosterStubs || []).map(function(stub) {
    var full = stub && byId[stub.id];
    return full && full !== stub ? Object.assign({}, full, { slotId: stub.slotId }) : stub;
  });
  return projectRestOfMatchup(players, now).games;
}

// The first day a pickup made NOW can play for you. League rule: once the
// first NBA game of the day has tipped, an add does not join the lineup
// until tomorrow. So after the first tip, a free agent's game tonight is
// useless to you and only his games from tomorrow on count.
function pickupStartDateStr(now) {
  now = now || new Date();
  var todayStr = localDateStr(now);
  var lookup = (S && S.scheduleLookup) || {};
  var started = false;
  Object.keys(lookup).forEach(function(tid) {
    if (started) return;
    (lookup[tid] || []).forEach(function(g) {
      if (!started && g && g.date === todayStr && gameHasStarted(g, now)) started = true;
    });
  });
  if (!started) return todayStr;
  var t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return localDateStr(t);
}

// The player's game dates from fromStr through toStr, as local YYYY-MM-DD
// strings, using the live player's schedule.
function gameDatesBetween(p, fromStr, toStr) {
  var live = p;
  if (S && S.allPlayers && p && !(p.schedule && p.schedule.length)) {
    live = S.allPlayers.find(function(x) { return x.id === p.id; }) || p;
  }
  return ((live && live.schedule) || []).filter(function(g) {
    return g && g.date && g.date >= fromStr && g.date <= toStr;
  }).map(function(g) { return g.date; });
}

// "Sun 11/1" from a local YYYY-MM-DD string.
function shortDayLabel(dateStr) {
  var parts = String(dateStr).split('-');
  var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' +
    (d.getMonth() + 1) + '/' + d.getDate();
}

// Pickups for the CURRENT matchup: used, limit and what is left. The limit
// is ESPN's per-matchup cap unless the owner set one in Settings (for a
// league whose cap ESPN does not report). -1 means unlimited.
function pickupAllowance() {
  var used = (S.myTeam && S.myTeam.matchupAcquisitionsUsed) || 0;
  var override = S.prefs && typeof S.prefs.matchupPickupLimit === 'number' && S.prefs.matchupPickupLimit >= 0
    ? S.prefs.matchupPickupLimit : null;
  var espn = S.league && typeof S.league.matchupAcquisitionLimit === 'number' ? S.league.matchupAcquisitionLimit : -1;
  var limit = override !== null ? override : espn;
  return {
    used: used,
    limit: limit,
    left: limit >= 0 ? Math.max(0, limit - used) : null,
    limitSource: override !== null ? 'your Settings' : (espn >= 0 ? 'ESPN' : 'ESPN (none set)')
  };
}

// Minutes since midnight for "7:30 PM".
function tipMinutes(timeLocal) {
  var m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(timeLocal || '').trim());
  if (!m) return null;
  return (Number(m[1]) % 12 + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m[2]);
}

// Where the day stands, and which day Larry's advice should be about.
//   pregame: today's first game has not tipped. Pickups count today.
//   live:    games under way. Today's lineup is mostly locked and pickups
//            count tomorrow, but tonight's results can still change what
//            tomorrow needs, so a plan made now is provisional.
//   final:   today's games are done (last tip + 3 hours). Plan tomorrow.
//   off:     no NBA games today.
// planDate is the next day a move can affect; when it falls after this
// matchup ends, the plan is for the NEXT matchup.
var GAME_LENGTH_MINUTES = 180;
function matchupPhase(now) {
  now = now || new Date();
  var todayStr = localDateStr(now);
  var nowMin = now.getHours() * 60 + now.getMinutes();
  var first = null, last = null;
  var lookup = (S && S.scheduleLookup) || {};
  Object.keys(lookup).forEach(function(tid) {
    (lookup[tid] || []).forEach(function(g) {
      if (!g || g.date !== todayStr) return;
      var t = tipMinutes(g.timeLocal);
      if (t === null) return;
      if (first === null || t < first) first = t;
      if (last === null || t > last) last = t;
    });
  });
  var phase = first === null ? 'off' : (nowMin < first ? 'pregame' : (nowMin < last + GAME_LENGTH_MINUTES ? 'live' : 'final'));
  var planDate = phase === 'pregame' ? todayStr :
    localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  // Skip forward to the next day with NBA games.
  for (var i = 0; i < 7; i++) {
    var has = Object.keys(lookup).some(function(tid) {
      return (lookup[tid] || []).some(function(g) { return g && g.date === planDate; });
    });
    if (has || !Object.keys(lookup).length) break;
    var pp = planDate.split('-');
    planDate = localDateStr(new Date(Number(pp[0]), Number(pp[1]) - 1, Number(pp[2]) + 1));
  }
  var win = getMatchupWindow() || {};
  var fmtMin = function(m) {
    if (m === null) return '';
    var h = Math.floor(m / 60), mm = m % 60;
    return ((h % 12) || 12) + ':' + (mm < 10 ? '0' : '') + mm + (h >= 12 ? ' PM' : ' AM');
  };
  return {
    phase: phase,
    todayStr: todayStr,
    nowLabel: fmtMin(nowMin),
    firstTip: fmtMin(first),
    lastTip: fmtMin(last),
    planDate: planDate,
    nextMatchup: !!(win.endStr && planDate > win.endStr),
    lastDayOfMatchup: !!(win.endStr && todayStr === win.endStr)
  };
}

// Roster tag for a player inside Larry's top 75: "MUST ROSTER" when he is
// a free agent (grab him), "DON'T DROP" when he is on any team. Players are
// ranked against the whole league, so these are players every 12-team
// roster wants. Returns '' when no tag applies.
var ROSTER_TAG_CUTOFF = 75;
function rosterTagFor(p) {
  if (!p || p.noEvidence || !p.durantRank || p.durantRank > ROSTER_TAG_CUTOFF) return '';
  return p.onTeamId > 0 ? 'dontdrop' : 'must';
}
function rosterTagHtml(p) {
  var t = rosterTagFor(p);
  if (!t) return '';
  return t === 'must'
    ? ' <span class="roster-tag must" title="Top ' + ROSTER_TAG_CUTOFF + ' and unrostered: pick him up">MUST ROSTER</span>'
    : ' <span class="roster-tag keep" title="Top ' + ROSTER_TAG_CUTOFF + ': keep him">DON\'T DROP</span>';
}

// What users see in place of the DURANT score: the rank, which is what the
// score is for. The score itself stays internal, like the z-scores.
function larryRankText(p) {
  if (!p || p.noEvidence || !p.durantRank) return 'Larry rank --';
  return 'Larry rank #' + p.durantRank;
}

// Display form of a possibly-null score or rank.
function durantText(v, digits) {
  if (v === null || v === undefined) return '--';
  return fmt(v, digits === undefined ? 1 : digits);
}

// True before the season's first NBA game.
//
// Preseason every player has 0 games, so the regular ranking path has no
// production to work with and the board is driven entirely by projections.
// That needs different handling, but only until opening night: this flips
// itself off on the first sync on or after the first game, with no user
// action and no stored flag to go stale.
function isPreseason() {
  var opening = null;
  try {
    if (typeof ESPNSync !== 'undefined' && ESPNSync.openingNightStr) {
      opening = ESPNSync.openingNightStr();
    }
  } catch (e) {
    opening = null;
  }
  if (opening) return localDateStr(new Date()) < opening;
  // No schedule loaded. Fall back to the data itself: if nobody in the
  // league has played a game, the season has not started.
  var players = (S && S.allPlayers) || [];
  if (!players.length) return false;
  for (var i = 0; i < players.length; i++) {
    if ((players[i].gamesPlayed || 0) > 0) return false;
  }
  return true;
}

// The real matchup window, written by enrichGamesRemaining from ESPN's week
// map. Prefer this over getMatchupDates() for anything user-facing: opening
// week runs Tuesday to Sunday and playoff matchups run two full weeks, so a
// Monday-to-Sunday assumption is wrong at both ends of the season.
//
// Falls back to the calendar week when a sync has not run yet.
function getMatchupWindow() {
  var m = (S && S.matchup) || {};
  var startStr = m.startDate || m.windowStart;
  var endStr = m.endDate || m.windowEnd;
  if (!startStr || !endStr) {
    var dates = getMatchupDates();
    return {
      startStr: localDateStr(dates.start),
      endStr: localDateStr(dates.end),
      daysLeft: dates.daysLeft,
      label: '',
      source: 'calendar'
    };
  }
  var todayStr = localDateStr(new Date());
  // Count whole days from today (or from the start, if it has not begun)
  // through the end, inclusive. String compare, never new Date(str).
  var fromStr = todayStr > startStr ? todayStr : startStr;
  var days = 0;
  if (fromStr <= endStr) {
    var parts = fromStr.split('-');
    var cur = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    while (localDateStr(cur) <= endStr && days < 40) {
      days++;
      cur.setDate(cur.getDate() + 1);
    }
  }
  return {
    startStr: startStr,
    endStr: endStr,
    daysLeft: days,
    label: startStr + ' to ' + endStr,
    source: m.windowSource || 'schedule'
  };
}

function ordinal(n) {
  var s = ['th','st','nd','rd'];
  var v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function statusBadge(status) {
  switch ((status || '').toUpperCase()) {
    case 'ACTIVE': case 'HEALTHY': return '<span class="status-badge healthy">\u{1F7E2}</span>';
    case 'GTD': case 'DAY_TO_DAY': case 'GAME_TIME_DECISION': return '<span class="status-badge gtd">\u{1F7E1}</span>';
    case 'OUT': case 'SUSPENSION': return '<span class="status-badge out">\u{1F534}</span>';
    case 'IR': case 'INJURED_RESERVE': return '<span class="status-badge ir">\u26AA</span>';
    default: return '<span class="status-badge healthy">\u{1F7E2}</span>';
  }
}

function trendArrow(recent, season) {
  if (!recent || !season || season === 0) return '<span class="trend-flat">\u2794</span>';
  var change = (recent - season) / Math.abs(season);
  if (change > 0.15) return '<span class="trend-up">\u2B06 ' + (change * 100).toFixed(0) + '%</span>';
  if (change < -0.15) return '<span class="trend-down">\u2B07 ' + (Math.abs(change) * 100).toFixed(0) + '%</span>';
  return '<span class="trend-flat">\u2794</span>';
}

function catColor(abbr) {
  if (S && S.league && S.league.categories) {
    var cat = S.league.categories.find(function(c) { return c.abbr === abbr; });
    if (cat && cat.color) return cat.color;
  }
  return DEFAULT_CAT_COLORS[abbr] || '#94a3b8';
}

function timeSince(dateStr) {
  var seconds = Math.floor((new Date() - new Date(dateStr)) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
  return Math.floor(seconds / 86400) + 'd ago';
}

// --- TOAST ---
function showToast(message, type) {
  var toast = document.createElement('div');
  toast.className = 'toast toast-' + (type || 'info');
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(function() { toast.classList.add('show'); }, 10);
  setTimeout(function() { toast.classList.remove('show'); setTimeout(function() { toast.remove(); }, 300); }, 3000);
}

// --- SEARCH ---
function openSearch() {
  var overlay = document.getElementById('search-overlay');
  if (overlay) { overlay.classList.add('active'); var inp = document.getElementById('global-search'); if (inp) inp.focus(); }
}

function closeSearch() {
  var overlay = document.getElementById('search-overlay');
  if (overlay) overlay.classList.remove('active');
}

function handleSearch(query) {
  var resultsEl = document.getElementById('search-results');
  if (!resultsEl) return;
  if (!query || query.length < 2) { resultsEl.innerHTML = ''; return; }
  var q = query.toLowerCase();
  var matches = S.allPlayers.filter(function(p) { return p.name && p.name.toLowerCase().indexOf(q) >= 0; }).slice(0, 15);
  var html = '';
  matches.forEach(function(p) {
    html += '<div class="search-result-item" onclick="closeSearch();openPlayerPopup(' + p.id + ')">';
    html += '<div class="search-result-headshot">' + playerHeadshot(p, 28) + '</div>';
    html += '<div><strong>' + esc(p.name) + '</strong><div class="search-result-meta">' + p.positions.join('/') + ' | ' + p.nbaTeam + '</div></div></div>';
  });
  if (!matches.length) html = '<p class="muted" style="padding:12px;">No results for "' + esc(query) + '"</p>';
  resultsEl.innerHTML = html;
}

// --- HELP ---
function handleGlobalSearch(query) { handleSearch(query); }

function toggleHelp() {
  var overlay = document.getElementById('help-overlay');
  if (overlay) overlay.classList.toggle('active');
}

// --- STATS KEY MODAL (v3 new) ---
function openStatsKey() {
  var overlay = document.getElementById('stats-key-overlay');
  if (overlay) overlay.classList.add('open');
}

function closeStatsKey() {
  var overlay = document.getElementById('stats-key-overlay');
  if (overlay) overlay.classList.remove('open');
}

// --- SYNC INDICATOR ---
function updateSyncIndicator(status) {
  var el = document.getElementById('sync-status');
  if (!el) return;
  if (status === 'syncing') {
    el.className = 'sync-indicator syncing';
    el.innerHTML = 'Syncing...';
  } else if (status === 'error') {
    el.className = 'sync-indicator error';
    el.innerHTML = 'Sync error';
  } else if (S.espn.connected && S.espn.lastSync) {
    el.className = 'sync-indicator connected';
    el.innerHTML = timeSince(S.espn.lastSync);
  } else {
    el.className = 'sync-indicator';
    el.innerHTML = 'Not connected';
  }
}

// --- PLAYER HEADSHOTS ---
function playerHeadshot(player, size) {
  size = size || 32;
  if (!player || !player.id) return playerInitials(player, size);
  var url = 'https://a.espncdn.com/combiner/i?img=/i/headshots/nba/players/full/' + player.id + '.png&w=' + (size * 2) + '&h=' + Math.round(size * 1.46) + '&cb=1';
  var teamColor = ESPN_TEAM_COLORS[player.nbaTeam] || '#666';
  return '<img src="' + url + '" width="' + size + '" height="' + size + '" class="player-headshot" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'">' +
    '<span class="player-initials" style="display:none;width:' + size + 'px;height:' + size + 'px;background:' + teamColor + '">' + getInitials(player.name) + '</span>';
}

function playerInitials(player, size) {
  size = size || 32;
  var teamColor = (player && player.nbaTeam) ? (ESPN_TEAM_COLORS[player.nbaTeam] || '#666') : '#666';
  return '<span class="player-initials" style="width:' + size + 'px;height:' + size + 'px;background:' + teamColor + '">' + getInitials(player ? player.name : '') + '</span>';
}

function getInitials(name) {
  if (!name) return '?';
  var parts = name.split(' ');
  if (parts.length >= 2) return parts[0].charAt(0) + parts[parts.length - 1].charAt(0);
  return name.charAt(0);
}

// --- LARRY AVATAR ---
function getLarryAvatar(size) {
  size = size || 32;
  return '<img src="assets/larry-logo.svg" width="' + size + '" height="' + size + '" alt="Larry" style="border-radius:50%">';
}

// --- APP INITIALIZATION ---
function initApp() {
  loadState();
  // Sync theme: standalone localStorage key is source of truth
  var storedTheme = getCurrentThemeId();
  if (S.prefs.theme !== storedTheme) S.prefs.theme = storedTheme;
  applyTheme(S.prefs.theme);
  buildNav();
  initKeyboard();
  LeagueLinks.boot();
  render();
  updateNav();
  // Opening a link starts its own sync once the server has answered.
  if (S.setupComplete && !LeagueLinks.isBusy() && shouldAutoRefresh()) {
    startAutoRefresh();
    updateSyncIndicator();
  }
  if ('serviceWorker' in navigator) {
    registerServiceWorker();
  }
}

// The service worker calls skipWaiting() and clients.claim(), so a new
// build takes control of the page immediately. But the page itself keeps
// running the JS it already parsed, so the app went on using the old code
// until the next cold launch. On an iPhone home-screen install that can be
// days. Listening for controllerchange and reloading once closes the gap.
function registerServiceWorker() {
  var reloaded = false;
  // A first visit has no old build to replace, and reloading it would throw
  // away a league link that is still opening.
  var firstVisit = !navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', function() {
    if (firstVisit) { firstVisit = false; return; }
    if (reloaded) return;
    reloaded = true;
    // A reload mid-edit would be rude, so only do it automatically when
    // there is nothing in flight the user would lose.
    if (SYNC_IN_PROGRESS || (typeof LeagueLinks !== 'undefined' && LeagueLinks.isBusy()) ||
        (typeof _chatSending !== 'undefined' && _chatSending) ||
        (typeof _larryMoveLoading !== 'undefined' && _larryMoveLoading)) {
      showUpdateToast();
      return;
    }
    location.reload();
  });
  navigator.serviceWorker.register('/sw.js').catch(function(e) {
    console.warn('SW failed:', e);
  });
}

function showUpdateToast() {
  var el = document.getElementById('update-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'update-toast';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:12px;right:12px;bottom:76px;z-index:9000;' +
      'background:var(--bg-input,#12122a);border:1px solid var(--border,#333);' +
      'border-radius:10px;padding:10px 12px;display:flex;align-items:center;' +
      'gap:10px;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,0.4)';
    document.body.appendChild(el);
  }
  el.innerHTML = '<span style="flex:1">A new version of Larry is ready.</span>' +
    '<button class="btn btn-sm btn-primary" style="min-height:44px" ' +
    'onclick="location.reload()">Reload</button>';
}

document.addEventListener('DOMContentLoaded', initApp);
