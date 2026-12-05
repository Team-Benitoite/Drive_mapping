import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AuthError, AuthResponse } from '@supabase/supabase-js';
import HelpTip from '../components/HelpTip';
import {
  clearPendingAuthMarker,
  PENDING_SIGNUP_STORAGE_KEY,
  readPendingAuthMarker,
  stripAuthCallbackParamsFromUrl,
  useAuth,
  writePendingAuthMarker,
} from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';
import {
  getAuthHref,
  getAuthReturnPath,
  Link,
  navigate,
} from '../utils/navigation';

type SignupStep = 'form' | 'verify_link';
type LinkResendMode = 'signup' | 'email';

export default function SignupPage() {
  const {
    clearSignupCallbackReady,
    profile,
    setAuthTransitioning,
    signupCallbackReady,
    user,
  } = useAuth();
  const [step, setStep] = useState<SignupStep>('form');
  const [linkResendMode, setLinkResendMode] = useState<LinkResendMode>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [transitioning, setTransitioning] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const returnTo = getAuthReturnPath();

  const passwordMismatch =
    passwordConfirm.length > 0 && password !== passwordConfirm;

  const getSignupRedirectUrl = useCallback((): string => {
    const url = new URL('/signup', window.location.origin);
    url.searchParams.set('auth_action', 'signup');
    if (returnTo && returnTo !== '/') {
      url.searchParams.set('returnTo', returnTo);
    }
    return url.toString();
  }, [returnTo]);

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(prev - 1, 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const finalizeProfileAndNavigate = useCallback(
    async (
      userId: string,
      userEmail?: string | null,
      metaName?: unknown,
    ) => {
      if (supabase) {
        const pendingMarker = readPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);
        const markerName =
          typeof pendingMarker?.name === 'string'
            ? pendingMarker.name.trim()
            : '';
        const metaDisplayName =
          typeof metaName === 'string' ? metaName.trim() : '';
        const trimmedName =
          name.trim() ||
          markerName ||
          metaDisplayName ||
          (userEmail || email).trim().split('@')[0] ||
          'ユーザー';

        await supabase.from('profiles').upsert({
          id: userId,
          name: trimmedName,
        });
      }

      clearSignupCallbackReady();
      clearPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);
      stripAuthCallbackParamsFromUrl();
      navigate(returnTo);
    },
    [clearSignupCallbackReady, email, name, returnTo],
  );

  useEffect(() => {
    if (transitioning || !user) return;

    const matchesWaitingEmail =
      step === 'verify_link' &&
      user.email?.toLowerCase() === email.trim().toLowerCase();

    if (matchesWaitingEmail || signupCallbackReady) {
      void finalizeProfileAndNavigate(
        user.id,
        user.email,
        user.user_metadata?.name,
      );
    }
  }, [
    email,
    finalizeProfileAndNavigate,
    signupCallbackReady,
    step,
    transitioning,
    user,
  ]);

  async function handleLogout() {
    if (!supabase) return;
    setError('');
    setSubmitting(true);
    try {
      const { error: signOutError } = await supabase.auth.signOut({
        scope: 'local',
      });
      if (signOutError) throw signOutError;
    } catch (signOutErr) {
      setError(getErrorMessage(signOutErr, 'ログアウトに失敗しました。'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setError('ユーザー名を入力してください。');
      return;
    }

    if (password.length < 6) {
      setError('パスワードは6文字以上にしてください。');
      return;
    }

    if (password !== passwordConfirm) {
      setError('パスワードが一致しません。');
      return;
    }

    if (!supabase) {
      setError(
        '.env の Supabase URL と anon key を実際の値に変更してください。',
      );
      return;
    }

    const redirectUrl = getSignupRedirectUrl();

    setSubmitting(true);
    setTransitioning(true);
    setAuthTransitioning(true);

    let data: AuthResponse['data'];
    let signUpError: AuthError | null = null;

    try {
      const result = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: { name: trimmedName },
          emailRedirectTo: redirectUrl,
        },
      });
      data = result.data;
      signUpError = result.error;
    } catch {
      setSubmitting(false);
      setTransitioning(false);
      setAuthTransitioning(false);
      setError(
        'Supabaseに接続できません。.env の VITE_SUPABASE_URL と VITE_SUPABASE_ANON_KEY を確認してください。',
      );
      return;
    }

    if (signUpError) {
      setSubmitting(false);
      setTransitioning(false);
      setAuthTransitioning(false);
      if (signUpError.message === 'email rate limit exceeded') {
        setError(
          'メール送信回数の上限に達しました。しばらく時間を空けてから再度お試しください。',
        );
      } else {
        setError(signUpError.message);
      }
      return;
    }

    writePendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY, {
      name: trimmedName,
      email: trimmedEmail,
      returnTo,
    });

    if (data.session) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
        const { error: linkError } = await supabase.auth.signInWithOtp({
          email: trimmedEmail,
          options: {
            shouldCreateUser: false,
            emailRedirectTo: redirectUrl,
          },
        });
        if (linkError) throw linkError;

        setLinkResendMode('email');
        setStep('verify_link');
        setResendCooldown(60);
        setSuccess(
          'ご登録のメールアドレスに確認リンクを送信しました。メール内のリンクをクリックして手続きを完了してください。',
        );
      } catch (linkSendError) {
        setLinkResendMode('email');
        setStep('verify_link');
        setError(
          getErrorMessage(
            linkSendError,
            '確認リンクの送信に失敗しました。再送信ボタンをお試しください。',
          ),
        );
      } finally {
        setSubmitting(false);
        setTransitioning(false);
        setAuthTransitioning(false);
      }
      return;
    }

    setSubmitting(false);
    setTransitioning(false);
    setAuthTransitioning(false);
    setLinkResendMode('signup');
    setStep('verify_link');
    setResendCooldown(60);
    setSuccess(
      'ご登録のメールアドレスに確認リンクを送信しました。メール内のリンクをクリックして手続きを完了してください。',
    );
  }

  async function handleResendLink() {
    if (!supabase || resendCooldown > 0) return;
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const trimmedEmail = email.trim();
      const redirectUrl = getSignupRedirectUrl();
      writePendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY, {
        name: name.trim(),
        email: trimmedEmail,
        returnTo,
      });

      const { error: resendError } =
        linkResendMode === 'signup'
          ? await supabase.auth.resend({
              type: 'signup',
              email: trimmedEmail,
              options: {
                emailRedirectTo: redirectUrl,
              },
            })
          : await supabase.auth.signInWithOtp({
              email: trimmedEmail,
              options: {
                shouldCreateUser: false,
                emailRedirectTo: redirectUrl,
              },
            });

      if (resendError) throw resendError;
      setResendCooldown(60);
      setSuccess(
        'ご登録のメールアドレスに確認リンクを再送信しました。メール内のリンクをクリックして手続きを完了してください。',
      );
    } catch (resendErr) {
      setError(
        getErrorMessage(
          resendErr,
          '確認メールの再送信に失敗しました。しばらく待ってからお試しください。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (user && step !== 'verify_link' && !transitioning && !signupCallbackReady) {
    const accountName =
      profile?.name || user.user_metadata?.name || user.email || 'ユーザー';
    return (
      <section className="form-panel">
        <h1>新規登録</h1>
        {error && <p className="error">{error}</p>}
        <p>
          現在アカウント「{accountName}」でログイン中です。別アカウントで新規登録する場合はログアウトしてください。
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
        <h1>{step === 'form' ? '新規登録' : 'メール確認リンクの送信完了'}</h1>
        <HelpTip
          title={step === 'form' ? '新規登録' : 'メール認証（本登録）'}
          description={
            step === 'form'
              ? 'ドライブマッピングの新しいアカウントを作成する画面です。登録メール内の確認リンクをクリックすると本登録が完了します。'
              : '送信されたメール内の確認リンクをクリックすると、自動的に本登録が完了してページへ移動します。'
          }
          usage={
            step === 'form'
              ? 'ユーザー名・メールアドレス・パスワード（確認用を含め2回）を入力して「登録する」を押してください。'
              : 'メールに届いた確認リンクをクリックしてください。届かない場合は再送信ボタンをお試しください。'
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

      {step === 'form' ? (
        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="signup-name">ユーザー名</label>
              <HelpTip
                title="ユーザー名"
                description="投稿カードやマイページ・アカウント検索で他のユーザーに表示されるニックネームです。"
              />
            </div>
            <input
              id="signup-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
            />
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="signup-email">メールアドレス</label>
              <HelpTip
                title="メールアドレス"
                description="ログイン認証および本人確認リンクの送信先として使用します。"
              />
            </div>
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="signup-password">パスワード</label>
              <HelpTip
                title="パスワード"
                description="ログイン時に使う6文字以上のパスワードを設定してください。"
              />
            </div>
            <input
              id="signup-password"
              type="password"
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="6文字以上で入力"
              required
            />
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="signup-password-confirm">パスワード（確認用）</label>
              <HelpTip
                title="パスワード（確認用）"
                description="入力ミスを防ぐため、上で入力したパスワードをもう一度同じように入力してください。"
              />
            </div>
            <input
              id="signup-password-confirm"
              type="password"
              minLength={6}
              autoComplete="new-password"
              value={passwordConfirm}
              onChange={(event) => setPasswordConfirm(event.target.value)}
              placeholder="確認のためもう一度入力"
              aria-invalid={passwordMismatch}
              required
            />
            {passwordMismatch && (
              <p className="field-inline-error" role="alert">
                パスワードが一致しません
              </p>
            )}
          </div>

          <button type="submit" disabled={submitting || passwordMismatch}>
            {submitting ? '確認リンク送信中...' : '登録する'}
          </button>
        </form>
      ) : (
        <div className="otp-verify-form">
          <div className="otp-target-banner">
            送信先メールアドレス：<strong>{email.trim()}</strong>
          </div>

          <p className="meta">
            メール内の確認リンクをクリックすると、自動的に本登録が完了してページが切り替わります。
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
                  : '確認メールを再送信する'}
              </button>
              <button
                type="button"
                className="otp-text-btn"
                onClick={() => {
                  clearPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);
                  setStep('form');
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
        すでにアカウントをお持ちですか？{' '}
        <Link href={getAuthHref('/login', returnTo)}>ログイン</Link>
      </p>
    </section>
  );
}
