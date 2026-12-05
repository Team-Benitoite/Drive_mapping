import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import HumanVerification from './HumanVerification';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';

export interface PasswordResetModalProps {
  open: boolean;
  initialEmail?: string;
  onClose: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function PasswordResetModal({
  open,
  initialEmail = '',
  onClose,
}: PasswordResetModalProps) {
  const [email, setEmail] = useState(initialEmail);
  const [humanVerified, setHumanVerified] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEmail(initialEmail);
    setHumanVerified(false);
    setResetKey((prev) => prev + 1);
    setError('');
    setSent(false);
    setSubmitting(false);
  }, [open, initialEmail]);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open || typeof document === 'undefined') return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError('有効なメールアドレス形式で入力してください。');
      return;
    }

    if (!humanVerified) {
      setError('送信前に人間確認（スパム防止）を完了してください。');
      return;
    }

    if (!supabase) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    setSubmitting(true);

    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        trimmedEmail,
        {
          redirectTo: window.location.origin,
        },
      );

      if (resetError) throw resetError;
      setSent(true);
    } catch (submitError) {
      const rawMessage = getErrorMessage(
        submitError,
        'パスワード再設定メールの送信に失敗しました。',
      );
      if (rawMessage.toLowerCase().includes('rate limit')) {
        setError(
          'メール送信回数の上限に達しました。しばらく時間を空けてから再度お試しください。',
        );
      } else {
        setError(rawMessage);
      }
      setHumanVerified(false);
      setResetKey((prev) => prev + 1);
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      className="confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="password-reset-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="confirm-modal-card auth-security-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="account-modal-header">
          <h2 id="password-reset-modal-title" className="auth-security-modal-title">
            パスワードを忘れた場合
          </h2>
          <button
            type="button"
            className="photo-modal-close account-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="閉じる"
          >
            ×
          </button>
        </div>

        {sent ? (
          <div className="auth-security-modal-body">
            <p className="success" role="status">
              「{email.trim()}」宛てにパスワード再設定メールを送信しました。
            </p>
            <p className="meta auth-security-modal-note">
              メール内の再設定リンクを開くと、このサイト上で新しいパスワードの設定画面が表示されます。
            </p>
            <div className="confirm-modal-actions">
              <button
                type="button"
                className="confirm-modal-btn confirm-modal-btn-cancel"
                onClick={onClose}
              >
                閉じる
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="auth-security-modal-body">
            <p className="meta auth-security-modal-note">
              登録済みのメールアドレスを入力すると、パスワード再設定用のリンクを送信します。
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="form-field">
              <label htmlFor="reset-password-email">登録メールアドレス</label>
              <input
                id="reset-password-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="driver@example.com"
                required
              />
            </div>

            <HumanVerification
              compact
              verified={humanVerified}
              onVerifiedChange={setHumanVerified}
              resetKey={resetKey}
            />

            <div className="confirm-modal-actions">
              <button
                type="submit"
                className="confirm-modal-btn auth-security-submit-btn"
                disabled={submitting || !humanVerified}
              >
                {submitting ? '送信中...' : '再設定メールを送信'}
              </button>
              <button
                type="button"
                className="confirm-modal-btn confirm-modal-btn-cancel"
                onClick={onClose}
                disabled={submitting}
              >
                キャンセル
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
