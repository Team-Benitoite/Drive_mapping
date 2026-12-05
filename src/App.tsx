import { useEffect, useMemo, useState } from 'react';
import Layout from './components/Layout';
import EnvNotice from './components/EnvNotice';
import FavoritesPage from './pages/FavoritesPage';
import FaqPage from './pages/FaqPage';
import FollowListPage from './pages/FollowListPage';
import HomePage from './pages/HomePage';
import LoginPage from './pages/LoginPage';
import LogoutPage from './pages/LogoutPage';
import MyPage from './pages/MyPage';
import ProfileSettingsPage from './pages/ProfileSettingsPage';
import RouteFormPage from './pages/RouteFormPage';
import RouteShowPage from './pages/RouteShowPage';
import RoutesIndexPage from './pages/RoutesIndexPage';
import SignupPage from './pages/SignupPage';
import {
  clearPendingAuthMarker,
  PENDING_LOGIN_STORAGE_KEY,
  PENDING_SIGNUP_STORAGE_KEY,
  readPendingAuthMarker,
  useAuth,
} from './contexts/AuthContext';
import { supabase } from './lib/supabase';
import { navigate, sanitizeReturnPath } from './utils/navigation';

type AppRoute =
  | { name: 'home' }
  | { name: 'signup' }
  | { name: 'login' }
  | { name: 'logout' }
  | { name: 'mypage' }
  | { name: 'profile' }
  | { name: 'following' }
  | { name: 'followers' }
  | { name: 'favorites' }
  | { name: 'faq' }
  | { name: 'routes_index' }
  | { name: 'routes_create' }
  | { name: 'routes_edit'; id: number }
  | { name: 'routes_show'; id: number }
  | { name: 'profile_show'; id: string }
  | { name: 'profile_following'; id: string }
  | { name: 'profile_followers'; id: string }
  | { name: 'not_found' };

function parseRoute(pathname: string): AppRoute {
  if (pathname === '/') return { name: 'home' };
  if (pathname === '/signup') return { name: 'signup' };
  if (pathname === '/login') return { name: 'login' };
  if (pathname === '/logout') return { name: 'logout' };
  if (pathname === '/mypage') return { name: 'mypage' };
  if (pathname === '/profile') return { name: 'profile' };
  if (pathname === '/following') return { name: 'following' };
  if (pathname === '/followers') return { name: 'followers' };
  if (pathname === '/favorites') return { name: 'favorites' };
  if (pathname === '/faq') return { name: 'faq' };
  if (pathname === '/routes') return { name: 'routes_index' };
  if (pathname === '/routes/new') return { name: 'routes_create' };

  const editMatch = pathname.match(/^\/routes\/(\d+)\/edit$/);
  if (editMatch) return { name: 'routes_edit', id: Number(editMatch[1]) };

  const showMatch = pathname.match(/^\/routes\/(\d+)$/);
  if (showMatch) return { name: 'routes_show', id: Number(showMatch[1]) };

  const profileFollowingMatch = pathname.match(
    /^\/profiles\/([0-9a-f-]+)\/following$/i,
  );
  if (profileFollowingMatch) {
    return { name: 'profile_following', id: profileFollowingMatch[1] };
  }

  const profileFollowersMatch = pathname.match(
    /^\/profiles\/([0-9a-f-]+)\/followers$/i,
  );
  if (profileFollowersMatch) {
    return { name: 'profile_followers', id: profileFollowersMatch[1] };
  }

  const profileMatch = pathname.match(/^\/profiles\/([0-9a-f-]+)$/i);
  if (profileMatch) return { name: 'profile_show', id: profileMatch[1] };

  return { name: 'not_found' };
}

