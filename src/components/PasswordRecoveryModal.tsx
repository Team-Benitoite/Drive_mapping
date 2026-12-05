import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';

export default function PasswordRecoveryModal() {
  const { isPasswordRecovery, clearPasswordRecovery } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(false);

  if (!isPasswordRecovery || typeof document === 'undefined') return null;

  const hasMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;

  function handleClose() {
    if (submitting) return;
    setNewPassword('');
    setConfirmPassword('');
    setError('');
    setCompleted(false);
    clearPasswordRecovery();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');

    if (newPassword.length < 6) {
      setError('新しいパスワードは6文字以上で入力してください。');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('パスワードが一致しません。');
      return;
    }

    if (!supabase) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    setSubmitting(true);

    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateError) throw updateError;

      if (window.location.hash.includes('type=recovery') || window.location.search.includes('type=recovery')) {
        window.history.replaceState(
          {},
          '',
          window.location.pathname,
        );
      }

      setCompleted(true);
      setNewPassword('');
      setConfirmPassword('');
    } catch (submitError) {
      setError(
        getErrorMessage(submitError, 'パスワードの再設定に失敗しました。'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      className="confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="password-recovery-modal-title"
    >
      <div
        className="confirm-modal-card auth-security-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="account-modal-header">
          <h2
            id="password-recovery-modal-title"
            className="auth-security-modal-title"
          >
            新しいパスワードを設定
          </h2>
          {!submitting && (
            <button
              type="button"
              className="photo-modal-close account-modal-close"
              onClick={handleClose}
              aria-label="閉じる"
            >
              ×
            </button>
          )}
        </div>

        {completed ? (
          <div className="auth-security-modal-body">
            <p className="success" role="status">
              パスワードを再設定しました。新しいパスワードで引き続きご利用いただけます。
            </p>
            <div className="confirm-modal-actions">
              <button
                type="button"
                className="confirm-modal-btn auth-security-submit-btn"
                onClick={handleClose}
              >
                完了して続ける
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="auth-security-modal-body">
            <p className="meta auth-security-modal-note">
              再設定リンクが確認されました。新しいパスワードを2回入力して更新を完了してください。
            </p>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="form-field">
              <label htmlFor="recovery-new-password">新しいパスワード</label>
              <input
                id="recovery-new-password"
                type="password"
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder="6文字以上で入力"
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="recovery-confirm-password">
                新しいパスワード（確認用）
              </label>
              <input
                id="recovery-confirm-password"
                type="password"
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="確認のためもう一度入力"
                aria-invalid={hasMismatch}
                required
              />
              {hasMismatch && (
                <p className="field-inline-error" role="alert">
                  パスワードが一致しません
                </p>
              )}
            </div>
            <div className="confirm-modal-actions">
              <button
                type="submit"
                className="confirm-modal-btn auth-security-submit-btn"
                disabled={submitting || hasMismatch || newPassword.length < 6 || !confirmPassword}
              >
                {submitting ? '更新中...' : 'パスワードを更新する'}
              </button>
              <button
                type="button"
                className="confirm-modal-btn confirm-modal-btn-cancel"
                onClick={handleClose}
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
