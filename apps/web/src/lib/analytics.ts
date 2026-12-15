import { supabase } from './supabase';

const SESSION_KEY = 'chaturaji.sid';
const VISIT_LOGGED_KEY = 'chaturaji.visitLogged';

function isLocalhost(): boolean {
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

function getSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const next =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(SESSION_KEY, next);
    return next;
  } catch {
    return 'ephemeral';
  }
}

function getReferrerHost(): string | null {
  try {
    if (!document.referrer) return null;
    const url = new URL(document.referrer);
    if (url.hostname === window.location.hostname) return null;
    return url.hostname;
  } catch {
    return null;
  }
}

export function logSiteEvent(eventType: 'visit' | 'sandbox_game', meta?: string): void {
  if (!supabase || isLocalhost()) return;
  try {
    const path = `${window.location.pathname}${window.location.search}`;
    void supabase
      .rpc('log_site_event', {
        p_event_type: eventType,
        p_session_id: getSessionId(),
        p_path: path.slice(0, 200),
        p_referrer: getReferrerHost(),
        p_meta: meta ?? null,
      })
      .then(() => undefined, () => undefined);
  } catch {
    // Never affect user experience if analytics fails
  }
}

export function logVisitOnce(): void {
  if (!supabase || isLocalhost()) return;
  try {
    if (window.sessionStorage.getItem(VISIT_LOGGED_KEY) === '1') return;
    window.sessionStorage.setItem(VISIT_LOGGED_KEY, '1');
  } catch {
    // Proceed without deduplication if sessionStorage is unavailable
  }
  logSiteEvent('visit');
}
