import { useEffect, useState, type FormEvent } from 'react';
import HelpTip from '../components/HelpTip';
import PasswordResetModal from '../components/PasswordResetModal';
import { useAuth } from '../contexts/AuthContext';
import { beginLogin, endLogin, finishLogin, sendLoginEmail } from '../lib/loginHandoff';
import {
  clearLoginAttempt, expiredLoginMessage, readLoginAttempt, saveLoginAttempt, type LoginAttempt,
} from '../lib/loginAttempt';
import { resendSignupEmail } from '../lib/signupHandoff';
import { supabase } from '../lib/supabase';
import {
  getAuthHref,
  getAuthReturnPath,
  Link,
  navigate,
} from '../utils/navigation';
import { getErrorMessage } from '../utils/errors';

export default function LoginPage() {
  const { profile, user } = useAuth();
  const [attempt, setAttempt] = useState(readLoginAttempt);
  const step = attempt ? 'verify_link' : 'credentials';
  const [email, setEmail] = useState(attempt?.email || '');
  const [password, setPassword] = useState('');
  const [resendCooldown, setResendCooldown] = useState(() =>
    Math.max(0, Math.ceil(((attempt?.sentAt || 0) + 60000 - Date.now()) / 1000)));
  const [finishing, setFinishing] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const returnTo = getAuthReturnPath();
  const accountName: string =
    profile?.name || user?.user_metadata?.name || user?.email || 'ユーザー';

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(prev - 1, 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (!attempt || submitting || !supabase) return;
    const waiting = attempt;
    const client = supabase;
    let stopped = false;
    let timer: number;
    let reconnecting = false;

    function expire() {
      clearLoginAttempt(waiting);
      setAttempt(null);
      setSuccess('');
      setError(expiredLoginMessage);
    }

    async function poll() {
      if (stopped) return;
      if (Date.now() >= waiting.expiresAt) return expire();
      const { data: code, error: pollError } = await client.rpc('read_login_handoff', {
        p_wait_key: waiting.waitKey,
      });
      if (stopped) return;
      if (pollError?.code === 'P0002') return expire();
      if (pollError && !reconnecting) {
        reconnecting = true;
        setError('確認結果を取得できません。接続を確認してください。自動で再試行します。');
      } else if (!pollError && reconnecting) {
        reconnecting = false;
        setError('');
      }
      if (code) {
        setFinishing(true);
        try {
          await finishLogin(waiting, code, () => !stopped);
          if (!stopped) {
            endLogin(waiting);
            navigate(waiting.returnTo);
          }
        } catch {
          if (!stopped) {
            // The account email was confirmed before Supabase issued this code.
            // A subsequent resend now uses a fresh sign-in link and PKCE verifier.
            if (waiting.signupChallenge) {
              const confirmed = { ...waiting, signupChallenge: undefined };
              saveLoginAttempt(confirmed);
              setAttempt(confirmed);
            }
            setError('ログインを完了できませんでした。確認リンクを再送信してください。');
          }
        } finally {
          if (!stopped) setFinishing(false);
        }
        return;
      }
      timer = window.setTimeout(poll, pollError ? 5000 : 2000);
    }

    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [attempt, submitting]);

  async function handleLogout() {
    setError('');

    if (!supabase) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    setSubmitting(true);

    try {
      const { error: signOutError } = await supabase.auth.signOut({
        scope: 'local',
      });
      if (signOutError) throw signOutError;
    } catch (signOutError) {
      setError(getErrorMessage(signOutError, 'ログアウトに失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('メールアドレスとパスワードを入力してください。');
      return;
    }

    if (!supabase) {
      setError(
        '.env の Supabase URL と anon key を実際の値に変更してください。',
      );
      return;
    }

    setSubmitting(true);
    try {
      const waiting = await beginLogin(trimmedEmail, password, returnTo);
      setPassword('');
      setAttempt(waiting);
      await deliverEmail(waiting);
    } catch (err) {
      setError(getErrorMessage(err, 'ログインを開始できませんでした。接続を確認してください。'));
    } finally {
      setSubmitting(false);
    }
  }

  async function deliverEmail(waiting: LoginAttempt) {
    const sent = waiting.signupChallenge ? await resendSignupEmail(waiting) : await sendLoginEmail(waiting);
    setAttempt(sent);
    setResendCooldown(60);
    setSuccess('ご登録のメールアドレスに確認リンクを送信しました。');
  }

  async function handleResendLink() {
    if (!attempt || resendCooldown > 0) return;
    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      await deliverEmail(attempt);
    } catch (err) {
      setError(getErrorMessage(err, '確認リンクの再送信に失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  }

  if (user && !attempt) {
    return (
      <section className="form-panel">
        <h1>ログイン</h1>
        {error && <p className="error">{error}</p>}
        <p>
          現在アカウント「{accountName}」でログイン中です。ログアウトしますか？
        </p>
        <p className="meta">
          ※ この操作では現在ご利用中の端末のみログアウトし、他端末のログイン状態は維持されます。
        </p>
        <div className="actions">
          <button type="button" onClick={handleLogout} disabled={submitting}>
            {submitting ? 'ログアウト中...' : 'ログアウト'}
          </button>
          <button type="button" onClick={() => navigate('/')}>
            サイトへ戻る
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="form-panel">
      <div className="heading-with-help page-title-with-help">
        <h1>
          {step === 'credentials' ? 'ログイン' : attempt?.kind === 'signup' ? '新規登録のメール認証待ち' : 'メール認証待ち'}
        </h1>
        <HelpTip
          title={step === 'credentials' ? 'ログイン' : '確認リンク認証'}
          description={
            step === 'credentials'
              ? '登録済みのアカウントでサインインする画面です。パスワード確認後に届く確認リンクをクリックしてログインします。'
              : '別の端末で確認リンクを開いても、このタブでログインが完了します。'
          }
          usage={
            step === 'credentials'
              ? 'メールアドレス・パスワードを入力して「ログイン」ボタンを押してください。'
              : '届いたメール内の確認リンクをクリックしてください。メールが見つからない場合は迷惑メールフォルダもご確認ください。'
          }
        />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="success" role="status">
          {success}
        </p>
      )}

      {step === 'credentials' ? (
        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="login-email">メールアドレス</label>
              <HelpTip
                title="メールアドレス"
                description="アカウント登録時に指定したメールアドレスを入力してください。"
              />
            </div>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="login-password">パスワード</label>
              <HelpTip
                title="パスワード"
                description="登録時に設定した6文字以上のパスワードを入力してください。"
              />
            </div>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <div className="auth-forgot-row">
              <button
                type="button"
                className="auth-forgot-link-btn"
                onClick={() => setResetModalOpen(true)}
              >
                パスワードを忘れた場合
              </button>
            </div>
          </div>

          <button type="submit" disabled={submitting}>
            {submitting ? '認証確認中...' : 'ログイン'}
          </button>
        </form>
      ) : (
        <div className="otp-verify-form">
          <div className="otp-target-banner">
            確認リンク送信先：<strong>{email.trim()}</strong>
          </div>

          <p className="meta">
            このタブを開いたまま、メール内の確認リンクを開いてください。スマホでメールを確認した場合も、このタブで{attempt?.kind === 'signup' ? '新規登録' : 'ログイン'}が完了します。
          </p>

          <div className="otp-actions-stack">
            <div className="otp-secondary-row">
              <button
                type="button"
                className="otp-text-btn"
                onClick={handleResendLink}
                disabled={submitting || finishing || resendCooldown > 0}
              >
                {resendCooldown > 0
                  ? `再送信まであと ${resendCooldown} 秒`
                  : '確認リンクを再送信する'}
              </button>
              <button
                type="button"
                className="otp-text-btn"
                onClick={() => {
                  if (attempt) endLogin(attempt);
                  setAttempt(null);
                  setError('');
                  setSuccess('');
                }}
                disabled={submitting || finishing}
              >
                入力画面に戻る
              </button>
            </div>
          </div>
        </div>
      )}

      <p>
        アカウントをお持ちでない方は{' '}
        <Link href={getAuthHref('/signup', returnTo)}>新規登録</Link>
      </p>

      <PasswordResetModal
        open={resetModalOpen}
        initialEmail={email}
        onClose={() => setResetModalOpen(false)}
      />
    </section>
  );
}
