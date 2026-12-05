import { expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';

const userId = '11111111-1111-4111-8111-111111111111';
const user = {
  id: userId,
  email: 'review@example.test',
  aud: 'authenticated',
  role: 'authenticated',
  app_metadata: { provider: 'email' },
  user_metadata: { name: 'Review' },
  created_at: '2026-01-01T00:00:00Z',
};

async function mockLoginApi(page: Page) {
  const state = { waitKey: randomUUID(), confirmKey: '', redirect: '', challenge: '', code: '', proof: '' };
  await page.route('http://127.0.0.1:41749/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const reply = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(data),
    });
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'pkce') {
        const { auth_code, code_verifier } = request.postDataJSON();
        expect(auth_code).toBe(state.code);
        expect(createHash('sha256').update(code_verifier).digest('base64url')).toBe(state.challenge);
      }
      const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
      return reply({
        access_token: 'e30.' + payload + '.YQ', refresh_token: 'test-refresh-token',
        token_type: 'bearer', expires_in: 3600, user,
      });
    }
    if (url.pathname === '/auth/v1/signup') {
      const body = request.postDataJSON();
      expect(body.data.name).toBe('Review');
      expect(body.code_challenge_method).toBe('s256');
      state.challenge = body.code_challenge;
      state.proof = body.data.signup_proof;
      state.redirect = url.searchParams.get('redirect_to')!;
      return reply(user);
    }
    if (url.pathname === '/rest/v1/rpc/claim_signup_handoff') {
      const body = request.postDataJSON();
      expect(body.p_user_id).toBe(user.id);
      state.waitKey = body.p_wait_key;
      state.confirmKey = body.p_confirm_key;
      return reply(createHash('sha256').update(state.waitKey + ':' + state.confirmKey).digest('hex') === state.proof);
    }
    if (url.pathname === '/auth/v1/logout') return reply({});
    if (url.pathname === '/rest/v1/rpc/begin_login_handoff') return reply(state.waitKey);
    if (url.pathname === '/rest/v1/rpc/end_login_handoff') {
      expect(request.postDataJSON().p_wait_key).toBe(state.waitKey);
      state.confirmKey = '';
      state.code = '';
      return reply(null);
    }
    if (url.pathname === '/rest/v1/rpc/prepare_login_email') {
      expect(request.postDataJSON().p_wait_key).toBe(state.waitKey);
      state.confirmKey = randomUUID();
      state.code = '';
      return reply(state.confirmKey);
    }
    if (url.pathname === '/auth/v1/otp') {
      const body = request.postDataJSON();
      expect(body.code_challenge_method).toBe('s256');
      expect(body.create_user).toBe(false);
      state.challenge = body.code_challenge;
      state.redirect = url.searchParams.get('redirect_to')!;
      return reply({});
    }
    if (url.pathname === '/rest/v1/rpc/read_login_handoff') {
      expect(request.postDataJSON().p_wait_key).toBe(state.waitKey);
      return reply(state.code || null);
    }
    if (url.pathname === '/auth/v1/user') return reply(user);
    if (url.pathname === '/rest/v1/routes') return reply([]);
    if (url.pathname === '/rest/v1/profiles') {
      return reply([{ id: userId, name: 'Review', bio: null, avatar_path: null }]);
    }
    throw new Error(`Unexpected API request: ${request.method()} ${url}`);
  });
  return state;
}

