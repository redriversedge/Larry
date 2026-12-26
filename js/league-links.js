// ============================================================
// LARRY -- LEAGUE LINKS
// Open Larry from a personal link instead of pasting ESPN cookies.
// Server side: netlify/shared/league-pass.mjs. Design:
// docs/LEAGUE_PASS_SPEC.md.
//
// Two kinds of device:
//  - LINKED: S.espn.pass is set. No ESPN cookies on the device. The link's
//    secret is in an HttpOnly cookie, so nothing here can read it.
//  - OWNER: has his own ESPN cookies as before, plus an owner key kept in
//    its own localStorage entry so "Export Data" never includes it.
// ============================================================

var LeagueLinks = (function() {

  var API = '/api/league-pass';
  var OWNER_STORE = 'larry_links_owner';
  var TIP_STORE = 'larry_links_tip_done';

  // What fills the whole screen instead of the app, or null.
  // { state: 'busy' | 'error', message: '' , retry: fn }
  var _screen = null;
  // Settings card: { loading, error, code, league, invites, made }
  var _owner = {};
  var _labelDraft = '';
  var _triedSave = '';

  // --- SERVER ---
  function post(body) {
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function(resp) {
      return resp.json().then(function(data) {
        if (!resp.ok) {
          var err = new Error((data && data.message) || 'Something went wrong. Try again.');
          err.code = data && data.error;
          throw err;
        }
        return data;
      });
    });
  }

  // Resolve null instead of hanging the first screen on a slow network.
  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise(function(resolve) {
      setTimeout(function() { resolve(null); }, ms);
    })]);
  }

  // --- READING A LINK ---
  // Accepts the whole link, the text it was sent in, or just the fragment.
  function parseLink(text) {
    var m = /(?:^|#|&)p=([0-9a-f]{18}\.[A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(String(text || ''));
    return m ? m[1] : '';
  }

  function isLinked() { return !!(S.espn && S.espn.pass); }

  function setScreen(next) { _screen = next; render(); }

  // Called once by initApp, after state loads and before the first render.
  function boot() {
    var pass = parseLink(window.location.hash);
    var onJoin = window.location.pathname === '/join';
    if (pass || onJoin) {
      // Out of the address bar and the history before anything else runs.
      try { window.history.replaceState({}, '', '/'); } catch (e) { /* noop */ }
    }
    if (pass) {
      // Opening a link signs this device out of its own ESPN login, which
      // the owner would not expect when he only meant to look at one.
      if (S.setupComplete && S.espn.espnS2 && !isLinked() &&
          !window.confirm('This device is already connected with its own ESPN login. Switch it to this link?')) {
        return;
      }
      join(pass);
      return;
    }
    if (onJoin && !isLinked()) {
      _screen = { state: 'error', message: 'That link is incomplete. Copy the whole link and paste it below.' };
      return;
    }
    // Nothing saved here, but the cookie may still know this person: iOS
    // copies cookies (and nothing else) when Larry is added to the Home
    // Screen, and Safari clears localStorage after a week without a visit.
    if (!S.setupComplete && !S.espn.espnS2 && !isLinked()) restore();
  }

  function restore() {
    _screen = { state: 'busy', message: 'Opening Larry...' };
    withTimeout(post({ action: 'session' }), 4000).then(function(info) {
      if (info && info.ok) return adopt(info);
      setScreen(null);
    }).catch(function() { setScreen(null); });
  }

  function join(pass) {
    _screen = { state: 'busy', message: 'Opening your league...' };
    render();
    return post({ action: 'join', pass: pass }).then(adopt).catch(function(err) {
      setScreen({
        state: 'error',
        message: err.code ? err.message : 'Could not reach Larry. Check your connection and try again.',
        retry: err.code === 'link_off' ? null : function() { join(pass); }
      });
    });
  }

  // A sync already running still holds the old login. Let it finish first, or
  // it would write its answer over the linked state.
  function whenIdle(tries) {
    if (!SYNC_IN_PROGRESS || tries <= 0) return Promise.resolve();
    return new Promise(function(resolve) { setTimeout(resolve, 250); })
      .then(function() { return whenIdle(tries - 1); });
  }

  function adopt(info) {
    return whenIdle(100).then(function() { return apply(info); });
  }

  // Turn this device into a linked one and load the league.
  function apply(info) {
    var fresh = initState();
    var sameLeague = String(S.espn.leagueId) === String(info.leagueId);
    var teamId = info.teamId || (sameLeague ? S.myTeam.teamId : 0) || 0;
    if (!sameLeague) {
      ['league', 'myTeam', 'teams', 'matchup', 'allPlayers', 'freeAgents', 'analysisCache'].forEach(function(k) {
        S[k] = fresh[k];
      });
    }
    S.espn.leagueId = String(info.leagueId);
    S.espn.espnS2 = '';
    S.espn.swid = '';
    S.espn.connected = false;
    S.espn.cookieExpired = false;
    S.espn.lastSync = null;
    S.espn.pass = { label: info.label || '', teamSaved: info.teamId || 0, off: false };
    S.myTeam.teamId = teamId;
    S.setupComplete = true;
    S.initialized = true;
    saveState();
    return load();
  }

  function load() {
    _screen = { state: 'busy', message: 'Loading your league...' };
    render();
    return whenIdle(100).then(function() { return ESPNSync.syncAll(); }).then(function() {
      if (S.espn.connected) {
        _screen = null;
        buildNav(); render(); updateNav();
        startAutoRefresh();
        return;
      }
      setScreen({
        state: 'error',
        message: S.espn.cookieExpired ? expiredMessage() : 'Could not load the league. Try again in a minute.',
        retry: load
      });
    });
  }

  function expiredMessage() {
    return isLinked() && S.espn.pass.off
      ? 'This Larry link was turned off. Ask for a new one.'
      : 'Larry\'s league connection needs a refresh. Ask whoever sent your link to reconnect ESPN.';
  }

  // render() asks this first. True when it drew something.
  function renderScreen(container) {
    if (!_screen) return false;
    var html = '<div class="setup-container"><div class="setup-logo"><div class="larry-avatar large">' +
      getLarryAvatar(96) + '</div></div><div class="setup-card" style="text-align:center">';
    if (_screen.state === 'busy') {
      html += '<div class="setup-spinner"></div><p>' + esc(_screen.message) + '</p>';
    } else {
      html += '<p style="margin-bottom:16px">' + esc(_screen.message) + '</p>';
      if (_screen.retry) {
        html += '<button class="btn btn-primary btn-full" style="min-height:44px" onclick="LeagueLinks.retry()">Try again</button>';
      }
      html += '<button class="btn btn-secondary btn-full" style="min-height:44px;margin-top:8px" onclick="LeagueLinks.paste()">Paste your Larry link</button>';
      html += '<button class="btn btn-secondary btn-full" style="min-height:44px;margin-top:8px" onclick="LeagueLinks.close()">Go to Larry</button>';
    }
    container.innerHTML = html + '</div></div>';
    return true;
  }

  function isBusy() { return !!_screen; }
  function retry() { var fn = _screen && _screen.retry; if (fn) fn(); }
  function close() { setScreen(null); }

  // For a Home Screen app the link did not follow. The clipboard read has to
  // start inside the tap or iOS refuses it.
  function paste() {
    var use = function(text) {
      var pass = parseLink(text);
      if (!pass) {
        // Undefined means the clipboard could not be read or held no link.
        var typed = window.prompt('Paste your whole Larry link here:');
        if (typed === null) return;
        pass = parseLink(typed);
      }
      if (!pass) { showToast('That is not a Larry link. Copy the whole link and try again.', 'error'); return; }
      join(pass);
    };
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(use, function() { use(''); });
    } else {
      use('');
    }
  }

  // --- LINKED DEVICES ---
  // Remember the team on the server, so the Home Screen copy (which gets the
  // cookie but not localStorage) opens on the right one.
  function rememberTeam() {
    if (!isLinked()) return;
    var teamId = (S.myTeam && S.myTeam.teamId) || 0;
    if (!teamId || S.espn.pass.teamSaved === teamId) return;
    post({ action: 'team', teamId: teamId }).then(function() {
      if (!isLinked()) return;
      S.espn.pass.teamSaved = teamId;
      autosave();
    }).catch(function() { /* tried again after the next sync */ });
  }

  // Clear the cookie, or the next visit would sign straight back in.
  function forget() {
    if (isLinked()) post({ action: 'leave' }).catch(function() { /* offline: nothing to undo */ });
  }

  function renderExpiredBanner() {
    return '<div class="alert alert-danger" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:200px">' + esc(expiredMessage()) + '</div>' +
      (S.espn.pass.off
        ? '<button class="btn btn-primary btn-sm" style="min-height:44px" onclick="LeagueLinks.paste()">Paste new link</button>'
        : '<button class="btn btn-primary btn-sm" style="min-height:44px" onclick="ESPNSync.syncAll()">Try again</button>') +
      '</div>';
  }

  function isIosBrowserTab() {
    var ua = navigator.userAgent || '';
    var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    var installed = navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    return ios && !installed;
  }

  function renderInstallTip() {
    if (!isLinked() || S.espn.cookieExpired || !isIosBrowserTab()) return '';
    try { if (localStorage.getItem(TIP_STORE)) return ''; } catch (e) { return ''; }
    return '<div class="alert alert-info" style="margin-bottom:12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:200px"><strong>Keep Larry on your Home Screen:</strong> tap Share, then Add to Home Screen. ' +
      'If you already had a Larry icon, delete the old one.</div>' +
      '<button class="btn btn-secondary btn-sm" style="min-height:44px" onclick="LeagueLinks.dismissTip()">Got it</button></div>';
  }

  function dismissTip() {
    try { localStorage.setItem(TIP_STORE, '1'); } catch (e) { /* shows again */ }
    render();
  }

  // --- OWNER ---
  function ownerRecord() {
    try { return JSON.parse(localStorage.getItem(OWNER_STORE) || '{}') || {}; } catch (e) { return {}; }
  }

  function saveOwnerRecord(rec) {
    try { localStorage.setItem(OWNER_STORE, JSON.stringify(rec)); } catch (e) { console.error('owner key not saved:', e.message); }
  }

  // Tells "same login as last time" from "reconnected". Not a secret: the
  // login itself sits in localStorage next to it.
  function fingerprint() {
    var s = S.espn.leagueId + '|' + S.espn.espnS2 + '|' + S.espn.swid;
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return s.length + ':' + h;
  }

  function saveLogin() {
    var mark = fingerprint();
    return post({
      action: 'save-login', ownerKey: ownerRecord().key,
      leagueId: S.espn.leagueId, espnS2: S.espn.espnS2, swid: S.espn.swid
    }).then(function(data) {
      var rec = ownerRecord();
      rec.sent = mark;
      saveOwnerRecord(rec);
      _owner.league = data.league;
      _owner.invites = data.invites;
      return data;
    });
  }

  // Runs after every good sync, so the ESPN login is known to work. When it
  // changed since the last save, the owner has reconnected: update the
  // server and everyone's links carry on.
  function afterSync() {
    if (isLinked()) { rememberTeam(); return; }
    var rec = ownerRecord();
    if (!rec.key || !rec.sent || !S.espn.espnS2) return;
    var mark = fingerprint();
    if (rec.sent === mark || _triedSave === mark) return;
    _triedSave = mark;
    saveLogin().then(function() {
      showToast('League links updated with your new ESPN login.', 'success');
    }).catch(function(err) { console.warn('league links not updated:', err.message); });
  }

  function randomKey() {
    var bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function copy(text, said) {
    var done = function() { showToast(said, 'success'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function() { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  }

  // The two Netlify lines. Made here and copied, never shown or sent.
  function copySetupKeys() {
    if (ownerRecord().key && !window.confirm('Make new keys? If the old ones are already in Netlify, replacing them turns off every link.')) return;
    var owner = randomKey();
    saveOwnerRecord({ key: owner });
    _owner = {};
    copy('LEAGUE_PASS_KEY=' + randomKey() + '\nLEAGUE_PASS_OWNER_KEY=' + owner, 'Setup keys copied');
    render();
  }

  function enterOwnerKey() {
    var typed = window.prompt('Paste LEAGUE_PASS_OWNER_KEY from Netlify:');
    if (!typed) return;
    saveOwnerRecord({ key: typed.trim().replace(/^LEAGUE_PASS_OWNER_KEY=/, '') });
    refresh();
  }

  // One owner call: show it working, then show what came back.
  function run(promise) {
    _owner.loading = true;
    _owner.error = '';
    render();
    return promise.then(function(data) {
      _owner.loading = false;
      _owner.loaded = true;
      _owner.code = '';
      if (data.league !== undefined) _owner.league = data.league;
      if (data.invites) _owner.invites = data.invites;
      render();
      return data;
    }).catch(function(err) {
      _owner.loading = false;
      _owner.loaded = true;
      _owner.error = err.code ? err.message : 'Could not reach Larry. Check your connection.';
      _owner.code = err.code || 'network';
      render();
      return null;
    });
  }

  function ownerPost(body) { body.ownerKey = ownerRecord().key; return post(body); }
  function refresh() { _owner = {}; return run(ownerPost({ action: 'status' })); }
  function save() { return run(saveLogin()); }

  function invite() {
    var label = _labelDraft.trim();
    if (!label) { showToast('Add a name first.', 'error'); return null; }
    return run(ownerPost({ action: 'invite', label: label }).then(function(made) {
      _labelDraft = '';
      _owner.made = { label: made.label, link: made.link };
      return ownerPost({ action: 'status' });
    }));
  }

  function revoke(id) {
    var row = (_owner.invites || []).filter(function(r) { return r.id === id; })[0];
    if (!row || !window.confirm('Turn off the link for ' + row.label + '? It stops working on every device that used it.')) return null;
    _owner.made = null;
    return run(ownerPost({ action: 'revoke', id: id }));
  }

  function removeAll() {
    if (!window.confirm('Remove your saved ESPN login and turn off every link?')) return null;
    _owner.made = null;
    return run(ownerPost({ action: 'remove-all' }).then(function(data) {
      var rec = ownerRecord();
      delete rec.sent;
      saveOwnerRecord(rec);
      return data;
    }));
  }

  function share() {
    var made = _owner.made;
    if (!made) return;
    if (navigator.share) {
      navigator.share({ title: 'Larry', text: 'Your Larry link. Open it and pick your team.', url: made.link })
        .catch(function(e) { if (e && e.name !== 'AbortError') copy(made.link, 'Link copied'); });
    } else { copy(made.link, 'Link copied'); }
  }

  function copyLink() { if (_owner.made) copy(_owner.made.link, 'Link copied'); }
  function setLabel(v) { _labelDraft = String(v || ''); }

  function button(kind, onclick, text) {
    return '<button class="btn ' + kind + ' btn-full" style="min-height:44px;margin-top:8px" onclick="' + onclick + '">' + text + '</button>';
  }
  function note(text) { return '<div class="settings-row"><span>' + text + '</span></div>'; }

  function renderSettingsCard() {
    var html = '<div class="card"><div class="card-header">' + (isLinked() ? 'Your Larry Link' : 'League Links') + '</div>';
    if (isLinked()) {
      html += note('Opened with the link for ' + esc(S.espn.pass.label) + '. No ESPN login is kept on this device.');
      html += button('btn-secondary', 'changeTeam()', 'Change team');
      html += button('btn-secondary', 'LeagueLinks.paste()', 'Paste a new link');
      return html + '</div>';
    }
    if (!ownerRecord().key) {
      html += note('Give people in your league a personal link, so they never paste an ESPN login. Your login is stored encrypted on Larry\'s server and is never sent to their phones.');
      html += note('To set it up, copy two keys and paste them into your own Netlify site, for production only, then redeploy.');
      html += button('btn-primary', 'LeagueLinks.copySetupKeys()', 'Copy setup keys');
      html += button('btn-secondary', 'LeagueLinks.enterOwnerKey()', 'I already have an owner key');
      return html + '</div>';
    }
    if (!_owner.loaded && !_owner.loading) setTimeout(refresh, 0);
    if (_owner.loading || !_owner.loaded) return html + note('Checking...') + '</div>';

    if (_owner.error) html += '<div class="alert alert-danger">' + esc(_owner.error) + '</div>';
    if (_owner.code === 'not_configured') {
      html += note('Paste the two keys into Netlify, for production only, then redeploy. Lost them? Copy new ones.');
      html += button('btn-primary', 'LeagueLinks.refresh()', 'Check again');
      html += button('btn-secondary', 'LeagueLinks.copySetupKeys()', 'Copy new setup keys');
      return html + '</div>';
    }
    if (_owner.code === 'owner_key') {
      html += button('btn-primary', 'LeagueLinks.enterOwnerKey()', 'Enter the owner key');
      html += button('btn-secondary', 'LeagueLinks.refresh()', 'Check again');
      return html + '</div>';
    }

    var league = _owner.league;
    if (!league) {
      html += note('Save the ESPN login on this device, encrypted, so your links can read the league. Larry only ever reads.');
      html += button('btn-primary', 'LeagueLinks.save()', 'Save my ESPN login');
      return html + '</div>';
    }
    html += '<div class="settings-row"><label>ESPN login</label><span class="' + (league.expired ? 'stat-negative' : 'stat-positive') + '">' +
      (league.expired ? 'Expired' : 'Saved ' + esc(new Date(league.savedAt).toLocaleDateString())) + '</span></div>';
    if (league.expired) {
      html += note('Reconnect ESPN on this device and the links start working again.');
      html += button('btn-primary', 'reconnectEspn()', 'Reconnect ESPN');
      html += button('btn-secondary', 'LeagueLinks.save()', 'Save this device\'s login again');
    }
    (_owner.invites || []).forEach(function(row) {
      html += '<div class="settings-row"><div><strong>' + esc(row.label) + '</strong><div class="text-xs muted">' +
        (row.lastUsedAt ? 'Last used ' + esc(new Date(row.lastUsedAt).toLocaleDateString()) : 'Not opened yet') + '</div></div>' +
        '<button class="btn btn-sm btn-secondary" style="min-height:44px" onclick="LeagueLinks.revoke(\'' + esc(row.id) + '\')">Turn off</button></div>';
    });
    if (_owner.made) {
      html += '<div class="alert alert-info">The link for ' + esc(_owner.made.label) + ' is ready. It is only shown now, so send it before you leave this page.</div>';
      html += button('btn-primary', 'LeagueLinks.share()', 'Share the link');
      html += button('btn-secondary', 'LeagueLinks.copyLink()', 'Copy the link');
    }
    html += '<div class="settings-row"><label for="link-name">Name</label>' +
      '<input id="link-name" type="text" maxlength="30" class="filter-search" placeholder="Who is it for?" value="' + esc(_labelDraft) + '" ' +
      'oninput="LeagueLinks.setLabel(this.value)"></div>';
    html += button(_owner.made ? 'btn-secondary' : 'btn-primary', 'LeagueLinks.invite()', 'Make a link');
    html += '<div class="text-xs muted" style="padding:8px 12px">Anyone holding a link can read your league until you turn it off.</div>';
    html += button('btn-warning', 'LeagueLinks.removeAll()', 'Remove saved login and all links');
    return html + '</div>';
  }

  return {
    boot: boot,
    parseLink: parseLink,
    isLinked: isLinked,
    isBusy: isBusy,
    renderScreen: renderScreen,
    retry: retry,
    close: close,
    paste: paste,
    rememberTeam: rememberTeam,
    forget: forget,
    afterSync: afterSync,
    renderExpiredBanner: renderExpiredBanner,
    renderInstallTip: renderInstallTip,
    dismissTip: dismissTip,
    renderSettingsCard: renderSettingsCard,
    copySetupKeys: copySetupKeys,
    enterOwnerKey: enterOwnerKey,
    refresh: refresh,
    save: save,
    invite: invite,
    revoke: revoke,
    removeAll: removeAll,
    share: share,
    copyLink: copyLink,
    setLabel: setLabel
  };
})();
