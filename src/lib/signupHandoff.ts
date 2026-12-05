import { createLoginClient } from './loginClient';
import { clearLoginAttempt, saveLoginAttempt, type LoginAttempt } from './loginAttempt';
import { sendLoginEmail } from './loginHandoff';

async function sha256(text: string) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export async function beginSignup(email: string, password: string, name: string, returnTo: string) {
  const waitKey = crypto.randomUUID();
  const confirmKey = crypto.randomUUID();
  const digest = await sha256(waitKey + ':' + confirmKey);
  const signupProof = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  const url = new URL('/login-confirm.html', location.origin);
  url.searchParams.set('attempt', confirmKey);
  const client = createLoginClient(waitKey);
  const attempt: LoginAttempt = {
    waitKey, confirmKey, email, userId: '', returnTo, kind: 'signup',
    expiresAt: Date.now() + 15 * 60_000, sentAt: 0,
  };
  try {
    const { data, error } = await client.auth.signUp({
      email, password, options: { data: { name, signup_proof: signupProof }, emailRedirectTo: url.href },
    });
    if (error) throw error;
    if (!data.user) throw new Error('登録情報を確認できませんでした。');
    attempt.userId = data.user.id;
    if (data.session) {
      // Projects with auto-confirm enabled still require the email step in this app.
      const { data: loginKey, error: startError } = await client.rpc('begin_login_handoff');
      if (startError) throw startError;
      await client.auth.signOut({ scope: 'local' });
      attempt.waitKey = loginKey;
      saveLoginAttempt(attempt);
      await sendLoginEmail(attempt);
      return;
    }
    const { data: claimed, error: claimError } = await client.rpc('claim_signup_handoff', {
      p_user_id: attempt.userId, p_wait_key: waitKey, p_confirm_key: confirmKey,
    });
    if (claimError) throw claimError;
    if (!claimed) throw new Error('登録手続き済みの場合は、確認メールを開いた後、ログイン画面からログインしてください。');
    // Keep the public challenge for resends. Only the SDK in this tab holds the verifier.
    const verifier = JSON.parse(sessionStorage.getItem('dm-login-' + waitKey + '-code-verifier') || 'null');
    if (typeof verifier !== 'string') throw new Error('登録の確認情報を保存できませんでした。');
    const challenge = await sha256(verifier);
    attempt.signupChallenge = btoa(String.fromCharCode(...challenge))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    saveLoginAttempt({ ...attempt, sentAt: Date.now() });
  } catch (error) {
    clearLoginAttempt(attempt);
    throw error;
  } finally {
    await client.auth.dispose();
  }
}

// The bundled SDK omits the PKCE challenge from auth.resend(). Supply it to
// the same Auth endpoint so a resend also returns a code only this tab can exchange.
export async function resendSignupEmail(attempt: LoginAttempt) {
  const url = new URL('/auth/v1/resend', import.meta.env.VITE_SUPABASE_URL);
  const redirect = new URL('/login-confirm.html', location.origin);
  redirect.searchParams.set('attempt', attempt.confirmKey!);
  url.searchParams.set('redirect_to', redirect.href);
  const response = await fetch(url, {
    method: 'POST',
    headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'signup', email: attempt.email,
      code_challenge: attempt.signupChallenge, code_challenge_method: 's256',
    }),
  });
  if (!response.ok) throw new Error('確認メールを再送信できませんでした。時間をおいてお試しください。');
  const sent = { ...attempt, sentAt: Date.now() };
  saveLoginAttempt(sent);
  return sent;
}
