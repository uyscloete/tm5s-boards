// Shared by the website pages: the website's home, its sign-in, kept board pages and reused signed links (TM5S
// stand_sync). Function declarations, not consts: board.html replaces the document with the V3 page and remote.js
// still finds them on the window.

// The home (stand_sync HOMES; one switch, TM5S_WEBSITE_HOME, written into config.js by `stands site`). Test Stands:
// tables by their own names, bucket stands. Tech KB (J73, Ace 2026-12-05): the same tables with a tm5s_ prefix,
// bucket tm5s-stands, Sign in with Zoho through the Tech KB's own Supabase Auth.
function tm5sTable(name) { return (TM5S_SITE.prefix || '') + name; }
function tm5sBucket() { return TM5S_SITE.bucket || 'stands'; }
// Kept links and pages carry the home, so a link signed by the other project is never reused after the switch.
function tm5sKeep(name) { return TM5S_SITE.home && TM5S_SITE.home !== 'test-stands' ? TM5S_SITE.home + '/' + name : name; }

// The browser client. With the Tech KB the sign-in is PKCE: Zoho sends the person back with a one-time code in the
// address, never a token, and supabase-js exchanges it as the page starts (detectSessionInUrl) and takes it out of the
// address (auth-js 2.65.0, the version supabase-js 2.45.4 loads: GoTrueClient _initialize).
function tm5sClient() {
  return supabase.createClient(TM5S_SITE.url, TM5S_SITE.anonKey, TM5S_SITE.signin ? {auth: {flowType: 'pkce'}} : undefined);
}

// Sign in with Zoho on the Tech KB: Supabase Auth's custom OIDC provider "custom:zoho", the one the ECU Pro Knowledge
// connector signs in with. supabase-js: signInWithOAuth({provider: 'custom:<id>'})
// (https://supabase.com/docs/guides/auth/custom-oauth-providers). supabase-js 2.45.4 passes the provider through to
// /authorize?provider=custom%3Azoho as it is (auth-js 2.65.0 _getUrlForProvider); only its TypeScript type lists the
// built-in providers, and this page is plain JavaScript. `back` must be on the Tech KB's Redirect URLs list, or Supabase
// sends the person to the Site URL instead (https://supabase.com/docs/guides/auth/redirect-urls).
async function tm5sSignInWithZoho(sb, back) {
  const {data, error} = await sb.auth.signInWithOAuth({provider: TM5S_SITE.signin.provider, options: {redirectTo: back}});
  if (error) throw error;
  return data;
}

// Whether the signed-in person is active ECU Pro staff: the press function's GET /address answers only for an active
// kb_staff member (kb_staff_for_user, which also links this sign-in to their row on the first call, so the tables'
// read rule kb_staff_signed_in finds them). {ok: true} or {ok: false, out: true when the sign-in must end, why}.
async function tm5sStaffCheck(sb) {
  const {data: {session}} = await sb.auth.getSession();
  if (!session) return {ok: false, out: true, why: 'Sign in first.'};
  let response;
  try {
    response = await fetch(TM5S_SITE.press + '/address', {headers: {apikey: TM5S_SITE.anonKey, Authorization: 'Bearer ' + session.access_token}});
  } catch (error) {
    return {ok: false, out: false, why: 'The staff list could not be asked (' + (error.message || error) + ').'};
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok) return {ok: true};
  const why = body.error_message || ('The staff check answered ' + response.status + '.');
  return {ok: false, out: response.status === 401 || response.status === 403, why};
}

// A published page never changes (its name carries its revision and fingerprint), so the browser
// keeps it; a later visit opens without downloading it again.
async function tm5sStandPage(sb, path) {
  const key = new Request(new URL('stand-page/' + tm5sKeep(path), location.href));
  const cache = typeof caches === 'undefined' ? null : await caches.open('tm5s-stand-pages').catch(() => null);
  const kept = cache && await cache.match(key);
  if (kept) return kept.blob();
  const {data, error} = await sb.storage.from(tm5sBucket()).download(path);
  if (error) throw error;
  if (cache) await cache.put(key, new Response(data)).catch(() => {});
  return data;
}

// The same signed link for a photo while it is valid lets the browser reuse the photo it holds.
async function tm5sSignedLinks(sb, names) {
  const links = {}, wanted = [], now = Date.now();
  for (const name of names) {
    try {
      const kept = JSON.parse(localStorage.getItem('tm5s-signed:' + tm5sKeep(name)) || 'null');
      if (kept && kept.until - now > 2 * 3600 * 1000) { links[name] = kept.url; continue; }
    } catch (error) { /* No browser storage: sign again. */ }
    wanted.push(name);
  }
  if (wanted.length) {
    const {data, error} = await sb.storage.from(tm5sBucket()).createSignedUrls(wanted.map(name => 'assets/' + name), 12 * 3600);
    if (error) throw error;
    data.forEach((row, i) => {
      links[wanted[i]] = row.signedUrl;
      try { localStorage.setItem('tm5s-signed:' + tm5sKeep(wanted[i]), JSON.stringify({url: row.signedUrl, until: now + 12 * 3600 * 1000})); } catch (error) { /* kept for this visit only */ }
    });
  }
  return links;
}
