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
import type { User } from '@supabase/supabase-js';
import { hasSupabaseEnv, supabase } from '../lib/supabase';
import type { ProfileSummary } from '../types/models';
import { getErrorMessage } from '../utils/errors';

const initialQuery = new URLSearchParams(window.location.search);
const initialHash = new URLSearchParams(window.location.hash.slice(1));
const callbackType = initialHash.get('type') || initialQuery.get('type');
const emailChangeCallback = callbackType === 'email_change' || initialQuery.get('auth_action') === 'email_change';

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
  emailChangeReady: boolean;
  clearEmailChangeReady: () => void;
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
    () => callbackType === 'recovery',
  );
  const [emailChangeReady, setEmailChangeReady] = useState(false);
  const consumedInitialCallbackRef = useRef(false);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const clearEmailChangeReady = useCallback(() => {
    setEmailChangeReady(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

    function handleCallbackAction(authenticatedUser: User | null) {
      if (authenticatedUser && emailChangeCallback && !consumedInitialCallbackRef.current) {
        consumedInitialCallbackRef.current = true;
        setEmailChangeReady(true);
        stripAuthCallbackParamsFromUrl();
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

        if (!cancelled) {
          const loadedUser = data.user || null;
          setUser(loadedUser);
          setAuthError('');
          handleCallbackAction(loadedUser);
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
        setEmailChangeReady(false);
      }

      const nextUser = session?.user || null;
      setUser(nextUser);
      handleCallbackAction(nextUser);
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
      emailChangeReady,
      clearEmailChangeReady,
    }),
    [
      authError,
      clearEmailChangeReady,
      clearPasswordRecovery,
      emailChangeReady,
      isPasswordRecovery,
      loading,
      profile,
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
