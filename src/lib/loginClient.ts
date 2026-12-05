import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database';

// The password check and the confirmation page must never share the app session.
export function createLoginClient(attemptKey?: string) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('Supabase の接続設定を確認してください。');
  return createClient<Database>(url, key, {
    auth: {
      storageKey: 'dm-login-' + (attemptKey ?? crypto.randomUUID()),
      flowType: 'pkce',
      persistSession: Boolean(attemptKey),
      storage: attemptKey ? sessionStorage : undefined,
      detectSessionInUrl: false,
      autoRefreshToken: false,
    },
  });
}
