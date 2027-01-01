// ============================================================
// LARRY v3.0 -- CHAT MODULE
// AI chat with Larry the basketball owl
// ============================================================

var _chatHistory = [];
var _chatSending = false;
var _chatError = '';
// The answer being streamed right now: { think: '', text: '' }, or null.
// Nothing here is in _chatHistory yet; it lands there when the stream ends.
var _chatStream = null;
// Whether the current error is worth a Retry button. A timeout is; a 400 is
// not, because the same request will fail the same way.
var _chatCanRetry = false;

// ------------------------------------------------------------
// The saved chat
//
// The conversation used to live only in _chatHistory, so it was gone every
// time the page loaded again. An iPhone drops a Home Screen app from memory
// soon after you leave it, and Larry reloads himself for a new version, so
// that was most of the time.
//
// Saved on this device only, under its own localStorage key per league and
// team: never sent anywhere, and never part of "Export Data".
//   messages   _chatHistory, each message with the time it was added (at)
//   draft      the half-typed question
//   pending    the last question was still being answered when this was saved
//   resumed    and Larry has already asked it again once by himself
// ------------------------------------------------------------
var CHAT_STORE = 'larry_chat|';
var CHAT_SAVE_MAX = 100;
// The function reads the last 20 messages and refuses a body over 160 KB,
// so sending a long saved chat whole would one day stop every question.
var CHAT_SEND_MAX = 20;
// An unanswered question older than this gets a Retry button, not a new try.
var CHAT_RESUME_MS = 12 * 60 * 60 * 1000;
// The function stops a reply at 25s. After this with no end, the connection
// is dead and nothing will arrive.
var CHAT_ROUND_MS = 45 * 1000;

var _chatScope = null;      // whose chat is in _chatHistory: 'league|team', or ''
var _chatDraft = '';
var _chatPending = false;
var _chatResumed = false;
var _chatResumeDue = false; // about to ask the pending question again
var _chatWentAway = false;  // the app was left while this answer was coming
var _chatRun = 0;           // goes up to disown an answer still on its way
var _chatAbort = null;
var _chatDraftTimer = null;

function chatScope() {
  var league = String((S.espn && S.espn.leagueId) || '');
  var team = Number(S.myTeam && S.myTeam.teamId) || 0;
  return league && team ? league + '|' + team : '';
}

function saveChat() {
  if (!_chatScope) return;
  var record = {
    v: 1, messages: _chatHistory.slice(-CHAT_SAVE_MAX), draft: _chatDraft,
    pending: _chatPending, resumed: _chatResumed
  };
  try {
    if (!record.messages.length && !record.draft) {
      localStorage.removeItem(CHAT_STORE + _chatScope);
      return;
    }
    localStorage.setItem(CHAT_STORE + _chatScope, JSON.stringify(record));
  } catch (e) {
    // Usually a full store. The recent part is worth more than nothing.
    try {
      record.messages = record.messages.slice(-CHAT_SEND_MAX);
      localStorage.setItem(CHAT_STORE + _chatScope, JSON.stringify(record));
    } catch (e2) { console.error('Chat not saved:', e2.message); }
  }
}

function readSavedChat(scope) {
  var rec = null;
  try { rec = JSON.parse(localStorage.getItem(CHAT_STORE + scope) || 'null'); } catch (e) { rec = null; }
  if (!rec || typeof rec !== 'object') rec = {};
  rec.messages = (Array.isArray(rec.messages) ? rec.messages : []).filter(function(m) {
    return m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content;
  });
  return rec;
}

// Put the saved chat on screen the first time chat is used after a page
// load, and again when the team changes. Cheap when it is already loaded.
function loadChat() {
  var scope = chatScope();
  if (scope === _chatScope) return;
  dropChatRun();
  var rec = scope ? readSavedChat(scope) : { messages: [] };
  _chatScope = scope;
  _chatHistory = rec.messages;
  _chatDraft = typeof rec.draft === 'string' ? rec.draft : '';
  _chatPending = rec.pending === true;
  _chatResumed = rec.resumed === true;
  _chatError = '';
  _chatCanRetry = false;

  var last = _chatHistory.length ? _chatHistory[_chatHistory.length - 1] : null;
  if (!last || last.role !== 'user') { _chatPending = false; return; }
  if (canResumeChat()) { queueChatResume(); return; }
  _chatPending = false;
  _chatError = 'I never got to answer that one. Tap retry.';
  _chatCanRetry = true;
}

