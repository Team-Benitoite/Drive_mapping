import { useEffect, useState, type FormEvent } from 'react';
import HelpTip from '../components/HelpTip';
import HumanVerification from '../components/HumanVerification';
import PasswordResetModal from '../components/PasswordResetModal';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import {
  getAuthHref,
  getAuthReturnPath,
  Link,
  navigate,
} from '../utils/navigation';
import { getErrorMessage } from '../utils/errors';

type LoginStep = 'credentials' | 'otp';

export default function LoginPage() {
  const { profile, setAuthTransitioning, user } = useAuth();
  const [step, setStep] = useState<LoginStep>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [humanVerified, setHumanVerified] = useState(false);
  const [humanResetKey, setHumanResetKey] = useState(0);
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [handoffPending, setHandoffPending] = useState(false);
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
    if (
      step === 'otp' &&
      !handoffPending &&
      user &&
      user.email?.toLowerCase() === email.trim().toLowerCase()
    ) {
      navigate(returnTo);
    }
  }, [step, handoffPending, user, email, returnTo]);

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
    setHandoffPending(true);
    setAuthTransitioning(true);

    try {
      const result = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (result.error) {
        setError('メールアドレスまたはパスワードが違います。');
        setHumanVerified(false);
        setHumanResetKey((prev) => prev + 1);
        return;
      }

      await supabase.auth.signOut({ scope: 'local' });

      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: `${window.location.origin}/login`,
        },
      });

      setStep('otp');
      setOtpCode('');

      if (otpError) {
        setError(
          getErrorMessage(
            otpError,
            'ワンタイム認証コードの送信に失敗しました。再送信ボタンをお試しください。',
          ),
        );
      } else {
        setResendCooldown(60);
        setSuccess(
          `本人確認のため、「${trimmedEmail}」宛てにワンタイム認証コードを送信しました。メール内の6桁コードを入力してログインを完了してください。`,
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
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token,
        type: 'email',
      });
      if (verifyError) throw verifyError;
      navigate(returnTo);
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

  async function handleResendOtp() {
    if (!supabase || resendCooldown > 0) return;
    setError('');
    setSuccess('');
    setSubmitting(true);

    try {
      const trimmedEmail = email.trim();
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: { shouldCreateUser: false },
      });
      if (otpError) throw otpError;
      setResendCooldown(60);
      setSuccess(`「${trimmedEmail}」宛てに認証コードを再送信しました。`);
    } catch (resendErr) {
      setError(
        getErrorMessage(
          resendErr,
          '認証コードの再送信に失敗しました。しばらく待ってからお試しください。',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (user && step !== 'otp' && !handoffPending) {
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
        <h1>{step === 'credentials' ? 'ログイン' : '二段階認証（認証コード確認）'}</h1>
        <HelpTip
          title={step === 'credentials' ? 'ログイン' : '二段階認証'}
          description={
            step === 'credentials'
              ? '登録済みのアカウントでサインインする画面です。不正アクセス防止のため、人間確認とメールのワンタイム認証コード確認を行います。'
              : 'パスワード確認後にメールへ送信された6桁のワンタイム認証コードを入力してログインを完了します。'
          }
          usage={
            step === 'credentials'
              ? 'メールアドレス・パスワードを入力して人間確認を完了し、「次へ（認証コード送信）」を押してください。'
              : 'メールに届いた6桁の数字コードを入力し、「ログインを完了する」を押してください。'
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

          <div className="form-field">
            <HumanVerification
              verified={humanVerified}
              onVerifiedChange={setHumanVerified}
              resetKey={humanResetKey}
            />
          </div>

          <button type="submit" disabled={submitting || !humanVerified}>
            {submitting ? '認証確認中...' : '次へ（認証コードを送信）'}
          </button>
        </form>
      ) : (
        <form onSubmit={handleVerifyOtp} className="otp-verify-form">
          <div className="otp-target-banner">
            認証コード送信先：<strong>{email.trim()}</strong>
          </div>

          <div className="form-field">
            <div className="form-field-label-row">
              <label htmlFor="login-otp-code">ワンタイム認証コード（6桁）</label>
              <HelpTip
                title="ワンタイム認証コード"
                description="メールアドレス宛に届いた6桁の数字を入力してください。"
              />
            </div>
            <input
              id="login-otp-code"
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
              required
            />
          </div>

          <div className="otp-actions-stack">
            <button type="submit" disabled={submitting || otpCode.length !== 6}>
              {submitting ? '確認中...' : '認証コードを検証してログイン'}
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
                  : '認証コードを再送信する'}
              </button>
              <button
                type="button"
                className="otp-text-btn"
                onClick={() => {
                  setStep('credentials');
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
