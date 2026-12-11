import { corsHeaders, errorResponse, jsonResponse } from '../_shared/cors.ts';
import { createServiceClient } from '../_shared/auth.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const admin = createServiceClient();
    const { count, error } = await admin
      .from('games')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active');

    if (error) {
      return errorResponse(`Database check failed: ${error.message}`, 500);
    }

    return jsonResponse({
      ok: true,
      service: 'chaturaji.net',
      active_games: count ?? 0,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return errorResponse(err instanceof Error ? err.message : 'Internal error', 500);
  }
});