// Erase every saved chat on this device (Disconnect ESPN, Reset).
function forgetChats() {
  dropChatRun();
  _chatScope = null;
  _chatHistory = [];
  _chatDraft = '';
  _chatPending = false;
  _chatError = '';
  try {
    Object.keys(localStorage).forEach(function(k) {
      if (k.indexOf(CHAT_STORE) === 0) localStorage.removeItem(k);
    });
  } catch (e) { console.error('Saved chats not erased:', e.message); }
}

// Disown the answer on its way, if any, and stop paying for it.
function dropChatRun() {
  _chatRun++;
  if (_chatAbort) { try { _chatAbort.abort(); } catch (e) { /* already over */ } }
  _chatAbort = null;
  _chatStream = null;
  _chatSending = false;
  _chatResumeDue = false;
}

// Once per question, and only a recent one: a second try costs another AI
// request, so anything after that is the owner's tap.
function canResumeChat() {
  var last = _chatHistory.length ? _chatHistory[_chatHistory.length - 1] : null;
  if (!last || last.role !== 'user' || !_chatPending || _chatResumed) return false;
  var age = Date.now() - new Date(last.at).getTime();
  return age >= 0 && age < CHAT_RESUME_MS;
}

// Ask the pending question again once the app is on screen and any sync has
// finished, so the answer uses today's numbers and not the saved ones.
function queueChatResume() {
  _chatResumeDue = true;
  var run = _chatRun;
  var tries = 60;
  function go() {
    if (!_chatResumeDue || run !== _chatRun) return;
    // Left again: the visibilitychange listener below picks it up.
    if (document.hidden) return;
    var busy = (typeof SYNC_IN_PROGRESS !== 'undefined' && SYNC_IN_PROGRESS) ||
      (typeof LeagueLinks !== 'undefined' && LeagueLinks.isBusy());
    if (busy && tries-- > 0) { setTimeout(go, 500); return; }
    _chatResumeDue = false;
    _chatResumed = true;
    runChatRequest();
  }
  setTimeout(go, 500);
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('visibilitychange', function() {
    if (document.hidden) {
      if (_chatSending) _chatWentAway = true;
      if (_chatDraftTimer) saveChatDraft();
    } else if (_chatResumeDue) {
      queueChatResume();
    }
  });
}

function onChatInput(el) {
  _chatDraft = el.value;
  if (_chatDraftTimer) clearTimeout(_chatDraftTimer);
  _chatDraftTimer = setTimeout(saveChatDraft, 400);
}

function saveChatDraft() {
  if (_chatDraftTimer) clearTimeout(_chatDraftTimer);
  _chatDraftTimer = null;
  saveChat();
}

function addChatMessage(role, content) {
  _chatHistory.push({ role: role, content: content, at: new Date().toISOString() });
}

// The local calendar day a message was added, or '' when it is not known.
function chatDay(msg) {
  return msg.at ? localDateStr(msg.at) : '';
}

