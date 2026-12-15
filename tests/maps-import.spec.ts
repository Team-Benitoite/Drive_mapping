import { expect, test, type Page } from '@playwright/test';
import { onRequestPost } from '../functions/api/expand-maps-url';

const shortUrl = 'https://maps.app.goo.gl/ExampleRoute?g_st=ac';
const directions = 'https://www.google.com/maps/dir/';
const start = '〒636-0003+奈良県北葛城郡王寺町久度２丁目+王寺駅';
const goal = '鳥取砂丘、〒689-0105+鳥取県鳥取市福部町湯山';

async function openForm(page: Page) {
  const user = { id: '11111111-1111-4111-8111-111111111111', email: 'test@example.test' };
  await page.addInitScript(user => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'test-access-token', refresh_token: 'test-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, user);
  await page.route('http://127.0.0.1:41749/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path === '/auth/v1/user' ? user : [] });
  });
  await page.goto('/routes/new');
}

async function apply(page: Page, url: string) {
  await page.locator('#route-gmaps-url').fill(url);
  await page.getByRole('button', { name: '使用する（ルート情報を反映）' }).click();
  await expect(page.locator('.gmaps-feedback-box')).toBeVisible();
}

test('Pagesの展開APIはGoogleのリダイレクトを検証し、ルートをそのまま返す', async () => {
  const fetchOriginal = globalThis.fetch;
  const redirect = new URL(directions + start + '/' + goal).href;
  const calls: string[] = [];
  const post = (url: string) => onRequestPost({
    request: new Request('https://example.test/api/expand-maps-url', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }),
    }),
  });
  try {
    globalThis.fetch = async input => {
      calls.push(String(input));
      return Response.redirect(redirect);
    };
    const response = await post(shortUrl);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ expandedUrl: redirect });
    expect((await post('https://example.test/maps')).status).toBe(400);
    expect(calls).toEqual([shortUrl]);
    globalThis.fetch = async () => Response.redirect('https://example.test/maps/dir/a/b');
    expect((await post(shortUrl)).status).toBe(502);
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

test('スマホで共有した短縮URLから経由地を順番に追加し、再読込と再適用に対応する', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openForm(page);
  await page.route('**/api/expand-maps-url', route => {
    expect(route.request().postDataJSON()).toEqual({ url: shortUrl });
    const path = [start, '兵庫県姫路市本町６８+姫路城', '道の駅+あわくらんど、岡山県英田郡西粟倉村影石', goal];
    return route.fulfill({ json: { expandedUrl: directions + path.join('/') + '/@35,135,8z/data=!3e0' } });
  });
  await apply(page, '共有されたルート ' + shortUrl);
  const fields = page.locator('.point-box > input');
  const expected = [
    '王寺駅', '奈良県北葛城郡王寺町久度２丁目', '姫路城', '兵庫県姫路市本町６８',
    '道の駅 あわくらんど', '岡山県英田郡西粟倉村影石', '鳥取砂丘', '鳥取県鳥取市福部町湯山',
  ];
  for (const [i, value] of expected.entries()) await expect(fields.nth(i)).toHaveValue(value);
  await expect(page.locator('#route-address')).toHaveValue(expected[7]);
  await expect(fields.first()).toBeDisabled();
  await page.reload();
  await expect(fields.nth(4)).toHaveValue(expected[4]);
  await apply(page, directions + start + '/' + goal);
  await expect(fields).toHaveCount(4);
  await expect(fields.nth(2)).toHaveValue('鳥取砂丘');
  await page.getByRole('button', { name: '設定しているURLを解除' }).click();
  await expect(fields.first()).toBeEditable();
});

test('Android形式の座標を使用し、地図の中心座標を目的地にしない', async ({ page }) => {
  await openForm(page);
  await page.route('https://nominatim.openstreetmap.org/**', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('lat')).toBe('34.59');
    expect(url.searchParams.get('lon')).toBe('135.7');
    return route.fulfill({ json: { address: { province: '奈良県', town: '王寺町' } } });
  });
  await apply(page, directions + '王寺駅/' + goal + '/@35,136,9z/data=!8m2!3d34.59!4d135.7!8m2!3d35.54!4d134.22');
  await expect(page.locator('.point-box > input').nth(1)).toHaveValue('奈良県王寺町');
});

test('住所が見つからなくても地点名を残し、失敗した短縮URLで入力済みの地点を消さない', async ({ page }) => {
  await openForm(page);
  await page.route('https://nominatim.openstreetmap.org/**', route => route.fulfill({ json: [] }));
  const params = new URLSearchParams({ api: '1', origin: '王寺駅', destination: '鳥取砂丘、鳥取県鳥取市福部町湯山' });
  await apply(page, directions + '?' + params);
  const fields = page.locator('.point-box > input');
  await expect(fields.first()).toHaveValue('王寺駅');
  await expect(fields.nth(1)).toBeEditable();
  await fields.nth(1).fill('奈良県王寺町');
  await page.route('**/api/expand-maps-url', route => route.fulfill({ status: 502, json: { error: '展開失敗' } }));
  await apply(page, shortUrl);
  await expect(page.locator('.gmaps-feedback-box')).toContainText('展開失敗');
  await expect(fields.nth(1)).toHaveValue('奈良県王寺町');
  await expect(fields.nth(2)).toHaveValue('鳥取砂丘');
});
