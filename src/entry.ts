// Old emails return to /login. Inspect the URL before importing the app:
// constructing its Supabase client can consume a session from the fragment.
const url = new URL(window.location.href);
const fragment = new URLSearchParams(url.hash.slice(1));
const legacyLogin = url.pathname === '/login' && (
  url.searchParams.get('auth_action') === 'login' ||
  (!url.searchParams.has('auth_action') && fragment.get('type') === 'magiclink')
);

if (legacyLogin) {
  window.history.replaceState(null, '', '/login');
  window.location.replace('/login-confirm.html?legacy=1');
} else {
  void import('./main');
}