function chatDayLabel(day) {
  var now = new Date();
  if (day === localDateStr(now)) return 'Today';
  if (day === localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  return shortDayLabel(day);
}

// What goes to the function: the recent messages, with the day on any that
// are not from today, so Larry does not read last night's injuries as now.
function chatMessagesToSend() {
  var today = localDateStr(new Date());
  return _chatHistory.slice(-CHAT_SEND_MAX).map(function(msg) {
    var out = { role: msg.role, content: msg.content };
    var day = chatDay(msg);
    if (day && day !== today) out.day = shortDayLabel(day);
    return out;
  });
}

function renderChat(container) {
  loadChat();

  // A sync re-renders this tab every two minutes. Keep the reader's place
  // and the cursor; the half-typed question is in _chatDraft.
  var oldList = document.getElementById('chat-messages');
  var readingAt = oldList && oldList.scrollHeight - oldList.scrollTop - oldList.clientHeight > 60
    ? oldList.scrollTop : -1;
  var oldInput = document.getElementById('chat-input');
  var caret = oldInput && document.activeElement === oldInput ? oldInput.selectionStart : -1;

  var html = '<div class="chat-container">';

  // Header
  html += '<div class="chat-header">';
  html += '<div class="larry-chat-avatar small">' + getLarryAvatar(20) + '</div>';
  html += '<div class="chat-title">Larry AI</div>';
  html += '<button class="btn btn-sm btn-secondary" style="min-height:44px" ' +
    'onclick="newChat()">New chat</button>';
  html += '</div>';

  // Messages
  html += '<div class="chat-messages" id="chat-messages">';
  html += chatMessagesHtml();
  html += '</div>';

  // Input area
  html += '<div class="chat-input-area">';
  html += '<input type="text" class="chat-input" id="chat-input" aria-label="Ask Larry a question" placeholder="Ask Larry..." ';
  html += 'value="' + esc(_chatDraft) + '" oninput="onChatInput(this)" ';
  html += 'onkeydown="if(event.key===\'Enter\')sendChat()">';
  html += '<button class="chat-send-btn" style="min-height:44px" aria-label="Send" onclick="sendChat()" ' + (_chatSending ? 'disabled' : '') + '>\u{27A4}</button>';
  html += '</div>';

  html += '</div>';
  container.innerHTML = html;
  scrollChatToBottom();
  if (readingAt >= 0) document.getElementById('chat-messages').scrollTop = readingAt;
  if (caret >= 0) {
    var input = document.getElementById('chat-input');
    input.focus();
    input.setSelectionRange(caret, caret);
  }
}

// Only the message list. Re-rendering the whole tab replaced the input
// element, which on mobile closes the keyboard mid-conversation.
function renderChatMessages() {
  var msgs = document.getElementById('chat-messages');
  if (!msgs) { render(); return; }
  msgs.innerHTML = chatMessagesHtml();
  var sendBtn = document.querySelector('.chat-send-btn');
  if (sendBtn) sendBtn.disabled = _chatSending;
  scrollChatToBottom();
}

function scrollChatToBottom() {
  var msgs = document.getElementById('chat-messages');
  if (msgs) msgs.scrollTop = msgs.scrollHeight;
}

function newChat() {
  if (_chatHistory.length && !confirm('Start a new chat? This one will be erased.')) return;
  dropChatRun();
  _chatHistory = [];
  _chatPending = false;
  _chatResumed = false;
  _chatError = '';
  _chatCanRetry = false;
  saveChat();
  render();
}

function chatMessagesHtml() {
  var html = '';

  if (!_chatHistory.length) {
    // Welcome + quick asks
    html += '<div class="chat-bubble assistant">';
    html += '<div class="chat-avatar">' + getLarryAvatar(16) + ' Larry</div>';
    html += 'Hey! I\'m Larry, your fantasy basketball analyst. Ask me anything about your team, matchup, or the waiver wire.';
    html += '</div>';

    html += '<div class="quick-asks">';
    var quickAsks = [
      { label: '\u{1F3AF} Who should I start?', q: 'Who should I start this week?' },
      { label: '\u{1F4A1} Drop suggestions', q: 'Who should I consider dropping from my roster?' },
      { label: '\u{1F4CA} Matchup analysis', q: 'Analyze my current matchup and tell me my strengths and weaknesses.' },
      { label: '\u{1F50D} Waiver targets', q: 'Who are the best players available on the waiver wire right now?' },
      { label: '\u{1F4C8} Trade targets', q: 'What trade targets should I be looking at to improve my team?' },
      { label: '\u{1F52E} Playoff outlook', q: 'What are my playoff chances and what do I need to do to improve them?' }
    ];
    quickAsks.forEach(function(qa) {
      html += '<button class="quick-ask-btn" onclick="sendChat(\'' + qa.q.replace(/'/g, "\\'") + '\')">' + qa.label + '</button>';
    });
    html += '</div>';
  } else {
    // Day lines only once the chat holds something from before today.
    var showDays = chatDay(_chatHistory[0]) !== localDateStr(new Date());
    var shownDay = '';
    _chatHistory.forEach(function(msg) {
      var day = chatDay(msg);
      if (showDays && day && day !== shownDay) {
        html += '<div class="chat-day">' + esc(chatDayLabel(day)) + '</div>';
        shownDay = day;
      }
      html += '<div class="chat-bubble ' + msg.role + '">';
      if (msg.role === 'assistant') {
        html += '<div class="chat-avatar">' + getLarryAvatar(16) + ' Larry</div>';
      }
      html += formatChatMessage(msg.content);
      html += '</div>';
    });
  }

  // The live bubble. Built once per request; the deltas patch the two spans
  // inside it rather than re-rendering the list, so the message area does
  // not flicker and the input is never touched (mobile keyboard rule).
  if (_chatSending || _chatResumeDue) {
    html += '<div class="chat-bubble assistant"><div class="chat-avatar">' + getLarryAvatar(16) + ' Larry</div>';
    html += '<div id="chat-stream-think" class="chat-thinking">' + chatThinkingHtml() + '</div>';
    html += '<div id="chat-stream-text">' + chatStreamTextHtml() + '</div>';
    html += '</div>';
  }

  // Errors render here rather than being pushed into _chatHistory, so they
  // are never replayed to the model as if Larry had said them.
  if (_chatError) {
    html += '<div class="chat-bubble assistant" role="alert" style="border-left:3px solid var(--accent-red,#ef4444)">';
    html += '<div class="chat-avatar">' + getLarryAvatar(16) + ' Larry</div>';
    html += esc(_chatError);
    html += '<div style="margin-top:8px">';
    if (_chatCanRetry) {
      html += '<button class="btn btn-sm" style="min-height:44px;margin-right:8px" ' +
        'onclick="retryChat()">Retry</button>';
    }
    html += '<button class="btn btn-sm btn-secondary" ' +
      'style="min-height:44px" onclick="dismissChatError()">Dismiss</button>';
    html += '</div></div>';
  }

  return html;
}

// Thinking text is progress, not an answer. It is shown while the request
// is open, replaced by the answer, and never stored: pushing it into
// _chatHistory would replay the model's own reasoning back to it as
// something Larry had said out loud.
function chatThinkingHtml() {
  if (_chatResumeDue) {
    return '<span class="muted text-xs">Going back to your question...</span>';
  }
  if (!_chatStream || !_chatStream.think) {
    return '<div class="typing-dots"><span>.</span><span>.</span><span>.</span></div>';
  }
  return '<span class="muted text-xs">' + esc(_chatStream.think) + '</span>';
}

function chatStreamTextHtml() {
  if (!_chatStream || !_chatStream.text) return '';
  return formatChatMessage(_chatStream.text);
}

// Patch the live bubble in place. getElementById rather than a re-render so
// the input element is never replaced mid-answer.
function paintChatStream(stream) {
  if (stream !== _chatStream) return;
  var think = document.getElementById('chat-stream-think');
  var text = document.getElementById('chat-stream-text');
  if (!think || !text) { renderChatMessages(); return; }
  // Once the answer starts, the reasoning has served its purpose.
  think.innerHTML = (_chatStream && _chatStream.text) ? '' : chatThinkingHtml();
  text.innerHTML = chatStreamTextHtml();
  scrollChatToBottom();
}

function dismissChatError() {
  _chatError = '';
  _chatCanRetry = false;
  renderChatMessages();
}

function formatChatMessage(text) {
  if (!text) return '';
  // Basic markdown-like formatting
  return esc(text)
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

// Build STRUCTURED context for the server to render.
//
// This used to return a pre-formatted prompt string that the client also
// wrapped in a full system prompt and shipped to the function, which then
// forwarded it to Claude verbatim. That made the endpoint an open LLM proxy
// and put raw ESPN text (team names written by other managers) directly
// into the prompt. The client now sends only typed fields; the function
// sanitizes them and does all the prompt construction.
function buildChatContext() {
  // A sync clears durantComputedAt and only render paths recompute, so
  // opening chat first after a sync used to send every durantRank and
  // durantScore as undefined. Cheap when already current.
  Engines.ensureDURANT(S.allPlayers || []);

  var cats = getOrderedCategories();
  var rec = S.myTeam.record || { wins: 0, losses: 0, ties: 0 };
  var strat = S.matchup.strategy || {};

  // Real dates, not a count. The chat only ever got "games left 1" and
  // told the owner it could not see the schedule, then suggested a stream
  // whose one game was tonight, after pickups for tonight had closed.
  var win = getMatchupWindow() || {};
  var todayStr = localDateStr(new Date());
  var endStr = win.endStr || todayStr;
  var pickupFrom = pickupStartDateStr();

  function playerPayload(p, isFreeAgent) {
    var from = isFreeAgent ? pickupFrom : todayStr;
    var days = gameDatesBetween(p, from, endStr);
    return {
      gameDays: days.map(shortDayLabel),
      usableGames: days.length,
      name: p.name,
      pos: p.positions || [],
      team: p.nbaTeam,
      injury: p.injuryStatus,
      // The rank, not the internal score: the model quotes what it is
      // given, and "value 12.3" means nothing to the reader.
      rank: (!p.noEvidence && p.durantRank) ? p.durantRank : undefined,
      owned: p.percentOwned || 0
    };
  }

  // .slice() so building chat context does not reorder the real roster.
  var myPlayers = (S.myTeam.players || []).slice();
  myPlayers.sort(byDurantRank);

  // Reuse the engine's own filter so chat and the Roster tiles agree about
  // who is addable, rather than chat keeping a separate list of statuses.
  var freeAgents = (S.allPlayers || []).filter(function(p) {
    return p.onTeamId === 0 && Engines.isValidAddCandidate(p);
  });
  freeAgents.sort(byDurantRank);
  // For this matchup, free agents who still have a game a pickup made now
  // can use, best first. Plus the best overall for longer-term questions.
  var streamers = freeAgents.filter(function(p) {
    return gameDatesBetween(p, pickupFrom, endStr).length > 0;
  });

  var matchupCats = cats.map(function(cat) {
    return {
      cat: cat.abbr,
      my: (S.matchup.myScores || {})[cat.abbr] || 0,
      opp: (S.matchup.oppScores || {})[cat.abbr] || 0,
      winProb: strat.winProb ? strat.winProb[cat.abbr] : undefined
    };
  });

  // Hand over the engine's actual add/drop output so Larry and the Roster
  // tiles cannot contradict each other.
  var engineRecs = [];
  try {
    var recs = Engines.generateRecommendations(S.myTeam.players || [], S.allPlayers || []);
    engineRecs = recs.slice(0, 5).map(function(r) {
      return { action: r.action, improvement: r.improvement || 0 };
    });
  } catch (e) {
    engineRecs = [];
  }

  return {
    leagueName: S.league.name,
    scoringType: S.league.scoringType,
    teamCount: S.league.teamCount,
    categories: cats.map(function(c) { return c.abbr; }),
    teamName: S.myTeam.name,
    record: rec.wins + '-' + rec.losses + '-' + rec.ties,
    today: shortDayLabel(todayStr),
    pickupStartsOn: shortDayLabel(pickupFrom),
    pickupStartsToday: pickupFrom === todayStr,
    clock: (function() { var ph = matchupPhase(); return { now: ph.nowLabel, phase: ph.phase, planDay: shortDayLabel(ph.planDate), nextMatchup: ph.nextMatchup }; })(),
    pickups: pickupAllowance(),
    gamePlan: (typeof GamePlan !== 'undefined') ? GamePlan.summary() : null,
    // The Move and Game Plan themselves, with their reasons, and what Larry
    // said before them this matchup.
    memory: (typeof MatchupMemory !== 'undefined') ? MatchupMemory.forChat() : null,
    matchupEnds: win.endStr ? shortDayLabel(win.endStr) : '',
    matchup: {
      opponent: S.matchup.opponentName,
      daysLeft: win.daysLeft || 0,
      categories: matchupCats
    },
    strategy: {
      targets: strat.targets || [],
      locks: strat.locks || [],
      punts: strat.punts || []
    },
    roster: myPlayers.map(function(p) { return playerPayload(p, false); }),
    streamers: streamers.slice(0, 15).map(function(p) { return playerPayload(p, true); }),
    freeAgents: freeAgents.slice(0, 10).map(function(p) { return playerPayload(p, true); }),
    recommendations: engineRecs
  };
}

async function sendChat(presetMsg) {
  loadChat();
  var input = document.getElementById('chat-input');
  var message = presetMsg || (input ? input.value.trim() : '');
  if (!message || _chatSending) return;

  // A suggested question leaves what was being typed alone.
  if (!presetMsg) {
    if (input) input.value = '';
    _chatDraft = '';
  }
  addChatMessage('user', message);
  _chatResumeDue = false;
  _chatResumed = false;
  await runChatRequest();
}

// Resend the question already sitting at the end of _chatHistory. The user
// turn is a real turn and stays put; only the failed answer is retried, so
// a retry must not push the question again.
async function retryChat() {
  if (_chatSending) return;
  var last = _chatHistory.length ? _chatHistory[_chatHistory.length - 1] : null;
  if (!last || last.role !== 'user') return;
  // Their tap, so no more tries by himself after it.
  _chatResumeDue = false;
  _chatResumed = true;
  await runChatRequest();
}

// One request to the chat function. Streams text and thinking into the
// live bubble. Resolves with { tools, assistant } when Larry stopped to ask
// the app something, { cutShort } when the cap fired, or {} when done.
// Throws on failure, with _chatCanRetry set when another go might work.
// `stream` is this question's own { think, text }: an answer the owner has
// walked away from with New chat must not write into the next one. `net` runs
// a network step and turns a broken connection into a dropped error.
async function chatRound(messages, toolTurns, stream, net) {
  // No `system` field. The function builds the prompt; see the comment at
  // the top of netlify/functions/larry-chat.mjs.
  var request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: buildChatContext(),
      messages: messages,
      toolTurns: toolTurns
    })
  };
  if (net.signal) request.signal = net.signal;
  var response = await net.step(function() {
    return fetch('/.netlify/functions/larry-chat', request);
  });

  if (!response.ok) {
    var detail = '';
    try {
      var errJson = await response.json();
      detail = errJson && errJson.error ? errJson.error : '';
    } catch (parseErr) {
      detail = '';
    }
    // 504 is a timeout and 502/429 are upstream hiccups: all three are
    // worth another go. A 4xx from our own validation is not.
    _chatCanRetry = response.status === 504 || response.status === 502 ||
      response.status === 500 || response.status === 429;
    throw new Error(detail || ('Chat API error ' + response.status));
  }

  // Newline-delimited JSON, one frame per line. See the framing comment in
  // netlify/functions/larry-chat.mjs.
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new Error('This browser cannot stream the reply. Try reloading.');
  }
  var reader = response.body.getReader();
  var decoder = new TextDecoder();
  var buffer = '';
  var streamError = '';
  var ended = false;
  var out = {};

  for (;;) {
    var chunk = await net.step(function() { return reader.read(); });
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    var nl = buffer.indexOf('\n');
    while (nl >= 0) {
      var line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) {
        var evt = null;
        try { evt = JSON.parse(line); } catch (badLine) { evt = null; }
        if (evt) {
          if (typeof evt.t === 'string') {
            stream.text += evt.t;
            paintChatStream(stream);
          } else if (typeof evt.k === 'string') {
            stream.think += evt.k;
            paintChatStream(stream);
          } else if (typeof evt.u === 'string') {
            stream.think = ChatTools.label(evt.u) + '...';
            paintChatStream(stream);
          } else if (Array.isArray(evt.tools)) {
            out.tools = evt.tools;
            out.assistant = Array.isArray(evt.assistant) ? evt.assistant : [];
            ended = true;
          } else if (evt.done) {
            ended = true;
          } else if (evt.error === 'cut short') {
            out.cutShort = true;
            ended = true;
          } else if (typeof evt.error === 'string') {
            streamError = evt.error;
          }
        }
      }
      nl = buffer.indexOf('\n');
    }
  }

  if (streamError) {
    _chatCanRetry = true;
    throw new Error(streamError);
  }
  // The function always says how a reply ended. Silence means the connection
  // went first, so what arrived is not the whole answer.
  if (!ended) {
    if (_chatWentAway || !stream.text) throw chatDropped();
    out.cutShort = true;
  }
  return out;
}

