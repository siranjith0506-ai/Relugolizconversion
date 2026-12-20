// Shared Supabase client + auth/session helpers for the Relugoliz portal.
// Loaded by index.html, employee.html and admin.html.
//
// Deliberately using `var` (not `const`/`let`) for every top-level binding
// in this file. `const`/`let` share one global scope across every <script>
// tag on a page, so if this file is ever included twice — a duplicate
// <script src="shared.js">, a stale cached copy served alongside a fresh
// one, a CDN/edge quirk, anything — the second run throws "Identifier has
// already been declared" and the WHOLE script fails before a single
// function in it gets defined, which is what cascades into every other
// "is not defined" error on the page. `var` simply re-assigns on a second
// run instead of throwing, so the page works even if this file somehow
// loads more than once.

var SUPABASE_URL = 'https://qhjjkhbxtahizasajtbu.supabase.co';
var SUPABASE_ANON_KEY = 'sb_publishable_ssbOIk9cZ2wQPi5oLmOQpA_yQF1Rn50';

var supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// There is no email-based login in this portal. Every employee signs in
// with a plain Login ID that their HO Admin assigns (e.g. "SBO102").
// Supabase Auth still needs something shaped like an email internally, so
// we silently append this fixed, non-routable domain — it's never shown
// to anyone and never needs to receive mail.
var LOGIN_DOMAIN = '@relugoliz.internal';
function loginIdToEmail(loginId) {
  return String(loginId).trim().toLowerCase().replace(/\s+/g, '') + LOGIN_DOMAIN;
}

// Resolves to { session, me } where `me` is the signed-in user's row in
// `employees`, or null if no employees row is linked yet (orphan login).
async function getSessionAndProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return { session: null, me: null };
  const { data: me, error } = await supabase
    .from('employees')
    .select('*')
    .eq('auth_user_id', session.user.id)
    .maybeSingle();
  if (error) console.error('profile lookup failed', error);
  return { session, me: me || null };
}

// Call at the top of employee.html / admin.html. Redirects to the login
// page if there's no session, and routes an SBO away from the admin
// console (or a manager away from the SBO console) to the right page.
async function requireRole(allowedRoles) {
  const { session, me } = await getSessionAndProfile();
  if (!session) {
    window.location.href = 'index.html';
    return null;
  }
  if (!me) {
    document.body.innerHTML =
      '<div style="font:15px sans-serif;max-width:480px;margin:80px auto;text-align:center;color:#444">' +
      '<h2>Account not yet provisioned</h2>' +
      '<p>Your sign-in worked, but no employee record is linked to this login yet. ' +
      'Ask your HO Admin to add you in <i>Employee &amp; Mapping</i>.</p>' +
      '<button onclick="supabase.auth.signOut().then(()=>location.href=\'index.html\')" ' +
      'style="margin-top:14px;padding:10px 16px;border:0;border-radius:8px;background:#c92732;color:#fff;cursor:pointer">Sign out</button></div>';
    throw new Error('no-employee-profile');
  }
  if (!me.active) {
    document.body.innerHTML = '<div style="font:15px sans-serif;max-width:480px;margin:80px auto;text-align:center;color:#444">' +
      '<h2>Account deactivated</h2><p>Contact your HO Admin.</p></div>';
    throw new Error('inactive-employee');
  }
  if (!allowedRoles.includes(me.role)) {
    window.location.href = me.role === 'SBO' ? 'employee.html' : 'admin.html';
    return null;
  }
  return me;
}

function fmtDate(d) {
  if (!d) return '—';
  return new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function signOut() {
  await supabase.auth.signOut();
  window.location.href = 'index.html';
}
