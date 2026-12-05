import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  clearPendingAuthMarker,
  COMPLETED_PASSWORD_SIGNAL_KEY,
  PENDING_DELETE_STORAGE_KEY,
  PENDING_PASSWORD_STORAGE_KEY,
  VERIFIED_DELETE_SIGNAL_KEY,
  VERIFIED_PASSWORD_SIGNAL_KEY,
} from '../contexts/AuthContext';
import { profileIconBucket, storageBucket, supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';

export interface AccountDeleteModalProps {
  open: boolean;
  userId: string;
  avatarPath: string | null;
  onClose: () => void;
  onDeleted: () => void;
}

export default function AccountDeleteModal({
  open,
  userId,
  avatarPath,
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

    try {
      const { data: userRoutes } = await supabase
        .from('routes')
        .select('id, route_photos(storage_path, thumb_path)')
        .eq('user_id', userId);

      const photoPaths = (userRoutes || [])
        .flatMap((route) => route.route_photos || [])
        .flatMap((photo) => [photo.storage_path, photo.thumb_path])
        .filter((path): path is string => Boolean(path));

      if (photoPaths.length > 0) {
        await supabase.storage.from(storageBucket).remove(photoPaths);
      }

      if (avatarPath) {
        await supabase.storage.from(profileIconBucket).remove([avatarPath]);
      }
    } catch {
      // ストレージ削除失敗時でもRPCによるアカウント本体削除を継続する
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

      clearPendingAuthMarker(PENDING_DELETE_STORAGE_KEY);
      clearPendingAuthMarker(PENDING_PASSWORD_STORAGE_KEY);
      clearPendingAuthMarker(VERIFIED_DELETE_SIGNAL_KEY);
      clearPendingAuthMarker(VERIFIED_PASSWORD_SIGNAL_KEY);
      clearPendingAuthMarker(COMPLETED_PASSWORD_SIGNAL_KEY);

      await supabase.auth.signOut({ scope: 'local' });
      onDeleted();
    } catch (deleteErr) {
      setError(
        getErrorMessage(
          deleteErr,
          'アカウントの削除に失敗しました。Supabaseの delete_user RPC 関数設定を確認してください。',
        ),
      );
      setBusy(false);
    }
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
            アカウント削除の最終確認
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
              {busy ? '削除処理を実行中...' : 'アカウントを完全に削除する'}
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