function chatDropped() {
  var e = new Error('The connection dropped before I finished. Tap retry.');
  e.dropped = true;
  return e;
}

// The network side of one question: an abort signal, a clock, and one place
// that recognises a dead connection. iPhone Safari breaks an open request
// when the app goes to the background and only says so on the way back.
function chatNet() {
  var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  return {
    signal: ctl ? ctl.signal : undefined,
    abort: function() { if (ctl) ctl.abort(); },
    step: function(fn) {
      var timer = null;
      var due = Date.now() + CHAT_ROUND_MS;
      var clock = new Promise(function(resolve, reject) {
        function late() {
          if (ctl) ctl.abort();
          reject(chatDropped());
        }
        timer = setTimeout(function() {
          // Far past due means the phone had the app frozen. Give an answer
          // that is already waiting a moment to be read before giving up.
          if (Date.now() - due > 2000) timer = setTimeout(late, 5000);
          else late();
        }, CHAT_ROUND_MS);
      });
      return Promise.race([fn(), clock]).then(function(v) {
        clearTimeout(timer);
        return v;
      }, function() {
        clearTimeout(timer);
        throw chatDropped();
      });
    }
  };
}

async function runChatRequest() {
  var run = ++_chatRun;
  var stream = { think: '', text: '' };
  var net = chatNet();
  _chatSending = true;
  _chatError = '';
  _chatCanRetry = false;
  _chatStream = stream;
  _chatAbort = net;
  _chatWentAway = typeof document !== 'undefined' && !!document.hidden;
  // Saved before the request goes out, so leaving now cannot lose the
  // question.
  _chatPending = true;
  saveChat();
  // Message list only, so the input keeps focus and the mobile keyboard
  // stays open while Larry is thinking.
  renderChatMessages();

  var cutShort = false;
  var failed = null;
  var reply = '';

  try {
    var messages = chatMessagesToSend();

    // Tool rounds for THIS question only. Larry asks the app (js/chat-tools.js)
    // for what the snapshot does not hold; each round sends back every
    // earlier call and its answer. None of it enters _chatHistory: only the
    // final text does, same as before.
    var toolTurns = [];
    var MAX_ROUNDS = 6;
    for (var round = 0; round < MAX_ROUNDS; round++) {
      var result = await chatRound(messages, toolTurns, stream, net);
      if (run !== _chatRun) return;
      if (result.cutShort) { cutShort = true; break; }
      if (!result.tools) break;
      var labels = result.tools.map(function(c) { return ChatTools.label(c.name); });
      stream.think = labels.filter(function(l, i) { return labels.indexOf(l) === i; }).join(', ') + '...';
      paintChatStream(stream);
      var answers = await Promise.all(result.tools.map(function(c) {
        return ChatTools.run(c.name, c.input).then(function(text) {
          return { tool_use_id: c.id, content: text };
        });
      }));
      if (run !== _chatRun) return;
      toolTurns.push({ assistant: result.assistant, results: answers });
      // Text written before a tool call is usually "let me check"; keep it
      // apart from what comes next.
      if (stream.text && !/\n\n$/.test(stream.text)) stream.text += '\n\n';
    }

    reply = stream.text.replace(/\n+$/, '');
    if (cutShort) {
      // A partial answer is worth keeping; the note tells the reader why it
      // stops where it does, and tells the model the same thing if they
      // carry on asking questions.
      _chatCanRetry = true;
      // Plain text, not markdown: formatChatMessage only renders ** and
      // newlines, so underscores would show up as underscores.
      reply = reply ? reply + '\n\n(answer was cut short)' : '';
      if (!reply) {
        throw new Error('Larry took too long on that one. Tap retry.');
      }
    }
    if (!reply) {
      _chatCanRetry = true;
      throw new Error('Larry did not manage an answer. Tap retry.');
    }
  } catch (e) {
    failed = e;
  }

  // New chat, another team or a reset got here first: not this chat's answer.
  if (run !== _chatRun) return;

  _chatStream = null;
  _chatSending = false;
  _chatAbort = null;

  if (!failed) {
    addChatMessage('assistant', reply);
    _chatPending = false;
  } else if (failed.dropped && _chatWentAway && canResumeChat()) {
    // They left mid-answer and the phone cut the connection. Still pending.
    queueChatResume();
  } else {
    console.error('Chat error:', failed);
    // Show the error in the UI, do NOT push it into _chatHistory. Error
    // text in the history gets replayed to the model as a real assistant
    // turn on every subsequent message, which both wastes tokens and
    // teaches it that apologising about API keys is a normal reply.
    _chatError = failed.message || 'Something went wrong.';
    if (failed.dropped) _chatCanRetry = true;
    _chatPending = false;
  }
  saveChat();
  renderChatMessages();
}
