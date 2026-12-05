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

export interface AuthContextValue {
  hasSupabaseEnv: boolean;
  authError: string;
  loading: boolean;
  profile: ProfileSummary | null;
  setProfile: Dispatch<SetStateAction<ProfileSummary | null>>;
  user: User | null;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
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

function hasRecoveryParamInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    return (
      hashParams.get('type') === 'recovery' ||
      searchParams.get('type') === 'recovery'
    );
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(() =>
    hasRecoveryParamInUrl(),
  );
  const authTransitioningRef = useRef(false);

  const setAuthTransitioning = useCallback((active: boolean) => {
    authTransitioningRef.current = active;
  }, []);

  const clearPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  useEffect(() => {
    let cancelled = false;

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
          setUser(data.user || null);
          setAuthError('');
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
      }

      if (authTransitioningRef.current) {
        return;
      }

      setUser(session?.user || null);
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
      setAuthTransitioning,
    }),
    [
      authError,
      clearPasswordRecovery,
      isPasswordRecovery,
      loading,
      profile,
      setAuthTransitioning,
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
