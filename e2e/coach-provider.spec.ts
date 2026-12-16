import { expect, test, type Page } from '@playwright/test';
import { expectReady, goTab, resetApp } from './helpers';

const address = 'https://api.example.com/v1';
const model = 'example/coach-v2';
const scratch = 'SYNTHETIC-ONLY-NOT-A-CREDENTIAL';
const config = 'lianji.coach.provider';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const key = (page: Page) => page.getByLabel('API Key', { exact: true });

async function start(page: Page, narrow = false) {
  const unexpected: string[] = [];
  const origin = new URL(test.info().project.use.baseURL!).origin;
  // 地址仅为保留示例域名。任何离开本机的访问、任何接口调用都拦截并判失败。
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === origin &&
        !['xhr', 'fetch', 'ping'].includes(request.resourceType())) return route.continue();
    unexpected.push(request.resourceType());
    return route.abort();
  });
  await page.setViewportSize(narrow ? { width: 320, height: 700 } : { width: 390, height: 844 });
  await resetApp(page);
  if (narrow) {
    await page.evaluate(() => localStorage.setItem('lianji.theme', 'dark'));
    await page.reload();
    await expectReady(page);
  }
  await goTab(page, '教练');
  return unexpected;
}

async function fill(page: Page) {
  await page.getByLabel('API 地址', { exact: true }).fill(address);
  await page.getByLabel('模型名称', { exact: true }).fill(model);
}

async function capture(page: Page, name: string) {
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  const overflow = await sheet.evaluate(el => ({
    width: el.scrollWidth - el.clientWidth, height: el.scrollHeight - el.clientHeight,
  }));
  expect(overflow).toEqual({ width: 0, height: 0 });
  const dir = process.env.BYOK_CAPTURE;
  if (dir) await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled', scale: 'css' });
}

test('仅预览：校验精确接口、本机记忆自选，工作区不交换密钥或发送请求', async ({ page }) => {
  const unexpected = await start(page);
  const logs: string[] = [];
  page.on('console', event => { if (event.text().includes(scratch)) logs.push(event.type()); });
  const dir = process.env.BYOK_CAPTURE;
  if (dir) await page.screenshot({ path: dir + '/provider-entry.png', animations: 'disabled', scale: 'css' });
  await button(page, '自定义模型').click();
  await expect(page.getByText('计划与复盘 · 未连接')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveAttribute('data-destination', 'not-connected');
  await expect(page.getByRole('dialog')).toHaveAttribute('data-capability', 'configuration-only');
  await expect(key(page)).toHaveAttribute('type', 'password');
  await expect(key(page)).toHaveAttribute('autocomplete', 'off');
  await fill(page);
  const remember = page.getByLabel('在本机记住地址和模型名称');
  await expect(remember).not.toBeChecked();
  await remember.check();
  await capture(page, 'provider-address');
  await button(page, '核对设置').click();
  await expect(page.getByText(address + '/chat/completions', { exact: true })).toBeVisible();
  await expect(page.getByText('无。密钥、对话、训练和饮食记录均不会发送。')).toBeVisible();
  await capture(page, 'provider-preview');
  await button(page, '返回修改').click();
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await expect(page.getByRole('dialog')).not.toContainText(scratch);
  await expect(page.locator('#provider-key')).toHaveCount(0);
  await expect(page.getByText(/密钥仅在内存/)).toBeVisible();
  await button(page, '保存设置').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('设置已保存，未连接外部模型')).toBeVisible();
  expect(await page.evaluate(k => JSON.parse(localStorage.getItem(k)!), config)).toEqual({ address, model });
  expect(await page.evaluate(s => JSON.stringify([localStorage, sessionStorage]).includes(s), scratch)).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('lianji.ai.settings'))).toBeNull();
  await button(page, '自定义模型').click();
  await expect(key(page)).toHaveValue('');
  await expect(key(page)).toHaveAttribute('placeholder', '本次已填，留空保留');
  await page.keyboard.press('Escape');
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  await button(page, '自定义模型').click();
  await expect(page.getByLabel('API 地址', { exact: true })).toHaveValue(address);
  await expect(page.getByLabel('模型名称', { exact: true })).toHaveValue(model);
  await expect(key(page)).toHaveAttribute('placeholder', '当前无需填写密钥');
  await button(page, '清除设置').click();
  expect(await page.evaluate(k => localStorage.getItem(k), config)).toBeNull();
  expect(logs).toEqual([]);
  expect(unexpected).toEqual([]);
});

