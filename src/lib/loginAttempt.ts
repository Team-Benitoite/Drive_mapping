import { sanitizeReturnPath } from '../utils/navigation';

const pendingKey = 'dm-login-wait';
export const expiredLoginMessage = '確認の有効期限が切れたか、新しいログインが開始されました。もう一度ログインしてください。';

export interface LoginAttempt {
  waitKey: string;
  email: string;
  userId: string;
  returnTo: string;
  expiresAt: number;
  sentAt: number;
  confirmKey?: string;
  kind?: 'signup';
  signupChallenge?: string;
}

export function clearLoginAttempt(attempt: LoginAttempt) {
  const key = 'dm-login-' + attempt.waitKey;
  sessionStorage.removeItem(key);
  sessionStorage.removeItem(key + '-code-verifier');
  sessionStorage.removeItem(pendingKey);
}

export function readLoginAttempt(): LoginAttempt | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
    if (!value || typeof value.waitKey !== 'string' || typeof value.email !== 'string'
        || typeof value.userId !== 'string') return null;
    if (!(value.expiresAt > Date.now())) {
      clearLoginAttempt(value);
      return null;
    }
    return { ...value, returnTo: sanitizeReturnPath(value.returnTo) };
  } catch {
    return null;
  }
}

export function saveLoginAttempt(attempt: LoginAttempt) {
  sessionStorage.setItem(pendingKey, JSON.stringify(attempt));
}
