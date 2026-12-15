import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export interface AuthContext {
  userId: string;
  username: string;
  isBot: boolean;
  authMethod: 'jwt' | 'bot_token';
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Authenticates either:
 *  - A Bot API token (`Authorization: Bearer chat_<hex>`)
 *  - A Supabase user JWT (`Authorization: Bearer <jwt>`)
 */
export async function authenticateRequest(
  req: Request,
  admin: SupabaseClient
): Promise<AuthContext | null> {
  const authHeader = req.headers.get('Authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const token = match[1].trim();
  if (!token) return null;

  // 1. Bot API token flow
  if (token.startsWith('chat_')) {
    const tokenHash = await sha256Hex(token);
    const { data: tokenRow, error } = await admin
      .from('bot_tokens')
      .select('id, user_id, revoked_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (error || !tokenRow || tokenRow.revoked_at) {
      return null;
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('id, username, is_bot')
      .eq('id', tokenRow.user_id)
      .maybeSingle();

    if (!profile) return null;

    // Best-effort last_used_at & profile last_seen_at update for bot presence
    const nowIso = new Date().toISOString();
    await Promise.all([
      admin.from('bot_tokens').update({ last_used_at: nowIso }).eq('id', tokenRow.id),
      admin.from('profiles').update({ last_seen_at: nowIso }).eq('id', profile.id),
    ]);

    return {
      userId: profile.id,
      username: profile.username,
      isBot: Boolean(profile.is_bot),
      authMethod: 'bot_token',
    };
  }

  // 2. Supabase Auth JWT flow
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData.user) return null;

  const { data: profile } = await admin
    .from('profiles')
    .select('id, username, is_bot')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (!profile) return null;

  return {
    userId: profile.id,
    username: profile.username,
    isBot: Boolean(profile.is_bot),
    authMethod: 'jwt',
  };
}
