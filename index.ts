// Supabase Edge Function: admin-create-employee
//
// Handles the two pieces of user management that the browser's anon key can
// never be allowed to do itself: creating another person's Supabase Auth
// login, and resetting another person's password. Both require the
// service-role key, which this function reads from the SUPABASE_SERVICE_ROLE_KEY
// environment variable that Supabase injects automatically into every Edge
// Function at deploy time — it is never sent to, stored in, or requested
// from the browser.
//
// There is no email-based login in this portal. Every employee's Login ID
// is turned into a synthetic address (loginId + "@relugoliz.internal") only
// so Supabase Auth — which is built around email-shaped identifiers — has
// something to store; nothing is ever actually emailed to that address.
//
// Deploy with:
//   supabase functions deploy admin-create-employee
//
// Request body (JSON):
//   { action: "create", name, loginId, password, role, hq?, region?, zone?, reportsTo? }
//   { action: "reset_password", employeeId, newPassword }
//
// Authorization:
//   - "create" with role "ADMIN" is allowed with NO caller session only when
//     the employees table is still empty — this is the one-time "Create
//     first Admin account" bootstrap flow on the login page. Once at least
//     one employee row exists, every call (create or reset_password) must
//     come from a signed-in employee whose own employees.role is 'ADMIN'.

import { createClient } from 'npm:@supabase/supabase-js@2';

const LOGIN_DOMAIN = '@relugoliz.internal';
const LOGIN_ID_RE = /^[a-z0-9._-]{2,32}$/;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function loginIdToEmail(loginId: string) {
  return loginId.trim().toLowerCase().replace(/\s+/g, '') + LOGIN_DOMAIN;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // Service-role client: bypasses RLS, used only for the specific admin
  // operations below — never returned or exposed to the caller.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body.' }, 400);
  }
  const action = body.action;

  // ---- Work out whether this is the one-time bootstrap case -------------
  const { count: employeeCount, error: countErr } = await admin
    .from('employees')
    .select('id', { count: 'exact', head: true });
  if (countErr) return json({ error: 'Could not check employee count: ' + countErr.message }, 500);
  const isBootstrap = (employeeCount ?? 0) === 0;

  // ---- Authorization ------------------------------------------------------
  // Bootstrap: only "create" + role "ADMIN" is allowed with no caller at all,
  // and only while the table is still empty. Every other case requires the
  // caller to be a signed-in, active ADMIN employee.
  let callerIsAdmin = false;
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  if (jwt) {
    const { data: userData } = await admin.auth.getUser(jwt);
    const callerUserId = userData?.user?.id;
    if (callerUserId) {
      const { data: callerEmp } = await admin
        .from('employees')
        .select('role, active')
        .eq('auth_user_id', callerUserId)
        .maybeSingle();
      callerIsAdmin = !!callerEmp && callerEmp.role === 'ADMIN' && callerEmp.active === true;
    }
  }

  const isBootstrapCreate = isBootstrap && action === 'create' && body.role === 'ADMIN';
  if (!isBootstrapCreate && !callerIsAdmin) {
    return json({ error: 'Only an active Admin can do this.' }, 403);
  }

  // ---- action: create -----------------------------------------------------
  if (action === 'create') {
    const name = String(body.name || '').trim();
    const loginId = String(body.loginId || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = String(body.role || '');
    const hq = body.hq ? String(body.hq).trim() : null;
    const region = body.region ? String(body.region).trim() : null;
    const zone = body.zone ? String(body.zone).trim() : null;
    const reportsTo = body.reportsTo ? String(body.reportsTo) : null;

    if (!name) return json({ error: 'Name is required.' }, 400);
    if (!LOGIN_ID_RE.test(loginId)) {
      return json({ error: 'Login ID must be 2-32 characters: lowercase letters, numbers, dot, underscore or hyphen.' }, 400);
    }
    if (!password || password.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);
    if (!['SBO', 'RBM', 'ZBM', 'ADMIN'].includes(role)) return json({ error: 'Invalid role.' }, 400);

    const email = loginIdToEmail(loginId);

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createErr || !created?.user) {
      const msg = createErr?.message || 'Could not create login.';
      const friendly = /already.*registered|already.*exists/i.test(msg)
        ? 'That Login ID is already taken.'
        : msg;
      return json({ error: friendly }, 400);
    }

    const { data: empRow, error: insertErr } = await admin
      .from('employees')
      .insert({
        name,
        login_id: loginId,
        role,
        hq,
        region,
        zone,
        reports_to: reportsTo,
        active: true,
        auth_user_id: created.user.id,
      })
      .select()
      .single();

    if (insertErr) {
      // Roll back the orphaned Auth user so a failed insert doesn't leave a
      // login with no employee record behind it.
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: 'Could not save employee: ' + insertErr.message }, 400);
    }

    return json({ employee: empRow });
  }

  // ---- action: reset_password ----------------------------------------------
  if (action === 'reset_password') {
    const employeeId = String(body.employeeId || '');
    const newPassword = String(body.newPassword || '');
    if (!employeeId) return json({ error: 'employeeId is required.' }, 400);
    if (!newPassword || newPassword.length < 6) return json({ error: 'Password must be at least 6 characters.' }, 400);

    const { data: emp, error: empErr } = await admin
      .from('employees')
      .select('auth_user_id')
      .eq('id', employeeId)
      .maybeSingle();
    if (empErr || !emp) return json({ error: 'Employee not found.' }, 404);

    const { error: updateErr } = await admin.auth.admin.updateUserById(emp.auth_user_id, {
      password: newPassword,
    });
    if (updateErr) return json({ error: 'Could not reset password: ' + updateErr.message }, 400);

    return json({ ok: true });
  }

  return json({ error: 'Unknown action.' }, 400);
});
