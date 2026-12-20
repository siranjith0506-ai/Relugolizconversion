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

// ---------------------------------------------------------------------
// Shared responsive behaviour for every page (index.html is a no-op here
// since it has no tables/modals/off-canvas nav — this just does nothing
// extra on that page).
//
// 1. Turns any wide data table inside an element with class "tablewrap"
//    into a stacked card list on narrow screens, with each cell labelled
//    from its column header — no horizontal scrolling, no lost data, and
//    no need to touch the dozens of places that build these tables with
//    template strings. Labels are (re)applied automatically whenever a
//    table's body changes.
// 2. Keeps modals/dropdowns/pop-ups inside the viewport on small screens
//    (scrollable instead of cut off).
// These rules are additive on top of each page's own CSS and only change
// presentation, never markup, data or behaviour.
// ---------------------------------------------------------------------
(function injectResponsiveBaseStyles() {
  var style = document.createElement('style');
  style.textContent = `
    @media (max-width: 760px) {
      .tablewrap table, .tablepanel table, .tablewrap thead, .tablepanel thead,
      .tablewrap tbody, .tablepanel tbody, .tablewrap tr, .tablepanel tr,
      .tablewrap th, .tablepanel th, .tablewrap td, .tablepanel td {
        display: block; width: 100%;
      }
      .tablewrap thead, .tablepanel thead { position: absolute; left: -9999px; top: -9999px; }
      .tablewrap table, .tablepanel table { border: 0; min-width: 0 !important; }
      .tablewrap tbody tr, .tablepanel tbody tr {
        border: 1px solid #e5e7eb; border-radius: 12px; margin: 0 0 12px; padding: 4px 0;
        background: #fff; box-shadow: 0 1px 4px rgba(20,20,30,.05);
      }
      .tablewrap tbody tr:last-child, .tablepanel tbody tr:last-child { margin-bottom: 0; }
      .tablewrap td, .tablepanel td {
        display: flex; justify-content: space-between; align-items: center; gap: 12px;
        text-align: right; white-space: normal; word-break: break-word;
        border-top: 1px solid #f1f1f3; padding: 10px 14px;
      }
      .tablewrap tr td:first-child, .tablepanel tr td:first-child { border-top: 0; }
      .tablewrap td[data-label]::before, .tablepanel td[data-label]::before {
        content: attr(data-label); text-align: left; font-weight: 700; font-size: 11px;
        letter-spacing: .4px; text-transform: uppercase; color: #8290a0; flex: none; margin-right: auto;
      }
      .tablewrap td:not([data-label]), .tablepanel td:not([data-label]) { display: none; }
    }
    @media (max-width: 600px) {
      .modal .modalbox, .modalback .modal { max-height: 88vh; overflow-y: auto; }
    }
    .modalbox, .modal > div { max-height: 90vh; overflow-y: auto; }
  `;
  document.head.appendChild(style);
})();

function applyResponsiveTableLabels(root) {
  (root || document).querySelectorAll('.tablewrap table, table').forEach(function (table) {
    var headers = Array.prototype.map.call(table.querySelectorAll('thead th'), function (th) { return th.textContent.trim(); });
    if (!headers.length) return;
    table.querySelectorAll('tbody tr').forEach(function (tr) {
      Array.prototype.forEach.call(tr.children, function (td, i) {
        if (headers[i]) td.setAttribute('data-label', headers[i]);
      });
    });
  });
}

document.addEventListener('DOMContentLoaded', function () {
  applyResponsiveTableLabels();
  var pending = false;
  var observer = new MutationObserver(function () {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { applyResponsiveTableLabels(); pending = false; });
  });
  observer.observe(document.body, { childList: true, subtree: true });
});

// Generic off-canvas mobile nav: call once after the sidebar/topbar exist.
// sidebarSel is the sidebar element, toggleSel is the hamburger button to
// create/wire inside topbarSel (a button is inserted at its start if one
// with id "navToggle" doesn't already exist).
function setupMobileNav(sidebarSel, topbarSel) {
  var sidebar = document.querySelector(sidebarSel);
  var topbar = document.querySelector(topbarSel);
  if (!sidebar || !topbar) return;
  var overlay = document.createElement('div');
  overlay.id = 'navOverlay';
  overlay.style.cssText = 'display:none;position:fixed;inset:0;background:#0006;z-index:14';
  document.body.appendChild(overlay);
  var btn = document.createElement('button');
  btn.id = 'navToggle';
  btn.setAttribute('aria-label', 'Menu');
  btn.textContent = '☰';
  btn.style.cssText = 'display:none;background:transparent;border:0;color:inherit;font-size:22px;cursor:pointer;padding:4px 10px;margin-right:8px';
  topbar.insertBefore(btn, topbar.firstChild);
  function open() { sidebar.classList.add('nav-open'); overlay.style.display = 'block'; }
  function close() { sidebar.classList.remove('nav-open'); overlay.style.display = 'none'; }
  btn.addEventListener('click', function () { sidebar.classList.contains('nav-open') ? close() : open(); });
  overlay.addEventListener('click', close);
  sidebar.querySelectorAll('button, .navbtn').forEach(function (b) { b.addEventListener('click', close); });
  var style = document.createElement('style');
  style.textContent = `
    @media (max-width: 860px) {
      #navToggle { display: inline-block !important; }
      ${sidebarSel} {
        position: fixed; top: 0; left: 0; height: 100vh; z-index: 15;
        transform: translateX(-100%); transition: transform .22s ease; overflow-y: auto;
      }
      ${sidebarSel}.nav-open { transform: translateX(0); box-shadow: 0 0 40px rgba(0,0,0,.35); }
    }
  `;
  document.head.appendChild(style);
}
