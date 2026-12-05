import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import BackgroundStamps from './BackgroundStamps';
import PasswordRecoveryModal from './PasswordRecoveryModal';
import ProfileAvatar from './ProfileAvatar';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { getAuthHref, Link, navigate } from '../utils/navigation';
import { getErrorMessage } from '../utils/errors';
import type { ProfileSummary } from '../types/models';

export default function Layout({
  children,
  showBackToHome = false,
}: {
  children: ReactNode;
  showBackToHome?: boolean;
}) {
  const { authError, loading, profile, user } = useAuth();
  const userName = profile?.name || user?.email || 'ユーザー';

  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  const [accountQuery, setAccountQuery] = useState('');
  const [accountResults, setAccountResults] = useState<ProfileSummary[]>([]);
  const [followedIds, setFollowedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handleOutsideClick(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (target && headerRef.current?.contains(target)) return;
      setMenuOpen(false);
    }

    function handleMenuKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick, { passive: true });
    window.addEventListener('keydown', handleMenuKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      window.removeEventListener('keydown', handleMenuKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!logoutConfirmOpen) return undefined;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !loggingOut) {
        setLogoutConfirmOpen(false);
        setLogoutError('');
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [logoutConfirmOpen, loggingOut]);

  function openLogoutConfirm() {
    setMenuOpen(false);
    setLogoutError('');
    setLogoutConfirmOpen(true);
  }

  function closeLogoutConfirm() {
    if (loggingOut) return;
    setLogoutConfirmOpen(false);
    setLogoutError('');
  }

  async function handleConfirmLogout() {
    if (!supabase) {
      setLogoutError('Supabase環境変数が未設定です。');
      return;
    }

    setLoggingOut(true);
    setLogoutError('');

    try {
      const { error: signOutError } = await supabase.auth.signOut({
        scope: 'local',
      });
      if (signOutError) throw signOutError;
      setLogoutConfirmOpen(false);
      navigate('/');
    } catch (error) {
      setLogoutError(getErrorMessage(error, 'ログアウトに失敗しました。'));
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleAccountSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearchError('');
    if (!supabase || !user || !accountQuery.trim()) return;

    setSearching(true);
    const keyword = accountQuery.trim().replaceAll(',', ' ');
    const { data, error } = await supabase
      .from('profiles')
      .select('id, name, avatar_path, bio')
      .ilike('name', `%${keyword}%`)
      .neq('id', user.id)
      .limit(10);

    if (error) {
      setSearchError(error.message);
      setAccountResults([]);
      setFollowedIds(new Set());
      setSearchOpen(true);
      setSearching(false);
      return;
    }

    const results = data || [];
    const ids = results.map((result) => result.id);
    if (ids.length) {
      const { data: followRows } = await supabase
        .from('profile_follows')
        .select('followee_id')
        .eq('follower_id', user.id)
        .in('followee_id', ids);
      setFollowedIds(new Set((followRows || []).map((row) => row.followee_id)));
    } else {
      setFollowedIds(new Set());
    }

    setAccountResults(results);
    setSearchOpen(true);
    setSearching(false);
  }

  async function toggleSearchFollow(profileId: string) {
    if (!supabase || !user || !profileId) return;

    if (followedIds.has(profileId)) {
      const { error } = await supabase
        .from('profile_follows')
        .delete()
        .eq('follower_id', user.id)
        .eq('followee_id', profileId);
      if (error) {
        setSearchError(error.message);
        return;
      }
      setFollowedIds((current) => {
        const next = new Set(current);
        next.delete(profileId);
        return next;
      });
      window.dispatchEvent(new Event('dm_follow_updated'));
      return;
    }

    const { error } = await supabase
      .from('profile_follows')
      .insert({ follower_id: user.id, followee_id: profileId });
    if (error) {
      setSearchError(error.message);
      return;
    }
    setFollowedIds((current) => new Set(current).add(profileId));
    window.dispatchEvent(new Event('dm_follow_updated'));
  }

  return (
    <div className="app-shell">
      <BackgroundStamps />
      {loading ? (
        <main className="container">
          <div className="panel">ログイン状態を確認しています...</div>
        </main>
      ) : (
        <main className="container">
          {/* ヘッダー操作バー */}
          <header
            ref={headerRef}
            className={`auth-header-bar${showBackToHome ? ' has-back' : ''}`}
          >
            {showBackToHome && (
              <Link href="/" className="game-header-btn back-button">
                ← トップ（日本地図）へ戻る
              </Link>
            )}

            <div className="auth-header-actions">
              {/* 1. 投稿一覧ボタン */}
              <Link
                href="/routes"
                className="game-header-btn routes-list-btn"
              >
                🚩 投稿一覧
              </Link>

              {/* 2. 三本バーメニューボタン */}
              <button
                type="button"
                className="game-header-btn menu-toggle-btn"
                onClick={() => setMenuOpen(!menuOpen)}
                aria-label="メニューを開く"
                aria-expanded={menuOpen}
                title="メニュー"
              >
                ☰
              </button>
            </div>

            {/* ドロップダウンメニュー */}
            {menuOpen && (
              <div className="auth-dropdown-menu">
                {user ? (
                  <div className="auth-dropdown-stack">
                    <div className="auth-dropdown-user">
                      ログイン中：<strong>{userName}</strong> さん
                    </div>
                    <hr className="auth-dropdown-divider" />
                    <Link href="/mypage" onClick={() => setMenuOpen(false)}>
                      マイページ
                    </Link>
                    <Link href="/profile" onClick={() => setMenuOpen(false)}>
                      プロフィール
                    </Link>
                    <Link href="/following" onClick={() => setMenuOpen(false)}>
                      フォロー中
                    </Link>
                    <Link href="/followers" onClick={() => setMenuOpen(false)}>
                      フォロワー
                    </Link>
                    <Link href="/routes/new" onClick={() => setMenuOpen(false)}>
                      投稿する
                    </Link>
                    <Link href="/favorites" onClick={() => setMenuOpen(false)}>
                      お気に入り
                    </Link>
                    <Link href="/faq" onClick={() => setMenuOpen(false)}>
                      よくある質問（Q&A）
                    </Link>
                    <button
                      type="button"
                      className="auth-dropdown-menu-item"
                      onClick={openLogoutConfirm}
                    >
                      ログアウト
                    </button>

                    <form className="account-search" onSubmit={handleAccountSearch}>
                      <input
                        type="search"
                        value={accountQuery}
                        onChange={(event) => setAccountQuery(event.target.value)}
                        placeholder="アカウント検索"
                        aria-label="アカウント検索"
                      />
                      <button type="submit" disabled={searching}>
                        検索
                      </button>
                    </form>
                  </div>
                ) : (
                  <div className="auth-dropdown-guest-wrap">
                    <div className="auth-dropdown-guest">
                      <Link
                        href={getAuthHref('/login')}
                        className="auth-guest-btn"
                        onClick={() => setMenuOpen(false)}
                      >
                        ログイン
                      </Link>
                      <Link
                        href={getAuthHref('/signup')}
                        className="auth-guest-btn"
                        onClick={() => setMenuOpen(false)}
                      >
                        新規登録
                      </Link>
                    </div>
                    <hr className="auth-dropdown-divider" />
                    <Link
                      href="/faq"
                      className="auth-guest-faq-link"
                      onClick={() => setMenuOpen(false)}
                    >
                      よくある質問（Q&A）
                    </Link>
                  </div>
                )}
              </div>
            )}
          </header>

          {authError && (
            <div className="notice">
              Supabaseへの接続に失敗しています。
            </div>
          )}

          {children}

          {searchOpen && (
            <div className="account-modal" role="dialog" aria-modal="true" onClick={() => setSearchOpen(false)}>
              <div className="account-modal-content" onClick={(e) => e.stopPropagation()}>
                <div className="account-modal-header">
                  <h2>アカウント検索</h2>
                  <button
                    type="button"
                    className="photo-modal-close account-modal-close"
                    onClick={() => setSearchOpen(false)}
                    aria-label="閉じる"
                  >
                    ×
                  </button>
                </div>
                {searchError && <p className="error">{searchError}</p>}
                {!searchError && accountResults.length === 0 && (
                  <p className="meta">該当するアカウントがありません。</p>
                )}
                <div className="account-result-list">
                  {accountResults.map((result) => (
                    <div key={result.id} className="account-result">
                      <ProfileAvatar profile={result} userId={result.id} size="medium" />
                      <p className="meta">{result.bio || '自己紹介は未入力です。'}</p>
                      <button type="button" onClick={() => toggleSearchFollow(result.id)}>
                        {followedIds.has(result.id) ? 'フォロー解除' : 'フォローする'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {logoutConfirmOpen && (
            <div
              className="confirm-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="logout-confirm-title"
              onClick={closeLogoutConfirm}
            >
              <div
                className="confirm-modal-card"
                onClick={(event) => event.stopPropagation()}
              >
                <h2 id="logout-confirm-title" className="confirm-modal-title">
                  ログアウトしますか？
                </h2>
                <p className="meta confirm-modal-subnote">
                  現在ご利用中のこの端末のみログアウトします（他の端末のログイン状態は維持されます）。
                </p>
                {logoutError && (
                  <p className="error confirm-modal-error" role="alert">
                    {logoutError}
                  </p>
                )}
                <div className="confirm-modal-actions">
                  <button
                    type="button"
                    className="confirm-modal-btn confirm-modal-btn-danger"
                    onClick={handleConfirmLogout}
                    disabled={loggingOut}
                  >
                    {loggingOut ? 'ログアウト中...' : 'はい（ログアウトする）'}
                  </button>
                  <button
                    type="button"
                    className="confirm-modal-btn confirm-modal-btn-cancel"
                    onClick={closeLogoutConfirm}
                    disabled={loggingOut}
                  >
                    キャンセル
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      )}
      <PasswordRecoveryModal />
    </div>
  );
}
