import { useEffect, useState, type FormEvent } from 'react';
import HelpTip from '../components/HelpTip';
import PasswordResetModal from '../components/PasswordResetModal';
import {
  clearPendingAuthMarker,
  PENDING_LOGIN_STORAGE_KEY,
  stripAuthCallbackParamsFromUrl,
  useAuth,
  writePendingAuthMarker,
} from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  getAuthHref,
  getAuthReturnPath,
  Link,
  navigate,
} from '../utils/navigation';
import { getErrorMessage } from '../utils/errors';

type LoginStep = 'credentials' | 'verify_link';

export default function LoginPage() {
  const {
    clearLoginCallbackReady,
    loginCallbackReady,
    profile,
    setAuthTransitioning,
    user,
  } = useAuth();
  const [step, setStep] = useState<LoginStep>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [handoffPending, setHandoffPending] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const returnTo = getAuthReturnPath();
  const accountName: string =
    profile?.name || user?.user_metadata?.name || user?.email || 'ユーザー';

  function getLoginRedirectUrl(): string {
    const url = new URL('/login', window.location.origin);
    url.searchParams.set('auth_action', 'login');
    if (returnTo && returnTo !== '/') {
      url.searchParams.set('returnTo', returnTo);
    }
    return url.toString();
  }

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(prev - 1, 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (handoffPending || !user) return;

    const matchesWaitingEmail =
      step === 'verify_link' &&
      user.email?.toLowerCase() === email.trim().toLowerCase();

    if (matchesWaitingEmail || loginCallbackReady) {
      clearLoginCallbackReady();
      clearPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);
      stripAuthCallbackParamsFromUrl();
      navigate(returnTo);
    }
  }, [
    clearLoginCallbackReady,
    email,
    handoffPending,
    loginCallbackReady,
    returnTo,
    step,
    user,
  ]);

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
    setHandoffPending(true);
    setAuthTransitioning(true);

    try {
      const result = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (result.error) {
        setError('メールアドレスまたはパスワードが違います。');
        return;
      }

      await supabase.auth.signOut({ scope: 'local' });

      writePendingAuthMarker(PENDING_LOGIN_STORAGE_KEY, {
        email: trimmedEmail,
        returnTo,
      });

      const { error: linkError } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: getLoginRedirectUrl(),
        },
      });

      setStep('verify_link');

      if (linkError) {
        clearPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);
        setError(
          getErrorMessage(
            linkError,
            '確認リンクの送信に失敗しました。再送信ボタンをお試しください。',
          ),
        );
      } else {
        setResendCooldown(60);
        setSuccess(
          'ご登録のメールアドレスに確認リンクを送信しました。メール内のリンクをクリックして手続きを完了してください。',
        );
      }
    } catch {
      setError(
        'Supabaseに接続できません。.env の VITE_SUPABASE_URL と VITE_SUPABASE_ANON_KEY を確認してください。',
      );
    } finally {
      setSubmitting(false);
      setHandoffPending(false);
      setAuthTransitioning(false);
    }
  }

  async function handleResendLink() {
    if (!supabase || resendCooldown > 0) return;
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const trimmedEmail = email.trim();
      writePendingAuthMarker(PENDING_LOGIN_STORAGE_KEY, {
        email: trimmedEmail,
        returnTo,
      });
      const { error: linkError } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: getLoginRedirectUrl(),
        },
      });
      if (linkError) throw linkError;
      setResendCooldown(60);
      setSuccess(
        'ご登録のメールアドレスに確認リンクを再送信しました。メール内のリンクをクリックして手続きを完了してください。',
      );
    } catch (resendErr) {
      setError(
        getErrorMessage(
          resendErr,
          '確認リンクの再送信に失敗しました。しばらく待ってからお試しください。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (user && step !== 'verify_link' && !handoffPending && !loginCallbackReady) {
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
          {step === 'credentials' ? 'ログイン' : 'メール確認リンクの送信完了'}
        </h1>
        <HelpTip
          title={step === 'credentials' ? 'ログイン' : '確認リンク認証'}
          description={
            step === 'credentials'
              ? '登録済みのアカウントでサインインする画面です。パスワード確認後に届く確認リンクをクリックしてログインします。'
              : '送信されたメール内の確認リンクをクリックすると、自動的にログインが完了してページへ戻ります。'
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
            メール内の確認リンクをクリックすると、自動的にログインが完了します。
          </p>

          <div className="otp-actions-stack">
            <div className="otp-secondary-row">
              <button
                type="button"
                className="otp-text-btn"
                onClick={handleResendLink}
                disabled={submitting || resendCooldown > 0}
              >
                {resendCooldown > 0
                  ? `再送信まであと ${resendCooldown} 秒`
                  : '確認リンクを再送信する'}
              </button>
              <button
                type="button"
                className="otp-text-btn"
                onClick={() => {
                  clearPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);
                  setStep('credentials');
                  setError('');
                  setSuccess('');
                }}
                disabled={submitting}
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