export default function App() {
  const [locationKey, setLocationKey] = useState(window.location.href);
  const {
    accountDeleteReady,
    clearLoginCallbackReady,
    clearSignupCallbackReady,
    emailChangeReady,
    hasSupabaseEnv,
    initialAuthReturnTo,
    loginCallbackReady,
    passwordChangeReady,
    signupCallbackReady,
    user,
  } = useAuth();

  useEffect(() => {
    function handlePopState() {
      setLocationKey(window.location.href);
      window.scrollTo({ top: 0 });
    }

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const route = useMemo<AppRoute>(
    () => parseRoute(new URL(locationKey).pathname),
    [locationKey],
  );

  useEffect(() => {
    if (!user) return;
    if (
      (accountDeleteReady || passwordChangeReady || emailChangeReady) &&
      route.name !== 'profile'
    ) {
      navigate('/profile');
      return;
    }

    if (signupCallbackReady && route.name !== 'signup') {
      const pendingSignup = readPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);
      const target = sanitizeReturnPath(
        initialAuthReturnTo ||
          (typeof pendingSignup?.returnTo === 'string'
            ? pendingSignup.returnTo
            : '/'),
        '/',
      );
      const fallbackName =
        (typeof pendingSignup?.name === 'string' && pendingSignup.name.trim()) ||
        (typeof user.user_metadata?.name === 'string' &&
          user.user_metadata.name.trim()) ||
        user.email?.split('@')[0] ||
        'ユーザー';

      clearSignupCallbackReady();
      clearPendingAuthMarker(PENDING_SIGNUP_STORAGE_KEY);

      if (supabase) {
        void supabase
          .from('profiles')
          .upsert({ id: user.id, name: fallbackName })
          .then(() => {
            if (target !== new URL(window.location.href).pathname) {
              navigate(target);
            }
          });
      } else if (target !== new URL(window.location.href).pathname) {
        navigate(target);
      }
      return;
    }

    if (loginCallbackReady && route.name !== 'login') {
      const pendingLogin = readPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);
      const target = sanitizeReturnPath(
        initialAuthReturnTo ||
          (typeof pendingLogin?.returnTo === 'string'
            ? pendingLogin.returnTo
            : '/'),
        '/',
      );
      clearLoginCallbackReady();
      clearPendingAuthMarker(PENDING_LOGIN_STORAGE_KEY);
      if (target !== new URL(window.location.href).pathname) {
        navigate(target);
      }
    }
  }, [
    accountDeleteReady,
    clearLoginCallbackReady,
    clearSignupCallbackReady,
    emailChangeReady,
    initialAuthReturnTo,
    loginCallbackReady,
    passwordChangeReady,
    route.name,
    signupCallbackReady,
    user,
  ]);

  return (
    <Layout showBackToHome={route.name !== 'home'}>
      {!hasSupabaseEnv && <EnvNotice />}
      {route.name === 'home' && <HomePage />}
      {route.name === 'signup' && <SignupPage />}
      {route.name === 'login' && <LoginPage />}
      {route.name === 'logout' && <LogoutPage />}
      {route.name === 'mypage' && <MyPage />}
      {route.name === 'profile' && <ProfileSettingsPage />}
      {route.name === 'following' && <FollowListPage mode="following" />}
      {route.name === 'followers' && <FollowListPage mode="followers" />}
      {route.name === 'profile_show' && <MyPage id={route.id} />}
      {route.name === 'profile_following' && (
        <FollowListPage mode="following" id={route.id} />
      )}
      {route.name === 'profile_followers' && (
        <FollowListPage mode="followers" id={route.id} />
      )}
      {route.name === 'favorites' && <FavoritesPage />}
      {route.name === 'faq' && <FaqPage />}
      {route.name === 'routes_index' && <RoutesIndexPage />}
      {route.name === 'routes_create' && <RouteFormPage mode="create" />}
      {route.name === 'routes_show' && <RouteShowPage id={route.id} />}
      {route.name === 'routes_edit' && (
        <RouteFormPage mode="edit" id={route.id} />
      )}
      {route.name === 'not_found' && (
        <section className="panel">
          <h1>ページが見つかりません</h1>
          <p>URLを確認してください。</p>
        </section>
      )}
    </Layout>
  );
}
