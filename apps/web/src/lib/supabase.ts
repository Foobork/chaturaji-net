import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('YOUR_PROJECT_REF')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

export async function callEdgeFunction<T>(
  fnName: string,
  payload: Record<string, unknown>,
  method: 'POST' | 'DELETE' | 'GET' = 'POST'
): Promise<T> {
  if (!supabase || !supabaseUrl) {
    throw new Error('Supabase is not configured. Copy apps/web/.env.example to .env.local.');
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;

  const res = await fetch(`${supabaseUrl}/functions/v1/${fnName}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      apikey: supabaseAnonKey!,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(method !== 'GET' ? { body: JSON.stringify(payload) } : {}),
  });

  const json = await res.json();
  if (!res.ok) {
    throw new Error(json.error ?? `Request to ${fnName} failed (${res.status})`);
  }
  return json as T;
}

/**
 * Fires a keepalive POST to an Edge Function so it completes reliably during
 * `pagehide` / `beforeunload` when a user closes or refreshes the browser tab.
 */
export function fireEdgeFunctionKeepalive(
  fnName: string,
  payload: Record<string, unknown>,
  accessToken: string | null
): void {
  if (!supabaseUrl || !supabaseAnonKey || !accessToken) return;
  try {
    void fetch(`${supabaseUrl}/functions/v1/${fnName}`, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Best-effort during page unload
  }
}
