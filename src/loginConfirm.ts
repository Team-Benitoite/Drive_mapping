import { createLoginClient } from './lib/loginClient';
import { readLoginAttempt } from './lib/loginAttempt';
import './styles.css';

const params = new URLSearchParams(location.search);
const confirmKey = params.get('attempt');
const code = params.get('code');
history.replaceState(null, '', location.pathname);
const result = document.querySelector<HTMLParagraphElement>('#result')!;
const retry = document.querySelector<HTMLButtonElement>('#retry')!;

async function relayCode(key: string, authCode: string) {
  const client = createLoginClient();
  try {
    return await client.rpc('confirm_login_email', { p_confirm_key: key, p_auth_code: authCode });
  } finally {
    await client.auth.dispose();
  }
}

async function confirm() {
  retry.hidden = true;
  if (params.get('legacy') === 'signup') {
    result.textContent = '登録を始めた端末でログイン画面を開き、登録したメールアドレスとパスワードでログインしてください。';
    return;
  }
  if (params.get('legacy') === '1') {
    result.textContent = '旧版のログイン画面から送信されたメールです。ログインを始めた端末で画面を再読み込みし、もう一度ログインして、新しく届いたメールを開いてください。';
    return;
  }
  if (code && confirmKey) {
    try {
      const { data, error } = await relayCode(confirmKey, code);
      if (error && error.code !== '22P02') throw error;
      if (data) {
        const attempt = readLoginAttempt();
        if (attempt?.confirmKey === confirmKey) {
          // The mail app reused the initiating tab. Restore its waiting screen.
          location.replace('/login?' + new URLSearchParams({ returnTo: attempt.returnTo }));
          return;
        }
        result.textContent = 'メールを確認しました。手続きを始めた端末のタブに戻ってください。この画面は閉じてかまいません。';
        return;
      }
      if (!error) retry.hidden = false;
    } catch {
      result.textContent = '確認結果を送信できませんでした。接続を確認してもう一度お試しください。';
      retry.hidden = false;
      return;
    }
  }
  result.textContent = 'この確認リンクは無効か、期限が切れています。ログインを始めた端末で新しいメールを送信してください。';
}

retry.addEventListener('click', confirm);
void confirm();
