import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/auth.ts';

const USERNAME_RE = /^[a-zA-Z0-9_-]{3,24}$/;

function syntheticEmail(username: string): string {
  return `${username.toLowerCase()}@users.chaturaji.local`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return errorResponse('Use POST with { username, password }', 405);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const username = String(body.username ?? '').trim();
    const password = String(body.password ?? '');
    const isBot = Boolean(body.is_bot);
    const engineName =
      typeof body.engine_name === 'string' ? body.engine_name.trim().slice(0, 64) : null;

    if (!USERNAME_RE.test(username)) {
      return errorResponse(
        'Username must be 3–24 characters using letters, numbers, underscores, or hyphens.'
      );
    }
    if (password.length < 8) {
      return errorResponse('Password must be at least 8 characters.');
    }

    const admin = createServiceClient();

    // Case-insensitive uniqueness check against profiles
    const { data: existing } = await admin
      .from('profiles')
      .select('id')
      .ilike('username', username)
      .maybeSingle();

    if (existing) {
      return errorResponse('That username is already taken.', 409);
    }

    const email = syntheticEmail(username);
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        username,
        full_name: username,
        is_bot: isBot,
      },
    });

    if (createErr || !created.user) {
      const msg = createErr?.message ?? 'Could not create account';
      if (msg.toLowerCase().includes('already')) {
        return errorResponse('That username is already taken.', 409);
      }
      return errorResponse(msg, 400);
    }

    // Ensure profile has exact casing + optional engine_name
    await admin
      .from('profiles')
      .update({
        username,
        display_name: username,
        is_bot: isBot,
        ...(engineName ? { engine_name: engineName } : {}),
      })
      .eq('id', created.user.id);

    return jsonResponse(
      {
        created: true,
        user_id: created.user.id,
        username,
      },
      201
    );
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Internal error', 500);
  }
});
