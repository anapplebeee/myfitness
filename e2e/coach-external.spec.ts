import { expect, test, type Page } from '@playwright/test';
import { prepare } from './coach-fixture';
import { expectReady, goTab, readState } from './helpers';

test.use({ serviceWorkers: 'block' });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const endpoint = 'https://api.example.com/v1/chat/completions';
const token = 'SYNTHETIC-ONLY-NO-ACCOUNT';
const draft = {
  kind: 'training', title: '周三力量 · 模拟草稿', text: '模拟回复，不是真实服务。',
  days: [{ weekday: 3, name: '自重基础', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] }],
};

async function mock(page: Page, outputs: unknown[], narrow = false) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const posted: string[] = [], unexpected: string[] = [];
  // Intercept even misconfigured destinations, and never permit a real provider request.
  await page.route('**/*', async route => {
    const req = route.request();
    if (new URL(req.url()).origin === origin) return route.continue();
    if (req.url() !== endpoint || req.method() !== 'POST') {
      unexpected.push(req.method());
      return route.abort();
    }
    const headers = await req.allHeaders();
    if (headers.authorization !== 'Bearer ' + token || headers.cookie || headers.referer) unexpected.push('headers');
    posted.push(req.postData()!);
    const output = outputs.shift();
    if (!output) return route.abort('failed');
    return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': origin },
      json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(output) } }] } });
  });
  await prepare(page, narrow, false, true);
  await button(page, '自定义模型').click();
  await page.getByLabel('API 地址', { exact: true }).fill(endpoint);
  await page.getByLabel('模型名称', { exact: true }).fill('synthetic-coach');
  await page.getByLabel('API Key', { exact: true }).fill(token);
  await page.getByLabel('在本机记住地址和模型名称').check();
  await button(page, '核对设置').click();
  await button(page, '保存设置').click();
  await expect(page.locator('.composer:visible')).not.toHaveAttribute('data-mode', 'custom');
  expect(posted).toHaveLength(0);
  return { posted, unexpected };
}

