import { createLoginClient } from './loginClient';
import { supabase } from './supabase';
import { clearLoginAttempt, expiredLoginMessage, saveLoginAttempt, type LoginAttempt } from './loginAttempt';

export function endLogin(attempt: LoginAttempt) {
  clearLoginAttempt(attempt);
  // Losing connectivity here is harmless. The server also enforces expiry.
  if (supabase) void Promise.resolve(supabase.rpc('end_login_handoff', { p_wait_key: attempt.waitKey }));
}

export async function beginLogin(email: string, password: string, returnTo: string) {
  const client = createLoginClient();
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.user) throw new Error('メールアドレスまたはパスワードを確認してください。');
    try {
      const { data: waitKey, error: startError } = await client.rpc('begin_login_handoff');
      if (startError) throw startError;
      const attempt: LoginAttempt = {
        waitKey, email, userId: data.user.id, returnTo, sentAt: 0,
        expiresAt: Date.now() + 15 * 60_000,
      };
      saveLoginAttempt(attempt);
      return attempt;
    } finally {
      await client.auth.signOut({ scope: 'local' });
    }
  } finally {
    await client.auth.dispose();
  }
}

export async function sendLoginEmail(attempt: LoginAttempt) {
  const client = createLoginClient(attempt.waitKey);
  try {
    const { data: confirmKey, error } = await client.rpc('prepare_login_email', {
      p_wait_key: attempt.waitKey,
    });
    if (error) throw error;
    if (!confirmKey) throw new Error(expiredLoginMessage);
    const url = new URL('/login-confirm.html', location.origin);
    url.searchParams.set('attempt', confirmKey);
    const { error: mailError } = await client.auth.signInWithOtp({
      email: attempt.email,
      options: { shouldCreateUser: false, emailRedirectTo: url.href },
    });
    if (mailError) throw mailError;
    const sent = { ...attempt, confirmKey, sentAt: Date.now() };
    saveLoginAttempt(sent);
    return sent;
  } finally {
    await client.auth.dispose();
  }
}

export async function finishLogin(attempt: LoginAttempt, code: string, active: () => boolean) {
  if (!supabase) throw new Error('Supabase の接続設定を確認してください。');
  const client = createLoginClient(attempt.waitKey);
  try {
    // A previous exchange may have succeeded before a reload or network failure.
    let { data: { session } } = await client.auth.getSession();
    if (!session) {
      const { data, error } = await client.auth.exchangeCodeForSession(code);
      if (error) throw error;
      session = data.session;
    }
    if (!session || session.user.id !== attempt.userId) throw new Error(expiredLoginMessage);
    if (!active()) return;
    const { error } = await supabase.auth.setSession(session);
    if (error) throw error;
  } finally {
    await client.auth.dispose();
  }
}
