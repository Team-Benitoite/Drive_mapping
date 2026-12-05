import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { AuthChangeEvent, User } from '@supabase/supabase-js';
import { hasSupabaseEnv, supabase } from '../lib/supabase';
import type { ProfileSummary } from '../types/models';
import { getErrorMessage } from '../utils/errors';

export type AuthCallbackAction =
  | 'signup'
  | 'login'
  | 'password_change'
  | 'delete_account'
  | 'email_change'
  | null;

export const PENDING_DELETE_STORAGE_KEY = 'dm_pending_delete_account';
export const PENDING_PASSWORD_STORAGE_KEY = 'dm_pending_password_change';
export const PENDING_LOGIN_STORAGE_KEY = 'dm_pending_login';
export const PENDING_SIGNUP_STORAGE_KEY = 'dm_pending_signup';
export const VERIFIED_DELETE_SIGNAL_KEY = 'dm_delete_link_verified_at';
export const VERIFIED_PASSWORD_SIGNAL_KEY = 'dm_password_link_verified_at';
export const COMPLETED_PASSWORD_SIGNAL_KEY = 'dm_password_change_done_at';

const PENDING_TTL_MS = 30 * 60 * 1000;

interface InitialUrlAuthSnapshot {
  pathname: string;
  authAction: AuthCallbackAction;
  hasRecovery: boolean;
  hasAuthTokens: boolean;
  tokenType: string | null;
  returnTo: string | null;
}

function parseAuthCallbackAction(raw: string | null): AuthCallbackAction {
  if (
    raw === 'signup' ||
    raw === 'login' ||
    raw === 'password_change' ||
    raw === 'delete_account' ||
    raw === 'email_change'
  ) {
    return raw;
  }
  return null;
}

function captureInitialUrlAuthSnapshot(): InitialUrlAuthSnapshot {
  if (typeof window === 'undefined') {
    return {
      pathname: '/',
      authAction: null,
      hasRecovery: false,
      hasAuthTokens: false,
      tokenType: null,
      returnTo: null,
    };
  }

  try {
    const hashParams = new URLSearchParams(
      window.location.hash.replace(/^#/, ''),
    );
    const searchParams = new URLSearchParams(window.location.search);
    const authAction = parseAuthCallbackAction(
      searchParams.get('auth_action'),
    );
    const hashType = hashParams.get('type');
    const searchType = searchParams.get('type');
    const tokenType = hashType || searchType;
    const hasRecovery = tokenType === 'recovery';
    const hasAuthTokens = Boolean(
      hashParams.get('access_token') ||
        hashParams.get('refresh_token') ||
        searchParams.get('code') ||
        searchParams.get('token_hash') ||
        tokenType,
    );

    return {
      pathname: window.location.pathname,
      authAction,
      hasRecovery,
      hasAuthTokens,
      tokenType,
      returnTo: searchParams.get('returnTo'),
    };
  } catch {
    return {
      pathname: '/',
      authAction: null,
      hasRecovery: false,
      hasAuthTokens: false,
      tokenType: null,
      returnTo: null,
    };
  }
}

const INITIAL_URL_AUTH = captureInitialUrlAuthSnapshot();

export function readPendingAuthMarker(
  key: string,
  expectedUserId?: string,
): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const requestedAt =
      typeof parsed.requestedAt === 'number' ? parsed.requestedAt : 0;
    if (!requestedAt || Date.now() - requestedAt > PENDING_TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    if (
      expectedUserId &&
      typeof parsed.userId === 'string' &&
      parsed.userId !== expectedUserId
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writePendingAuthMarker(
  key: string,
  payload: Record<string, unknown>,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...payload, requestedAt: Date.now() }),
    );
  } catch {
    // ストレージ制限環境ではメモリ状態のみで継続
  }
}

export function clearPendingAuthMarker(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function stripAuthCallbackParamsFromUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const paramsToClean = ['auth_action', 'returnTo', 'code', 'token_hash', 'type'];
    let changed = false;
    for (const param of paramsToClean) {
      if (url.searchParams.has(param)) {
        url.searchParams.delete(param);
        changed = true;
      }
    }
    if (
      url.hash.includes('access_token=') ||
      url.hash.includes('type=')
    ) {
      url.hash = '';
      changed = true;
    }
    if (changed) {
      const nextSearch = url.searchParams.toString();
      window.history.replaceState(
        {},
        '',
        `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}`,
      );
    }
  } catch {
    // ignore
  }
}

