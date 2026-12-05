import { useState, type FormEvent } from 'react';
import HelpTip from '../components/HelpTip';
import { useAuth } from '../contexts/AuthContext';
import { beginSignup } from '../lib/signupHandoff';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';
import { getAuthHref, getAuthReturnPath, Link, navigate } from '../utils/navigation';

export default function SignupPage() {
  const { profile, user } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const passwordMismatch = passwordConfirm.length > 0 && password !== passwordConfirm;
  const returnTo = getAuthReturnPath();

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

    setSubmitting(true);
    try {
      await beginSignup(trimmedEmail, password, trimmedName, returnTo);
      navigate(getAuthHref('/login', returnTo));
    } catch (err) {
      setError(getErrorMessage(err, '登録を開始できませんでした。'));
    } finally {
      setSubmitting(false);
    }
  }

  if (user) {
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
        <h1>新規登録</h1>
        <HelpTip title="新規登録" description="メールを確認すると、登録を始めた端末で本登録が完了します。" />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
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
      <p>
        すでにアカウントをお持ちですか？{' '}
        <Link href={getAuthHref('/login', returnTo)}>ログイン</Link>
      </p>
    </section>
  );
}
