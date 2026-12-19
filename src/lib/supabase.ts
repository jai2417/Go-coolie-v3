import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { tabSupabaseStorage } from './tabStorage';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-ref') &&
    !supabaseAnonKey.includes('your-supabase-anon-key')
);

/**
 * Environment-aware base URL for Supabase OAuth and password-recovery redirects.
 * Uses VITE_APP_URL / VITE_SITE_URL when explicitly set, otherwise falls back to
 * the active browser origin (e.g. http://localhost:5173 in local dev).
 */
export function getAuthRedirectBaseUrl(): string {
  const configured = (
    (import.meta.env.VITE_APP_URL as string | undefined) ||
    (import.meta.env.VITE_SITE_URL as string | undefined) ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (configured) {
    return configured;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'http://localhost:5173';
}

// Capture before GoTrueClient clears window.location.hash / ?code= during initialization
export const isInitialOAuthCallback =
  typeof window !== 'undefined' &&
  window.location.pathname !== '/reset-password' &&
  !window.location.hash.includes('type=recovery') &&
  (window.location.hash.includes('access_token=') ||
    window.location.search.includes('code='));

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        storage: tabSupabaseStorage,
        storageKey: 'gocoolie-supabase-auth',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null;