export interface AuthContextValue {
  hasSupabaseEnv: boolean;
  authError: string;
  loading: boolean;
  profile: ProfileSummary | null;
  setProfile: Dispatch<SetStateAction<ProfileSummary | null>>;
  user: User | null;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  accountDeleteReady: boolean;
  clearAccountDeleteReady: () => void;
  passwordChangeReady: boolean;
  clearPasswordChangeReady: () => void;
  emailChangeReady: boolean;
  clearEmailChangeReady: () => void;
  loginCallbackReady: boolean;
  clearLoginCallbackReady: () => void;
  signupCallbackReady: boolean;
  clearSignupCallbackReady: () => void;
  initialAuthReturnTo: string | null;
  setAuthTransitioning: (active: boolean) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const AUTH_TIMEOUT_MS = 8000;

function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      window.setTimeout(
        () => reject(new Error('Supabaseへの接続がタイムアウトしました。')),
        ms,
      );
    }),
  ]);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(
    () => INITIAL_URL_AUTH.hasRecovery,
  );
  const [accountDeleteReady, setAccountDeleteReady] = useState(false);
  const [passwordChangeReady, setPasswordChangeReady] = useState(false);
  const [emailChangeReady, setEmailChangeReady] = useState(false);
  const [loginCallbackReady, setLoginCallbackReady] = useState(false);
  const [signupCallbackReady, setSignupCallbackReady] = useState(false);
  const authTransitioningRef = useRef(false);
  const consumedInitialCallbackRef = useRef(false);

  const setAuthTransitioning = useCallback((active: boolean) => {
    authTransitioningRef.current = active;
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const clearAccountDeleteReady = useCallback(() => {
    setAccountDeleteReady(false);
  }, []);

  const clearPasswordChangeReady = useCallback(() => {
    setPasswordChangeReady(false);
  }, []);

  const clearEmailChangeReady = useCallback(() => {
    setEmailChangeReady(false);
  }, []);

  const clearLoginCallbackReady = useCallback(() => {
    setLoginCallbackReady(false);
  }, []);

  const clearSignupCallbackReady = useCallback(() => {
    setSignupCallbackReady(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    function handleCallbackAction(
      event: AuthChangeEvent | 'INITIAL_LOAD',
      authenticatedUser: User | null,
    ) {
      if (!authenticatedUser) return;

      const isInitialCallback =
        event === 'INITIAL_LOAD' &&
        INITIAL_URL_AUTH.hasAuthTokens &&
        !consumedInitialCallbackRef.current;

      const isConfirmedEvent =
        event === 'SIGNED_IN' ||
        event === 'USER_UPDATED' ||
        isInitialCallback;

      if (!isConfirmedEvent) return;

      const pendingDelete = readPendingAuthMarker(
        PENDING_DELETE_STORAGE_KEY,
        authenticatedUser.id,
      );
      const pendingPassword = readPendingAuthMarker(
        PENDING_PASSWORD_STORAGE_KEY,
        authenticatedUser.id,
      );
      const pendingSignup = readPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);
      const pendingLogin = readPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);

      if (
        INITIAL_URL_AUTH.authAction === 'delete_account' &&
        !consumedInitialCallbackRef.current &&
        (INITIAL_URL_AUTH.hasAuthTokens || event === 'SIGNED_IN')
      ) {
        consumedInitialCallbackRef.current = true;
        setAccountDeleteReady(true);
        try {
          window.localStorage.setItem(
            VERIFIED_DELETE_SIGNAL_KEY,
            String(Date.now()),
          );
        } catch {
          // ignore
        }
        clearPendingAuthMarker(PENDING_DELETE_STORAGE_KEY);
        stripAuthCallbackParamsFromUrl();
        return;
      }

      if (
        INITIAL_URL_AUTH.authAction === 'password_change' &&
        !consumedInitialCallbackRef.current &&
        (INITIAL_URL_AUTH.hasAuthTokens || event === 'SIGNED_IN')
      ) {
        consumedInitialCallbackRef.current = true;
        setPasswordChangeReady(true);
        try {
          window.localStorage.setItem(
            VERIFIED_PASSWORD_SIGNAL_KEY,
            String(Date.now()),
          );
        } catch {
          // ignore
        }
        clearPendingAuthMarker(PENDING_PASSWORD_STORAGE_KEY);
        stripAuthCallbackParamsFromUrl();
        return;
      }

      if (
        (INITIAL_URL_AUTH.authAction === 'email_change' ||
          INITIAL_URL_AUTH.tokenType === 'email_change') &&
        !consumedInitialCallbackRef.current &&
        (INITIAL_URL_AUTH.hasAuthTokens ||
          event === 'USER_UPDATED' ||
          event === 'SIGNED_IN')
      ) {
        consumedInitialCallbackRef.current = true;
        setEmailChangeReady(true);
        stripAuthCallbackParamsFromUrl();
        return;
      }

      if (
        (INITIAL_URL_AUTH.authAction === 'signup' ||
          INITIAL_URL_AUTH.tokenType === 'signup' ||
          (INITIAL_URL_AUTH.pathname === '/signup' &&
            INITIAL_URL_AUTH.hasAuthTokens)) &&
        !consumedInitialCallbackRef.current &&
        (INITIAL_URL_AUTH.hasAuthTokens || event === 'SIGNED_IN')
      ) {
        consumedInitialCallbackRef.current = true;
        setSignupCallbackReady(true);
        stripAuthCallbackParamsFromUrl();
        return;
      }

      if (
        (INITIAL_URL_AUTH.authAction === 'login' ||
          (INITIAL_URL_AUTH.pathname === '/login' &&
            INITIAL_URL_AUTH.hasAuthTokens)) &&
        !consumedInitialCallbackRef.current &&
        (INITIAL_URL_AUTH.hasAuthTokens || event === 'SIGNED_IN')
      ) {
        consumedInitialCallbackRef.current = true;
        setLoginCallbackReady(true);
        stripAuthCallbackParamsFromUrl();
        return;
      }

      if (event === 'SIGNED_IN' && pendingDelete) {
        setAccountDeleteReady(true);
        try {
          window.localStorage.setItem(
            VERIFIED_DELETE_SIGNAL_KEY,
            String(Date.now()),
          );
        } catch {
          // ignore
        }
        clearPendingAuthMarker(PENDING_DELETE_STORAGE_KEY);
        return;
      }

      if (event === 'SIGNED_IN' && pendingPassword) {
        setPasswordChangeReady(true);
        try {
          window.localStorage.setItem(
            VERIFIED_PASSWORD_SIGNAL_KEY,
            String(Date.now()),
          );
        } catch {
          // ignore
        }
        clearPendingAuthMarker(PENDING_PASSWORD_STORAGE_KEY);
        return;
      }

      if (event === 'SIGNED_IN' && pendingSignup) {
        setSignupCallbackReady(true);
        return;
      }

      if (event === 'SIGNED_IN' && pendingLogin) {
        setLoginCallbackReady(true);
        return;
      }

      if (event === 'USER_UPDATED') {
        setEmailChangeReady(true);
      }
    }

    async function loadUser() {
      if (!supabase) {
        setLoading(false);
        return;
      }

      try {
        const { data } = await withTimeout(
          supabase.auth.getUser(),
          AUTH_TIMEOUT_MS,
        );

        if (!cancelled && !authTransitioningRef.current) {
          const loadedUser = data.user || null;
          setUser(loadedUser);
          setAuthError('');
          handleCallbackAction('INITIAL_LOAD', loadedUser);
        }
      } catch (error) {
        if (!cancelled) {
          setUser(null);
          setAuthError(
            getErrorMessage(
              error,
              'Supabaseへの接続に失敗しました。.env の設定を確認してください。',
            ),
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadUser();

    if (!supabase) return undefined;

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
        setAccountDeleteReady(false);
        setPasswordChangeReady(false);
        setEmailChangeReady(false);
        setLoginCallbackReady(false);
        setSignupCallbackReady(false);
      }

      if (authTransitioningRef.current) {
        return;
      }

      const nextUser = session?.user || null;
      setUser(nextUser);
      handleCallbackAction(event, nextUser);
    });

    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      if (!supabase || !user) {
        setProfile(null);
        return;
      }

      try {
        const { data } = await withTimeout(
          supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
          AUTH_TIMEOUT_MS,
        );

        if (!cancelled) setProfile(data || null);
      } catch {
        if (!cancelled) setProfile(null);
      }
    }

    loadProfile();

    return () => {
      cancelled = true;
    };
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      hasSupabaseEnv,
      authError,
      loading,
      profile,
      setProfile,
      user,
      isPasswordRecovery,
      clearPasswordRecovery,
      accountDeleteReady,
      clearAccountDeleteReady,
      passwordChangeReady,
      clearPasswordChangeReady,
      emailChangeReady,
      clearEmailChangeReady,
      loginCallbackReady,
      clearLoginCallbackReady,
      signupCallbackReady,
      clearSignupCallbackReady,
      initialAuthReturnTo: INITIAL_URL_AUTH.returnTo,
      setAuthTransitioning,
    }),
    [
      accountDeleteReady,
      authError,
      clearAccountDeleteReady,
      clearEmailChangeReady,
      clearLoginCallbackReady,
      clearPasswordChangeReady,
      clearPasswordRecovery,
      clearSignupCallbackReady,
      emailChangeReady,
      isPasswordRecovery,
      loading,
      loginCallbackReady,
      passwordChangeReady,
      profile,
      setAuthTransitioning,
      signupCallbackReady,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