test('窄屏深色：错误可修正；修改地址、模型及离开教练都丢弃密钥', async ({ page }) => {
  const unexpected = await start(page, true);
  await button(page, '自定义模型').click();
  const url = page.getByLabel('API 地址', { exact: true });
  await url.fill('https://api.example.com?key=do-not-persist');
  await button(page, '核对设置').click();
  await expect(page.getByRole('alert')).toContainText('请填 HTTPS');
  await fill(page);
  await capture(page, 'provider-dark');
  await key(page).fill(scratch);
  await url.fill(address + '/chat/completions');
  await expect(key(page)).toHaveValue('');
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await button(page, '保存设置').click();
  expect(await page.evaluate(k => localStorage.getItem(k), config)).toBeNull();
  await button(page, '自定义模型').click();
  await expect(button(page, '清除密钥')).toBeVisible();
  await page.getByLabel('模型名称', { exact: true }).fill('new-model');
  await expect(button(page, '清除密钥')).toHaveCount(0);
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await button(page, '保存设置').click();
  await goTab(page, '今日');
  await goTab(page, '教练');
  await button(page, '自定义模型').click();
  await expect(url).toHaveValue('');
  await expect(key(page)).toHaveAttribute('placeholder', '当前无需填写密钥');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, '自定义模型')).toBeVisible();
  expect(unexpected).toEqual([]);
});

test('存储写入失败不冒充保存，取消记忆后仍可本次使用', async ({ page }) => {
  const unexpected = await start(page);
  await page.evaluate(k => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === k) throw new DOMException('synthetic', 'QuotaExceededError');
      original.call(this, name, value);
    };
  }, config);
  await button(page, '自定义模型').click();
  await fill(page);
  await page.getByLabel('在本机记住地址和模型名称').check();
  await button(page, '核对设置').click();
  await button(page, '保存设置').click();
  await expect(page.getByRole('alert')).toContainText('设置未保存');
  await button(page, '返回修改').click();
  await page.getByLabel('在本机记住地址和模型名称').uncheck();
  await button(page, '核对设置').click();
  await button(page, '保存设置').click();
  await expect(page.getByText('设置已保存，未连接外部模型')).toBeVisible();
  expect(await page.evaluate(k => localStorage.getItem(k), config)).toBeNull();
  expect(unexpected).toEqual([]);
});

test('核对后取消、替换或清除密钥不会把内容留在页面或带到其他目标', async ({ page }) => {
  const unexpected = await start(page);
  await button(page, '自定义模型').click();
  await fill(page);
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await button(page, '关闭自定义模型').click();
  await expect(page.locator('#provider-key')).toHaveCount(0);
  await button(page, '自定义模型').click();
  const id = page.getByLabel('模型名称', { exact: true });
  await expect(id).toHaveValue('');
  await expect(key(page)).toHaveValue('');
  await expect(button(page, '清除密钥')).toHaveCount(0);
  await fill(page);
  await id.fill('wrong-' + scratch);
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await expect(page.getByRole('alert')).toContainText('不能出现在地址或模型名中');
  await id.fill(model);
  await key(page).fill(scratch);
  await button(page, '核对设置').click();
  await button(page, '返回修改').click();
  await button(page, '清除密钥').click();
  await button(page, '核对设置').click();
  await expect(page.getByText(/未填写密钥/)).toBeVisible();
  await button(page, '保存设置').click();
  await button(page, '自定义模型').click();
  await expect(key(page)).toHaveValue('');
  await expect(button(page, '清除密钥')).toHaveCount(0);
  expect(await page.evaluate(s => JSON.stringify([localStorage, sessionStorage]).includes(s), scratch)).toBe(false);
  expect(unexpected).toEqual([]);
});