async function prompt(page: Page, text: string) {
  await page.getByRole('textbox', { name: '给教练的消息' }).fill(text);
  await button(page, '发送消息').click();
}
async function inspect(page: Page) {
  const sheet = page.getByRole('dialog', { name: '确认本次发送' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(endpoint);
  await expect(sheet).toContainText('将附带当前 API Key');
  await expect(sheet).not.toContainText(token);
  await expect(sheet).not.toContainText('PRIVATE-FIXTURE');
  await expect(sheet).toHaveAttribute('data-destination', 'external');
  await expect(sheet).toHaveAttribute('data-capability', 'confirm-each-request');
  await sheet.locator('summary').click();
  expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  const raw = (await sheet.locator('code').textContent())!;
  expect(raw).not.toMatch(/heightCm|birthYear|weightGrams|datasetId|2026-12-15|private-f-|private-w|70000|PRIVATE-FIXTURE/);
  await sheet.locator('summary').click();
  return raw;
}
async function capture(page: Page, name: string) {
  const dir = process.env.COACH_EXTERNAL_CAPTURE;
  if (!dir) return;
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled', scale: 'css' });
}

test('自定义训练：取消零请求、授权正文逐字一致、二次确认后仅保存、重启无密钥', async ({ page }) => {
  const { posted, unexpected } = await mock(page, [draft]);
  const before = await readState(page);
  await prompt(page, '上次训练的安排');
  await button(page, '用自定义模型').click();
  await prompt(page, '周三练自重');
  const raw = await inspect(page);
  expect(raw).not.toContain('上次训练的安排');
  await capture(page, '01-consent');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posted).toEqual([]);
  await button(page, '发送消息').click();
  expect(await inspect(page)).toBe(raw);
  await button(page, '仅这次发送').click();
  await expect(page.locator('.proposal:visible')).toContainText(draft.title);
  expect(posted).toEqual([raw]);
  await capture(page, '02-training');
  await prompt(page, '把周三改到周五');
  const changed = await inspect(page);
  expect(JSON.parse(JSON.parse(changed).messages[1].content).context.draft).toEqual([[3, 'pushup', 2, 6, 8, 90]]);
  await button(page, '取消').click();
  await expect(page.locator('.proposal:visible')).toContainText('周三');
  await expect(page.getByLabel('本轮训练约束')).toContainText('周三');
  expect(posted).toEqual([raw]);
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await button(page, '核对并编辑计划').click();
  expect((await readState(page))?.customTemplates).toHaveLength(0);
  await button(page, '保存为新计划').click();
  await expect(page.locator('.proposal:visible')).toContainText('尚未启用');
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  const after = await readState(page);
  expect(after?.customTemplates).toMatchObject([{ title: draft.title, days: [{ slot: 2 }] }]);
  expect(after?.activeTemplateId).toEqual(before?.activeTemplateId);
  expect(after?.sessions).toEqual(before?.sessions);
  expect(await page.evaluate(key => JSON.stringify([localStorage, sessionStorage]).includes(key), token)).toBe(false);
  await button(page, '自定义模型').click();
  await expect(button(page, '清除密钥')).toHaveCount(0);
  expect(unexpected).toEqual([]);
  expect(posted).toHaveLength(1);
});

test('自定义饮食与复盘：拒绝越权、仅蛋白、四餐预览、复盘逐次授权且不改日记', async ({ page }) => {
  const { posted, unexpected } = await mock(page, [
    { kind: 'nutrition', basis: 'formula', text: '错误的扩大范围' },
    { kind: 'nutrition', basis: 'protein', text: '模拟：保留原热量' },
    { kind: 'review', action: 'check-portions' },
  ], true);
  const before = await readState(page);
  await button(page, '饮食目标').click();
  await button(page, '用自定义模型').click();
  await prompt(page, '只调整蛋白目标');
  const first = await inspect(page);
  expect(first).not.toMatch(/recordedKcal|targetKcal/);
  expect(first).toContain('recordedProteinG');
  await button(page, '仅这次发送').click();
  await expect(page.getByRole('alert')).toContainText('已拦截');
  await expect(button(page, '核对目标差异')).toHaveCount(0);
  expect(posted).toEqual([first]);
  await button(page, '发送消息').click();
  const second = await inspect(page);
  await button(page, '仅这次发送').click();
  await button(page, '核对目标差异').click();
  await expect(button(page, '确认更新目标')).toHaveCount(0);
  await page.getByRole('checkbox', { name: /我已成年/ }).check();
  await expect(page.locator('.meal-preview .meal')).toHaveCount(4);
  await capture(page, '03-meals');
  expect((await readState(page))?.targetProtein).toEqual(before?.targetProtein);
  await button(page, '确认更新目标').click();
  await expect(page.locator('.proposal:visible')).toContainText('已更新每日目标');
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  await page.getByRole('group', { name: '饮食复盘周期' }).getByRole('button', { name: '每天' }).click();
  await button(page, '用自定义模型复盘').click();
  const review = await inspect(page);
  const input = JSON.parse(JSON.parse(review).messages[1].content);
  expect(input.context.facts).toMatchObject({ entries: 1, recordedKcal: 480, recordedProteinG: 24, planPlaceholders: 1 });
  expect(posted).toEqual([first, second]);
  await button(page, '仅这次发送').click();
  await expect(page.locator('.recaps')).toContainText('自定义 AI 选择的建议');
  await expect(page.getByLabel('本机前后期对照')).toContainText('715');
  expect(review).not.toContain('715');
  await capture(page, '04-recap');
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  await page.locator('.desk-nav button', { hasText: '复盘' }).click();
  await expect(page.locator('.recaps')).toContainText('自定义 AI 选择的建议');
  const after = await readState(page);
  expect(after?.targetKcal).toEqual(before?.targetKcal);
  expect(after?.targetProtein).not.toEqual(before?.targetProtein);
  expect(after?.foods).toEqual(before?.foods);
  expect(posted).toEqual([first, second, review]);
  expect(unexpected).toEqual([]);
});

test('另一页面更新了持久化版本：授权按钮仍在也不能把旧内容发出去', async ({ page }) => {
  const { posted, unexpected } = await mock(page, [draft]);
  await button(page, '用自定义模型').click();
  await prompt(page, '周三练自重');
  await inspect(page);
  await page.evaluate(() => {
    const key = 'lianji.v2.state';
    const disk = JSON.parse(localStorage.getItem(key)!);
    disk.__persistedAt = Number.MAX_SAFE_INTEGER - 1;
    disk.targetProtein = 120;
    localStorage.setItem(key, JSON.stringify(disk));
  });
  await button(page, '仅这次发送').click();
  await expect(page.getByRole('alert')).toContainText('已改变');
  await expect(button(page, '核对并编辑计划')).toHaveCount(0);
  expect(posted).toEqual([]);
  expect(unexpected).toEqual([]);
});

test('离线或服务商失败：保留问题，无自动重试或悄悄降级；可主动选本机规则', async ({ page }) => {
  const { posted, unexpected } = await mock(page, []);
  await button(page, '用自定义模型').click();
  await prompt(page, '周三练自重');
  const raw = await inspect(page);
  await button(page, '仅这次发送').click();
  await expect(page.getByRole('alert')).toContainText('未自动重试');
  await expect(page.getByRole('textbox', { name: '给教练的消息' })).toHaveValue('周三练自重');
  await expect(button(page, '核对并编辑计划')).toHaveCount(0);
  await button(page, '改用本机规则').click();
  await button(page, '发送消息').click();
  await expect(page.locator('.proposal:visible')).toContainText('周三');
  expect(posted).toEqual([raw]);
  expect(unexpected).toEqual([]);
});
