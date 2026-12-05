import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AuthGuard from '../components/AuthGuard';
import HelpTip from '../components/HelpTip';
import HumanVerification from '../components/HumanVerification';
import PasswordResetModal from '../components/PasswordResetModal';
import ProfileAvatar from '../components/ProfileAvatar';
import { useAuth } from '../contexts/AuthContext';
import { profileIconBucket, supabase } from '../lib/supabase';
import { getErrorMessage } from '../utils/errors';
import type { ProfileSummary } from '../types/models';

const ALLOWED_AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safeStorageName(file: File): string {
  const extension = file.name.includes('.')
    ? file.name.split('.').pop()?.toLowerCase() || 'jpg'
    : 'jpg';
  const token =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${token}.${extension}`;
}

export default function ProfileSettingsPage() {
  const { profile: currentProfile, setProfile, user } = useAuth();
  const [profile, setLocalProfile] = useState<ProfileSummary | null>(null);
  const [bio, setBio] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [passwordHumanVerified, setPasswordHumanVerified] = useState(false);
  const [passwordHumanResetKey, setPasswordHumanResetKey] = useState(0);
  const [passwordStep, setPasswordStep] = useState<'form' | 'otp'>('form');
  const [passwordOtpCode, setPasswordOtpCode] = useState('');
  const [passwordResendCooldown, setPasswordResendCooldown] = useState(0);
  const [resetModalOpen, setResetModalOpen] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const passwordMismatch =
    passwordConfirm.length > 0 && password !== passwordConfirm;

  useEffect(() => {
    if (passwordResendCooldown <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setPasswordResendCooldown((prev) => Math.max(prev - 1, 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [passwordResendCooldown]);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(avatarFile);
    setAvatarPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [avatarFile]);

  const loadSettingsData = useCallback(async () => {
    if (!supabase || !user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('id, name, avatar_path, bio')
        .eq('id', user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      setLocalProfile(profileData);
      setBio(profileData?.bio || '');
    } catch (loadError) {
      setError(getErrorMessage(loadError, 'プロフィール情報の取得に失敗しました。'));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadSettingsData();
  }, [loadSettingsData]);

  async function handleProfileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !user) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    if (avatarFile) {
      if (!ALLOWED_AVATAR_TYPES.includes(avatarFile.type)) {
        setError('アイコン画像は JPG / PNG / WebP 形式を選択してください。');
        return;
      }
      if (avatarFile.size > MAX_AVATAR_BYTES) {
        setError('アイコン画像のサイズは 5MB 以下にしてください。');
        return;
      }
    }

    setSavingProfile(true);
    setError('');
    setMessage('');

    try {
      let avatarPath = profile?.avatar_path || null;

      if (avatarFile) {
        avatarPath = `${user.id}/${safeStorageName(avatarFile)}`;
        const { error: uploadError } = await supabase.storage
          .from(profileIconBucket)
          .upload(avatarPath, avatarFile, { upsert: true });
        if (uploadError) throw uploadError;
      }

      const payload = {
        id: user.id,
        name:
          profile?.name ||
          currentProfile?.name ||
          user.email?.split('@')[0] ||
          'ユーザー',
        bio: bio.trim() || null,
        avatar_path: avatarPath,
      };

      const { data, error: updateError } = await supabase
        .from('profiles')
        .upsert(payload)
        .select('id, name, avatar_path, bio')
        .single();

      if (updateError) throw updateError;

      setLocalProfile(data);
      setProfile(data);
      setAvatarFile(null);
      setMessage('プロフィール（アイコン・自己紹介）を保存しました。');
    } catch (submitError) {
      setError(
        getErrorMessage(submitError, 'プロフィールの保存に失敗しました。'),
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function handlePasswordFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (!supabase || !user || !user.email) {
      setError('メールアドレスが登録されたログイン状態でのみパスワードを変更できます。');
      return;
    }

    if (!currentPassword) {
      setError('現在のパスワードを入力してください。');
      return;
    }

    if (password.length < 6) {
      setError('新しいパスワードは6文字以上で入力してください。');
      return;
    }

    if (password !== passwordConfirm) {
      setError('新しいパスワードが一致しません。');
      return;
    }

    if (!passwordHumanVerified) {
      setError('変更前に人間確認（スパム防止）を完了してください。');
      return;
    }

    setSavingPassword(true);

    try {
      const { error: reauthError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });

      if (reauthError) {
        setError('現在のパスワードが正しくありません。');
        setPasswordHumanVerified(false);
        setPasswordHumanResetKey((prev) => prev + 1);
        return;
      }

      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: user.email,
        options: { shouldCreateUser: false },
      });

      if (otpError) throw otpError;

      setPasswordStep('otp');
      setPasswordOtpCode('');
      setPasswordResendCooldown(60);
      setMessage(
        `本人確認のため、「${user.email}」宛てにワンタイム認証コードを送信しました。届いた6桁コードを入力してパスワード変更を完了してください。`,
      );
    } catch (submitError) {
      setError(
        getErrorMessage(
          submitError,
          '本人確認または認証コード送信に失敗しました。',
        ),
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handlePasswordOtpSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');

    if (!supabase || !user || !user.email) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    const token = passwordOtpCode.trim();
    if (!/^\d{6}$/.test(token)) {
      setError('メールに届いた6桁の認証コード（半角数字）を入力してください。');
      return;
    }

    if (password !== passwordConfirm || password.length < 6) {
      setError('新しいパスワードの確認入力が一致していません。最初からやり直してください。');
      return;
    }

    setSavingPassword(true);

    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: user.email,
        token,
        type: 'email',
      });
      if (verifyError) throw verifyError;

      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });
      if (updateError) throw updateError;

      setCurrentPassword('');
      setPassword('');
      setPasswordConfirm('');
      setPasswordOtpCode('');
      setPasswordStep('form');
      setPasswordHumanVerified(false);
      setPasswordHumanResetKey((prev) => prev + 1);
      setMessage('パスワードを変更しました。');
    } catch (submitError) {
      setError(
        getErrorMessage(
          submitError,
          '認証コードの確認またはパスワード変更に失敗しました。',
        ),
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleResendPasswordOtp() {
    if (!supabase || !user?.email || passwordResendCooldown > 0) return;
    setError('');
    setMessage('');
    setSavingPassword(true);

    try {
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: user.email,
        options: { shouldCreateUser: false },
      });
      if (otpError) throw otpError;
      setPasswordResendCooldown(60);
      setMessage(`「${user.email}」宛てに認証コードを再送信しました。`);
    } catch (resendError) {
      setError(
        getErrorMessage(resendError, '認証コードの再送信に失敗しました。'),
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleEmailSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !user) {
      setError('Supabase環境変数が未設定です。');
      return;
    }

    const trimmedEmail = newEmail.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError('有効なメールアドレス形式で入力してください。');
      return;
    }
    if (user.email && trimmedEmail.toLowerCase() === user.email.toLowerCase()) {
      setError('現在と同じメールアドレスには変更できません。');
      return;
    }

    setSavingEmail(true);
    setError('');
    setMessage('');

    try {
      const { data, error: updateError } = await supabase.auth.updateUser({
        email: trimmedEmail,
      });
      if (updateError) throw updateError;

      setNewEmail('');
      if (data.user?.email === trimmedEmail) {
        setMessage('メールアドレスを更新しました。');
      } else {
        setMessage(
          '確認メールを送信しました。メール内のリンクを開いてメールアドレス変更を完了してください。',
        );
      }
    } catch (submitError) {
      setError(
        getErrorMessage(submitError, 'メールアドレスの変更に失敗しました。'),
      );
    } finally {
      setSavingEmail(false);
    }
  }

  const displayName =
    profile?.name || currentProfile?.name || user?.email?.split('@')[0] || 'ユーザー';

  return (
    <AuthGuard>
      {loading ? (
        <section className="panel">プロフィール設定を読み込んでいます...</section>
      ) : (
        <section className="profile-page">
          {/* ユーザー基本情報バー */}
          <div className="profile-header panel profile-identity-bar">
            {avatarPreviewUrl ? (
              <img
                src={avatarPreviewUrl}
                alt=""
                className="avatar-image profile-preview-avatar"
              />
            ) : (
              <ProfileAvatar
                profile={profile || currentProfile}
                userId={user?.id}
                size="large"
                showName={false}
              />
            )}
            <div className="profile-header-info">
              <div className="profile-header-title-row">
                <h1>{displayName}</h1>
                <span className="profile-role-badge">PROFILE</span>
                <HelpTip
                  title="プロフィール設定"
                  description="アカウントのアイコン画像・自己紹介文、ログイン用のメールアドレスやパスワードを変更・管理する画面です。"
                  usage="変更したい項目のセクションで新しい内容を入力し、それぞれの保存・変更ボタンを押してください。"
                />
              </div>
              <p className="profile-email-meta">
                メールアドレス：{user?.email || '未登録'}
              </p>
              <p className="pre-line">
                {profile?.bio || '自己紹介は未入力です。'}
              </p>
            </div>
          </div>

          {message && (
            <p className="success" role="status">
              {message}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

          {/* アイコン設定・自己紹介編集 */}
          <section className="panel">
            <div className="heading-with-help section-heading-with-help">
              <h2>アイコン設定・自己紹介</h2>
              <HelpTip
                title="アイコン設定・自己紹介"
                description="マイページや投稿一覧カードに表示されるプロフィールアイコンと自己紹介文を編集できます。"
                usage="画像または自己紹介文を変更して「保存する」を押すと、全ページの表示が更新されます。"
              />
            </div>
            <form onSubmit={handleProfileSubmit}>
              <div className="form-field">
                <div className="form-field-label-row">
                  <label htmlFor="profile-avatar-input">アイコン画像</label>
                  <HelpTip
                    title="アイコン画像"
                    description="あなたのアカウントを表す丸型プロフィール画像です。"
                    usage="JPG / PNG / WebP（5MB以下）の画像を選択すると上にプレビューが表示され、「保存する」で反映されます。"
                  />
                </div>
                <input
                  id="profile-avatar-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) =>
                    setAvatarFile(event.target.files?.[0] || null)
                  }
                />
                <small>JPG / PNG / WebP（5MB以下）</small>
              </div>
              <div className="form-field">
                <div className="form-field-label-row">
                  <label htmlFor="profile-bio-input">自己紹介</label>
                  <HelpTip
                    title="自己紹介"
                    description="マイページやアカウント検索結果に表示される紹介文です（1000文字以内）。"
                    usage="乗っている車やバイク、よく走るエリア、好きなドライブスポットなどを自由に書けます。"
                  />
                </div>
                <textarea
                  id="profile-bio-input"
                  maxLength={1000}
                  value={bio}
                  onChange={(event) => setBio(event.target.value)}
                  placeholder="愛車やよく走るエリア、好きなドライブスポットなどを入力してください"
                />
              </div>
              <div className="profile-form-actions">
                <button type="submit" disabled={savingProfile}>
                  {savingProfile ? '保存中...' : '保存する'}
                </button>
              </div>
            </form>
          </section>

          {/* 左：メールアドレス変更 ／ 右：パスワード変更 */}
          <div className="profile-grid">
            <section className="panel">
              <div className="heading-with-help section-heading-with-help">
                <h2>メールアドレス変更</h2>
                <HelpTip
                  title="メールアドレス変更"
                  description="ログインや通知に使用するメールアドレスを新しいアドレスへ変更します。"
                  usage="新しいメールアドレスを入力して送信後、届いた確認メール内のリンクを開くと変更が完了します。"
                />
              </div>
              <p className="meta">現在のメールアドレス：{user?.email || '未設定'}</p>
              <form onSubmit={handleEmailSubmit}>
                <div className="form-field">
                  <div className="form-field-label-row">
                    <label htmlFor="profile-email-input">新しいメールアドレス</label>
                    <HelpTip
                      title="新しいメールアドレス"
                      description="現在登録されているものとは別の有効なメールアドレスを入力してください。"
                    />
                  </div>
                  <input
                    id="profile-email-input"
                    type="email"
                    autoComplete="email"
                    value={newEmail}
                    onChange={(event) => setNewEmail(event.target.value)}
                    placeholder="new-address@example.com"
                    required
                  />
                  <small>
                    変更後、確認用メールが送信されます。メール内のリンクを開いて更新を完了してください。
                  </small>
                </div>
                <div className="profile-form-actions">
                  <button type="submit" disabled={savingEmail}>
                    {savingEmail ? '送信中...' : 'メールアドレスを更新する'}
                  </button>
                </div>
              </form>
            </section>

            <section className="panel">
              <div className="heading-with-help section-heading-with-help">
                <h2>パスワード変更</h2>
                <HelpTip
                  title="パスワード変更"
                  description="現在のパスワード確認・人間確認・メールワンタイム認証コードを経て、安全に新しいパスワードへ更新します。"
                  usage="現在のパスワードと新しいパスワード（確認用を含め2回）を入力し、人間確認後に送信された6桁コードで変更を完了してください。"
                />
              </div>

              {passwordStep === 'form' ? (
                <form onSubmit={handlePasswordFormSubmit}>
                  <div className="form-field">
                    <div className="form-field-label-row">
                      <label htmlFor="profile-current-password-input">
                        現在のパスワード（前回のパスワード）
                      </label>
                      <HelpTip
                        title="現在のパスワード"
                        description="本人確認のため、現在使用中のパスワードを入力してください。"
                      />
                    </div>
                    <input
                      id="profile-current-password-input"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      placeholder="現在のパスワードを入力"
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
                    <div className="form-field-label-row">
                      <label htmlFor="profile-password-input">新しいパスワード</label>
                      <HelpTip
                        title="新しいパスワード"
                        description="6文字以上の半角英数字・記号で設定してください。"
                      />
                    </div>
                    <input
                      id="profile-password-input"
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
                      <label htmlFor="profile-password-confirm-input">
                        新しいパスワード（確認用）
                      </label>
                      <HelpTip
                        title="新しいパスワード（確認用）"
                        description="入力ミスを防ぐため、上で入力した新しいパスワードをもう一度入力してください。"
                      />
                    </div>
                    <input
                      id="profile-password-confirm-input"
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
                        新しいパスワードが一致しません
                      </p>
                    )}
                  </div>

                  <div className="form-field">
                    <HumanVerification
                      compact
                      verified={passwordHumanVerified}
                      onVerifiedChange={setPasswordHumanVerified}
                      resetKey={passwordHumanResetKey}
                    />
                  </div>

                  <div className="profile-form-actions">
                    <button
                      type="submit"
                      disabled={
                        savingPassword || passwordMismatch || !passwordHumanVerified
                      }
                    >
                      {savingPassword ? '認証確認中...' : '認証コードを送信して変更する'}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handlePasswordOtpSubmit} className="otp-verify-form">
                  <div className="otp-target-banner">
                    認証コード送信先：<strong>{user?.email || '未登録'}</strong>
                  </div>

                  <div className="form-field">
                    <div className="form-field-label-row">
                      <label htmlFor="profile-password-otp-input">
                        ワンタイム認証コード（6桁）
                      </label>
                      <HelpTip
                        title="ワンタイム認証コード"
                        description="登録メールアドレスへ送信された6桁の数字コードを入力してパスワード更新を確定します。"
                      />
                    </div>
                    <input
                      id="profile-password-otp-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={passwordOtpCode}
                      onChange={(event) =>
                        setPasswordOtpCode(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 6),
                        )
                      }
                      placeholder="123456"
                      className="otp-code-input"
                      required
                    />
                  </div>

                  <div className="otp-actions-stack">
                    <button
                      type="submit"
                      disabled={savingPassword || passwordOtpCode.length !== 6}
                    >
                      {savingPassword ? '更新中...' : '認証コードを検証して変更完了'}
                    </button>
                    <div className="otp-secondary-row">
                      <button
                        type="button"
                        className="otp-text-btn"
                        onClick={handleResendPasswordOtp}
                        disabled={savingPassword || passwordResendCooldown > 0}
                      >
                        {passwordResendCooldown > 0
                          ? `再送信まであと ${passwordResendCooldown} 秒`
                          : '認証コードを再送信する'}
                      </button>
                      <button
                        type="button"
                        className="otp-text-btn"
                        onClick={() => {
                          setPasswordStep('form');
                          setPasswordOtpCode('');
                          setError('');
                          setMessage('');
                          setPasswordHumanVerified(false);
                          setPasswordHumanResetKey((prev) => prev + 1);
                        }}
                        disabled={savingPassword}
                      >
                        入力画面に戻る
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </section>
          </div>

          <PasswordResetModal
            open={resetModalOpen}
            initialEmail={user?.email || ''}
            onClose={() => setResetModalOpen(false)}
          />
        </section>
      )}
    </AuthGuard>
  );
}
