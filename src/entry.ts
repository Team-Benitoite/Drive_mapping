// Old emails return to /login. Inspect the URL before importing the app:
// constructing its Supabase client can consume a session from the fragment.
const url = new URL(window.location.href);
const fragment = new URLSearchParams(url.hash.slice(1));
const legacyLogin = url.pathname === '/login' && (
  url.searchParams.get('auth_action') === 'login' ||
  (!url.searchParams.has('auth_action') && fragment.get('type') === 'magiclink')
);

const legacySignup = (url.pathname === '/signup' && url.searchParams.get('auth_action') === 'signup')
  || (['/', '/signup'].includes(url.pathname) && fragment.get('type') === 'signup');

if (legacyLogin || legacySignup) {
  window.history.replaceState(null, '', url.pathname);
  window.location.replace('/login-confirm.html?legacy=' + (legacySignup ? 'signup' : '1'));
} else {
  // Links issued by older settings screens can still contain an implicit session.
  if (url.pathname === '/profile' && ['password_change', 'delete_account'].includes(url.searchParams.get('auth_action') || '')) {
    window.history.replaceState(null, '', url.pathname);
  }
  void import('./main');
}
