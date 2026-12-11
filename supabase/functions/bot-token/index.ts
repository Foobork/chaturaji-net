import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts';
import { authenticateRequest, createServiceClient, sha256Hex } from '../_shared/auth.ts';

function generateRawToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `chat_${hex}`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const admin = createServiceClient();
    const auth = await authenticateRequest(req, admin);
    if (!auth || auth.authMethod !== 'jwt') {
      return errorResponse('Sign in with a user session to manage bot tokens', 401);
    }

    if (req.method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const name = String(body.name ?? 'default-bot').trim().slice(0, 64);
      const markAsBot = body.mark_as_bot !== false;
      const engineName = typeof body.engine_name === 'string' ? body.engine_name.trim().slice(0, 64) : null;

      if (!name) return errorResponse('Token name is required');

      const rawToken = generateRawToken();
      const tokenHash = await sha256Hex(rawToken);
      const tokenPrefix = rawToken.slice(0, 12);

      const { data: inserted, error } = await admin
        .from('bot_tokens')
        .insert({
          user_id: auth.userId,
          name,
          token_hash: tokenHash,
          token_prefix: tokenPrefix,
        })
        .select('id, name, token_prefix, created_at')
        .single();

      if (error) return errorResponse(error.message, 500);

      if (markAsBot) {
        await admin
          .from('profiles')
          .update({
            is_bot: true,
            ...(engineName ? { engine_name: engineName } : {}),
          })
          .eq('id', auth.userId);
      }

      return jsonResponse({
        token: rawToken,
        record: inserted,
        warning: 'Store this token securely — it will not be shown again.',
      }, 201);
    }

    if (req.method === 'DELETE') {
      const body = await req.json().catch(() => ({}));
      const tokenId = String(body.token_id ?? '').trim();
      if (!tokenId) return errorResponse('token_id is required');

      const { error } = await admin
        .from('bot_tokens')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', tokenId)
        .eq('user_id', auth.userId);

      if (error) return errorResponse(error.message, 500);
      return jsonResponse({ revoked: true, token_id: tokenId });
    }

    return errorResponse('Method not allowed', 405);
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Internal error', 500);
  }
});
