import { useEffect, useState, type FormEvent } from 'react';
import type { AuthError, AuthResponse } from '@supabase/supabase-js';
import HelpTip from '../components/HelpTip';
import HumanVerification from '../components/HumanVerification';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';
import {
  getAuthHref,
  getAuthReturnPath,
  Link,
  navigate,
} from '../utils/navigation';

type SignupStep = 'form' | 'verify';
type OtpVerifyMode = 'signup' | 'email';

export default function SignupPage() {
  const { setAuthTransitioning, user } = useAuth();
  const [step, setStep] = useState<SignupStep>('form');
  const [otpVerifyMode, setOtpVerifyMode] = useState<OtpVerifyMode>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [humanVerified, setHumanVerified] = useState(false);
  const [humanResetKey, setHumanResetKey] = useState(0);
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [transitioning, setTransitioning] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const returnTo = getAuthReturnPath();

  const passwordMismatch =
    passwordConfirm.length > 0 && password !== passwordConfirm;

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(prev - 1, 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (
      step === 'verify' &&
      !transitioning &&
      user &&
      user.email?.toLowerCase() === email.trim().toLowerCase()
    ) {
      navigate(returnTo);
    }
  }, [step, transitioning, user, email, returnTo]);

  async function finalizeProfileAndNavigate(userId: string) {
    if (!supabase) return;
    const trimmedName = name.trim() || email.trim().split('@')[0] || 'ユーザー';
    const { error: profileError } = await supabase.from('profiles').upsert({
      id: userId,
      name: trimmedName,
    });
    if (profileError) {
      setSuccess(
        'ユーザー登録とメール認証が完了しました。プロフィールを準備しています...',
      );
    }
    navigate(returnTo);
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

    if (!humanVerified) {
      setError('人間確認（スパム防止）を完了してください。');
      return;
    }

    if (!supabase) {
      setError(
        '.env の Supabase URL と anon key を実際の値に変更してください。',
      );
      return;
    }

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
          emailRedirectTo: `${window.location.origin}/login`,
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
      setHumanVerified(false);
      setHumanResetKey((prev) => prev + 1);
      if (signUpError.message === 'email rate limit exceeded') {
        setError(
          'メール送信回数の上限に達しました。しばらく時間を空けてから再度お試しください。',
        );
      } else {
        setError(signUpError.message);
      }
      return;
    }

    if (data.session) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
        const { error: otpSendError } = await supabase.auth.signInWithOtp({
          email: trimmedEmail,
          options: {
            shouldCreateUser: false,
            emailRedirectTo: `${window.location.origin}/login`,
          },
        });
        if (otpSendError) throw otpSendError;

        setOtpVerifyMode('email');
        setStep('verify');
        setOtpCode('');
        setResendCooldown(60);
        setSuccess(
          `「${trimmedEmail}」宛てにワンタイム認証コードを送信しました。メールに届いた6桁の認証コードを入力（または認証リンクを開いて）本登録を完了してください。`,
        );
      } catch (otpError) {
        setOtpVerifyMode('email');
        setStep('verify');
        setError(
          getErrorMessage(
            otpError,
            'ワンタイム認証コードの送信に失敗しました。再送信ボタンをお試しください。',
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
    setOtpVerifyMode('signup');
    setStep('verify');
    setOtpCode('');
    setResendCooldown(60);
    setSuccess(
      `「${trimmedEmail}」宛てに確認メールを送信しました。メールに記載された6桁の認証コードを入力するか、確認メール内のリンクを開いて本登録を完了してください。`,
    );
  }

  async function handleVerifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    const token = otpCode.trim();
    if (!/^\d{6}$/.test(token)) {
      setError('メールに届いた6桁の認証コード（半角数字）を入力してください。');
      return;
    }

    if (!supabase) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    setSubmitting(true);

    try {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token,
        type: otpVerifyMode,
      });
      if (verifyError) throw verifyError;

      const verifiedUserId = data.user?.id || data.session?.user?.id;
      if (!verifiedUserId) {
        throw new Error('認証セッションを確認できませんでした。');
      }

      await finalizeProfileAndNavigate(verifiedUserId);
    } catch (verifyErr) {
      setError(
        getErrorMessage(
          verifyErr,
          '認証コードが正しくないか、有効期限が切れています。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCheckLinkConfirmed() {
    if (!supabase) return;
    setError('');
    setSubmitting(true);

    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) {
        throw new Error(
          'まだメール認証が完了していません。メール内の確認リンクを開くか、6桁の認証コードを入力してください。',
        );
      }
      if (data.user) {
        await finalizeProfileAndNavigate(data.user.id);
      }
    } catch (checkErr) {
      setError(
        getErrorMessage(
          checkErr,
          'メール認証の確認に失敗しました。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    if (!supabase || resendCooldown > 0) return;
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const trimmedEmail = email.trim();
      const { error: resendError } =
        otpVerifyMode === 'signup'
          ? await supabase.auth.resend({
              type: 'signup',
              email: trimmedEmail,
            })
          : await supabase.auth.signInWithOtp({
              email: trimmedEmail,
              options: { shouldCreateUser: false },
            });

      if (resendError) throw resendError;
      setResendCooldown(60);
      setSuccess(`「${trimmedEmail}」宛てに認証メールを再送信しました。`);
    } catch (resendErr) {
      setError(
        getErrorMessage(
          resendErr,
          '認証メールの再送信に失敗しました。しばらく待ってからお試しください。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="form-panel">
      <div className="heading-with-help page-title-with-help">
        <h1>{step === 'form' ? '新規登録' : 'メール認証（本登録）'}</h1>
        <HelpTip
          title={step === 'form' ? '新規登録' : 'メール認証（本登録）'}
          description={
            step === 'form'
              ? 'ドライブマッピングの新しいアカウントを作成する画面です。スパム防止のため、人間確認とメール認証完了後に登録が完了します。'
              : '入力したメールアドレスが実在する本人であることを確認するステップです。'
          }
          usage={
            step === 'form'
              ? 'ユーザー名・メールアドレス・パスワード（確認用を含め2回）を入力し、人間確認を完了してから送信してください。'
              : '届いたメールの6桁の認証コードを入力して「本登録を完了する」を押すか、メール内の確認リンクを開いた後に下のボタンを押してください。'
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
                description="ログイン認証および二段階認証・確認コードの送信先として使用します。"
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

          <div className="form-field">
            <HumanVerification
              verified={humanVerified}
              onVerifiedChange={setHumanVerified}
              resetKey={humanResetKey}
            />
          </div>

          <button
            type="submit"
            disabled={submitting || passwordMismatch || !humanVerified}
          >
            {submitting ? '認証メール送信中...' : '確認コードを送信して登録へ進む'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="otp-verify-form">
          <div className="otp-target-banner">
            送信先メールアドレス：<strong>{email.trim()}</strong>
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="signup-otp-code">認証コード（6桁）</label>
              <HelpTip
                title="6桁のワンタイム認証コード"
                description="登録したメールアドレスに届いた6桁の数字コードを入力して本人確認を完了します。"
              />
            </div>
            <input
              id="signup-otp-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={otpCode}
              onChange={(event) =>
                setOtpCode(event.target.value.replace(/[^\d]/g, '').slice(0, 6))
              }
              placeholder="123456"
              className="otp-code-input"
            />
          </div>

          <div className="otp-actions-stack">
            <button type="submit" disabled={submitting || otpCode.length !== 6}>
              {submitting ? '認証中...' : '認証コードを検証して登録完了'}
            </button>

            <button
              type="button"
              className="button secondary"
              onClick={handleCheckLinkConfirmed}
              disabled={submitting}
            >
              確認メール内のリンクを開いた後に続行
            </button>

            <div className="otp-secondary-row">
              <button
                type="button"
                className="otp-text-btn"
                onClick={handleResendOtp}
                disabled={submitting || resendCooldown > 0}
              >
                {resendCooldown > 0
                  ? `再送信まであと ${resendCooldown} 秒`
                  : '認証メールを再送信する'}
              </button>
              <button
                type="button"
                className="otp-text-btn"
                onClick={() => {
                  setStep('form');
                  setError('');
                  setSuccess('');
                  setHumanVerified(false);
                  setHumanResetKey((prev) => prev + 1);
                }}
                disabled={submitting}
              >
                入力画面に戻る
              </button>
            </div>
          </div>
        </form>
      )}

      <p>
        すでにアカウントをお持ちですか？{' '}
        <Link href={getAuthHref('/login', returnTo)}>ログイン</Link>
      </p>
    </section>
  );
}
