import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';

export interface AccountDeleteModalProps {
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}

export default function AccountDeleteModal({
  open,
  onClose,
  onDeleted,
}: AccountDeleteModalProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setBusy(false);
    setError('');
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !busy) {
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, onClose]);

  if (!open || typeof document === 'undefined') return null;

  async function cleanupUserStorageFiles() {
    if (!supabase) return;

    // Include old avatars and files from interrupted uploads, even if no post references them.
    for (;;) {
      const { data: files, error } = await supabase.rpc('list_my_account_files');
      if (error) throw error;
      if (!files) throw new Error('写真の一覧を取得できませんでした。');
      if (!files.length) return;
      for (const bucket of new Set(files.map(file => file.bucket_id))) {
        const paths = files.filter(file => file.bucket_id === bucket).map(file => file.name);
        const { data, error: removeError } = await supabase.storage.from(bucket).remove(paths);
        if (removeError) throw removeError;
        if (!data?.length) throw new Error('写真を削除できませんでした。もう一度お試しください。');
      }
    }
  }

  async function handleFinalDelete() {
    if (!supabase || busy) return;
    setError('');
    setBusy(true);

    try {
      await cleanupUserStorageFiles();

      const { error: rpcError } = await supabase.rpc('delete_user');
      if (rpcError) throw rpcError;
    } catch (deleteErr) {
      setError(
        getErrorMessage(
          deleteErr,
          'アカウントを削除できませんでした。もう一度お試しください。',
        ),
      );
      setBusy(false);
      return;
    }

    // The database has already removed the account. If the logout endpoint is
    // unreachable, discard the persisted session and restart the app signed out.
    try {
      const { error: logoutError } = await supabase.auth.signOut({ scope: 'local' });
      if (logoutError) throw logoutError;
    } catch {
      const project = new URL(import.meta.env.VITE_SUPABASE_URL!).hostname.split('.')[0];
      localStorage.removeItem('sb-' + project + '-auth-token');
      window.location.replace('/');
      return;
    }
    onDeleted();
  }

  return createPortal(
    <div
      className="confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-delete-modal-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="confirm-modal-card auth-security-modal-card account-delete-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="account-modal-header">
          <h2
            id="account-delete-modal-title"
            className="auth-security-modal-title account-delete-modal-title"
          >
            アカウントを削除してもよいですか？
          </h2>
          <button
            type="button"
            className="photo-modal-close account-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="閉じる"
          >
            ×
          </button>
        </div>

        <div className="auth-security-modal-body">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="account-delete-final-warning" role="alert">
            <p className="account-delete-final-text">
              アカウントを削除すると投稿データやプロフィールが完全に削除され、元に戻せません。本当に削除しますか？
            </p>
          </div>
          <div className="confirm-modal-actions">
            <button
              type="button"
              className="confirm-modal-btn confirm-modal-btn-danger"
              onClick={handleFinalDelete}
              disabled={busy}
            >
              {busy ? '削除処理を実行中...' : '削除する'}
            </button>
            <button
              type="button"
              className="confirm-modal-btn confirm-modal-btn-cancel"
              onClick={onClose}
              disabled={busy}
            >
              キャンセル
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