async function startLogin(page: Page, returnTo: string) {
  await page.goto('/login?returnTo=' + encodeURIComponent(returnTo));
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill('review-password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('確認リンクを送信しました');
  expect(await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toBeNull();
}

async function openConfirmation(page: Page, state: Awaited<ReturnType<typeof mockLoginApi>>, sameTab = false) {
  const callback = new URL(state.redirect);
  expect(callback.pathname).toBe('/login-confirm.html');
  expect(callback.searchParams.get('attempt')).toBe(state.confirmKey);
  callback.searchParams.set('code', randomUUID());
  const calls: string[] = [];
  await page.route(sameTab ? '**/rest/v1/rpc/confirm_login_email' : 'http://127.0.0.1:41749/**', async (route) => {
    calls.push(new URL(route.request().url()).pathname);
    const body = route.request().postDataJSON();
    expect(body.p_confirm_key).toBe(state.confirmKey);
    state.code = body.p_auth_code;
    await route.fulfill({ json: true });
  });
  await page.goto(callback.href);
  if (sameTab) {
    await expect(page).toHaveURL(/\/faq$/);
    return;
  }
  await expect(page.getByRole('status')).toContainText('メールを確認しました');
  expect(calls).toEqual(['/rest/v1/rpc/confirm_login_email']);
  await expect(page).toHaveURL(/\/login-confirm\.html$/);
}

test('スマホでメールを確認しても、再読み込みした開始端末だけでログインが完了する', async ({ page, browser }) => {
  const state = await mockLoginApi(page);
  await startLogin(page, '/faq');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'メール認証待ち' })).toBeVisible();
  const phone = await browser.newContext({ isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    const mail = await phone.newPage();
    await openConfirmation(mail, state);
    await expect(page).toHaveURL(/\/faq$/);
    expect(await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toBeTruthy();
    expect(await mail.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  } finally {
    await phone.close();
  }
});

for (const isMobile of [false, true]) {
  test((isMobile ? 'スマホ' : 'PC') + 'でログインして同じ端末のメールを開く', async ({ browser }) => {
    const context = await browser.newContext({ isMobile });
    try {
      const origin = await context.newPage();
      const state = await mockLoginApi(origin);
      await startLogin(origin, '/faq');
      const mail = await context.newPage();
      await openConfirmation(mail, state);
      await expect(origin).toHaveURL(/\/faq$/);
    } finally {
      await context.close();
    }
  });
}

test('メールが元のタブで開いた場合もログイン前のページへ戻る', async ({ page }) => {
  const state = await mockLoginApi(page);
  await startLogin(page, '/faq');
  await openConfirmation(page, state, true);
});

test('無効なリンクからセッションを作らない', async ({ page }) => {
  await page.goto('/login-confirm.html#error=access_denied');
  await expect(page.getByRole('status')).toContainText('この確認リンクは無効');
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('入力画面に戻ると確認待ちを取り消す', async ({ page }) => {
  const state = await mockLoginApi(page);
  await startLogin(page, '/faq');
  await page.getByRole('button', { name: '入力画面に戻る' }).click();
  await expect.poll(() => state.confirmKey).toBe('');
  await page.reload();
  await expect(page.locator('#login-password')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('旧形式のメールを開いてもアプリ側のセッションを作らない', async ({ page }) => {
  const requests: string[] = [];
  await page.route('http://127.0.0.1:41749/**', async (route) => {
    requests.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: {} });
  });
  await page.goto('/login?auth_action=login&returnTo=%2F#access_token=old&refresh_token=old&type=magiclink');
  await expect(page.getByRole('status')).toContainText('旧版のログイン画面');
  await expect(page).toHaveURL(/\/login-confirm\.html$/);
  expect(await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toBeNull();
  expect(requests).toEqual([]);
});

test('新規登録したPCでのみ登録が完了し、スマホにはメール確認結果だけが表示される', async ({ page, browser }) => {
  const state = await mockLoginApi(page);
  await page.goto('/signup?returnTo=%2Ffaq');
  await page.locator('#signup-name').fill('Review');
  await page.locator('#signup-email').fill(user.email);
  await page.locator('#signup-password').fill('registration-password');
  await page.locator('#signup-password-confirm').fill('registration-password');
  await page.getByRole('button', { name: '登録する', exact: true }).click();
  await expect(page.getByRole('heading', { name: '新規登録のメール認証待ち' })).toBeVisible();
  await page.reload();
  const phone = await browser.newContext({ isMobile: true });
  try {
    const mail = await phone.newPage();
    await openConfirmation(mail, state);
    await expect(page).toHaveURL(/\/faq$/);
    expect(await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toBeTruthy();
    expect(await mail.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  } finally {
    await phone.close();
  }
});

test('設定で現在のパスワードを確認して変更し、削除は確認後にだけ実行する', async ({ page }) => {
  const state = await mockLoginApi(page);
  await startLogin(page, '/profile');
  state.code = randomUUID();
  await expect(page).toHaveURL(/\/profile$/);

  let changed = false;
  let deleted = false;
  let files = [{ bucket_id: 'profile-icons', name: userId + '/old-avatar.jpg' }];
  let removalFails = true;
  const mailRequests: string[] = [];
  page.on('request', request => {
    if (/\/auth\/v1\/(otp|resend|reauthenticate)/.test(request.url())) mailRequests.push(request.url());
  });
  await page.route('**/auth/v1/token?grant_type=password', async route => {
    if (route.request().postDataJSON().password === 'incorrect-password') {
      await route.fulfill({ status: 400, json: { error: 'invalid_grant' } });
    } else {
      await route.fallback();
    }
  });
  await page.route('**/auth/v1/user', async route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    expect(route.request().postDataJSON()).toMatchObject({ current_password: 'review-password', password: 'new-password' });
    changed = true;
    await route.fulfill({ json: user });
  });
  await page.route('**/rest/v1/rpc/list_my_account_files', route => route.fulfill({ json: files }));
  await page.route('**/storage/v1/object/profile-icons', async route => {
    expect(route.request().postDataJSON().prefixes).toEqual(files.map(file => file.name));
    if (removalFails) return route.fulfill({ status: 403, json: { message: 'Storage unavailable' } });
    await route.fulfill({ json: files });
    files = [];
  });
  await page.route('**/rest/v1/rpc/delete_user', async route => {
    expect(files).toEqual([]);
    deleted = true;
    await route.fulfill({ status: 204 });
  });
  await page.locator('#profile-current-password-input').fill('incorrect-password');
  await page.locator('#profile-password-input').fill('new-password');
  await page.locator('#profile-password-confirm-input').fill('new-password');
  const change = page.getByRole('button', { name: 'パスワードを変更する', exact: true });
  await change.click();
  await expect(page.getByText('現在のパスワードが正しくありません。', { exact: true })).toBeVisible();
  expect(changed).toBe(false);
  await page.locator('#profile-current-password-input').fill('review-password');
  await change.click();
  await expect(page.getByText('パスワードを変更しました。', { exact: true })).toBeVisible();
  expect(changed).toBe(true);

  const open = page.getByRole('button', { name: 'アカウントを削除する', exact: true });
  const dialog = page.getByRole('dialog', { name: 'アカウントを削除してもよいですか？' });
  await open.click();
  await dialog.getByText('キャンセル').click();
  expect(deleted).toBe(false);
  await open.click();
  await dialog.getByRole('button', { name: '削除する' }).click();
  await expect(dialog.getByText('Storage unavailable')).toBeVisible();
  expect(deleted).toBe(false);
  removalFails = false;
  await dialog.getByRole('button', { name: '削除する' }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(deleted).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('sb-127-auth-token'))).toBeNull();
  expect(mailRequests).toEqual([]);
});
