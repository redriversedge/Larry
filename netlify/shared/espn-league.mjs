// netlify/shared/espn-league.mjs
//
// One read of ESPN's private-league API with the owner's saved cookies.
// Server side only. GET against ESPN's read host and nothing else, so no
// path through here can change anything on ESPN.

const ESPN_BASE = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/seasons/';
const TIMEOUT_MS = 9000;

// The NBA season id is the year it ENDS in: December 2026 is 2027.
export function currentSeason(now = new Date()) {
  const [y, m] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit',
  }).format(now).split('-').map(Number);
  return String(m >= 8 ? y + 1 : y);
}

// Resolves { status, body } with body as text. Network failures and timeouts
// come back as status 0 rather than throwing.
export async function readLeague({ leagueId, season, views, params, filter, cookies }, fetchImpl = fetch) {
  const qs = new URLSearchParams();
  views.forEach((v) => qs.append('view', v));
  Object.keys(params || {}).forEach((k) => qs.set(k, params[k]));
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'Mozilla/5.0',
    Cookie: 'espn_s2=' + cookies.espnS2 + '; SWID=' + cookies.swid,
  };
  if (filter) headers['x-fantasy-filter'] = filter;
  const url = ESPN_BASE + season + '/segments/0/leagues/' + leagueId + '?' + qs.toString();
  try {
    const resp = await fetchImpl(url, {
      headers,
      // A redirect would carry the owner's cookies to wherever it points.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: resp.status, body: await resp.text() };
  } catch (e) {
    return { status: 0, body: '' };
  }
}
