import { expect, test } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { goSeg, goTab, openDataPage, readState, resetApp } from './helpers';

/**
 * AI 教练 E2E。
 *
 * 用真实的假模型服务端跑完整链路：
 * 配置 → 外发确认 → 提问 → 解析 → 校验 → 只读差异。
 * 不用 mock 函数，因为要验证的是 HTTP 契约与界面反馈。
 */

const TOKEN = 'test-key-123';
let srv: ChildProcess | null = null;
let endpoint = '';

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

test.beforeAll(async () => {
  const port = await freePort();
  endpoint = `http://127.0.0.1:${port}/v1/chat/completions`;
  srv = spawn(process.execPath, ['scripts/fake-ai-server.mjs'], {
    env: { ...process.env, PORT: String(port), FAKE_AI_TOKEN: TOKEN },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) break;
    } catch {
      /* 未就绪 */
    }
    if (Date.now() > deadline) throw new Error('假模型服务端未能启动');
    await new Promise((r) => setTimeout(r, 200));
  }
});

test.afterAll(async () => {
  srv?.kill();
});

/** 打开配置面板并填好。 */
async function configure(page: import('@playwright/test').Page, model = 'ok'): Promise<void> {
  await page.getByRole('button', { name: /配置|设置/ }).first().click();
  await page.waitForTimeout(400);

  // 用"自定义"以便填自己的端点
  await page.locator('.seg__item', { hasText: '自定义' }).click();
  await page.waitForTimeout(200);

  const panel = page.locator('.sheet__panel');
  const inputs = panel.locator('input');
  await inputs.nth(0).fill(endpoint);
  await inputs.nth(1).fill(model);
  await inputs.nth(2).fill(TOKEN);
  await panel.getByRole('button', { name: '保存配置' }).click();
  await page.waitForTimeout(400);
  /*
   * 首次保存会进入"外发确认"，必须再点一次确认。
   * 这个辅助函数要覆盖完整流程，否则后续用例都会停在未配置状态——
   * 之前就是漏了这一步，导致 7 个用例连带失败。
   */
  const confirm = page.getByRole('button', { name: '确认并保存' });
  if (await confirm.count()) {
    await confirm.click();
    await page.waitForTimeout(500);
  }
}

const TEST_WEEK = '2026-12-14';
type TestPage = import('@playwright/test').Page;
async function setFixture(page: TestPage, options: { week?: boolean; equipment?: 'gym' | 'minimal' } = {}): Promise<void> {
  await page.evaluate(async ({ week, equipment, weekStart }) => {
    const key = 'lianji.v2.state';
    const state = JSON.parse(localStorage.getItem(key)!) as Record<string, unknown>;
    state.profile = { ...(state.profile as Record<string, unknown>), equipment: equipment ?? 'gym', weeklyTarget: 5 };
    state.weeklyGoal = 5;
    state.demoMode = false;
    state.activeTemplateId = null;
    state.activeTemplateSince = null;
    state.sessions = [];
    state.weights = [];
    state.foods = [];
    state.occurrences = [];
    state.weekGoals = [];
    if (week) {
      state.occurrences = [14, 16, 18, 20].map((day) => ({
        id: 'fixture-occ-' + day, weekStart, scheduledDate: '2026-12-' + day, originalDate: '2026-12-' + day,
        slotId: 'slot-' + day, planVersionId: 'fixture@v1', title: '训练', exerciseIds: ['bb-squat'],
        disposition: 'scheduled',
      }));
      state.weekGoals = [{ id: 'fixture-goal', weekStart, originalPlannedCount: 4, minimumTarget: 4, adjustments: [] }];
    }
    localStorage.setItem(key, JSON.stringify(state));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
  }, { ...options, weekStart: TEST_WEEK });
  await page.reload();
  await expect(page.getByRole('button', { name: '配置模型' })).toBeVisible();
}

test.describe('AI 教练', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-16T02:00:00.000Z'));
    await resetApp(page);
    await goTab(page, '教练');
  });

  test('未配置时说明"不配置也能用"，并给出配置入口', async ({ page }) => {
    const body = await page.locator('.ai').innerText();
    expect(body).toContain('不配置也能记录');
    await expect(page.getByRole('button', { name: '配置模型' })).toBeVisible();
  });

  test('远端明文 http 端点被拒绝，不能进入外发确认', async ({ page }) => {
    await page.getByRole('button', { name: '配置模型' }).click();
    await page.locator('.seg__item', { hasText: '自定义' }).click();
    const panel = page.locator('.sheet__panel');
    const inputs = panel.locator('input');
    await inputs.nth(0).fill('http://api.example.com/v1/chat/completions');
    await inputs.nth(1).fill('ok');
    await inputs.nth(2).fill(TOKEN);
    await panel.getByRole('button', { name: '保存配置' }).click();
    await expect(page.locator('.toast')).toContainText('https://');
    await expect(page.getByRole('button', { name: '确认并保存' })).toHaveCount(0);
  });

  test('清空本机数据后回到教练页，旧对话不会残留在新数据上', async ({ page }) => {
    await setFixture(page);
    const chat = page.locator('.coach-chat').first();
    const input = chat.locator('textarea');
    await expect(input).toBeVisible();
    // 规则引擎不联网：默认来源就是本机规则，能产生一轮真实对话
    await input.fill('周二和周六，自重训练');
    await chat.getByRole('button', { name: '发送消息' }).click();
    await expect(chat.locator('.feed')).toContainText('周二和周六，自重训练');

    await openDataPage(page);
    await page.getByRole('button', { name: '清空本机数据' }).click();
    await page.getByRole('button', { name: '确认清空' }).click();
    await expect(page.locator('.data__count')).toBeVisible();

    await goTab(page, '教练');
    await expect(page.locator('.coach-chat').first().locator('.turn')).toHaveCount(0);
    await expect(page.locator('.coach-chat').first().locator('.intro')).toBeVisible();
  });

  test('首次保存必须确认外发，且说明发给谁', async ({ page }) => {
    await page.getByRole('button', { name: /配置|设置/ }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.seg__item', { hasText: '自定义' }).click();

    const panel = page.locator('.sheet__panel');
    const inputs = panel.locator('input');
    await inputs.nth(0).fill(endpoint);
    await inputs.nth(1).fill('ok');
    await inputs.nth(2).fill(TOKEN);
    await panel.getByRole('button', { name: '保存配置' }).click();
    await page.waitForTimeout(500);

    // 应出现确认区，列出主机名
    const consent = page.locator('.ai__consent');
    await expect(consent).toBeVisible();
    const text = await consent.innerText();
    expect(text).toContain('127.0.0.1');
    expect(text).toContain('不发送姓名');
    // 关键：说清不发送什么
    expect(text).toMatch(/姓名|数据集|口令/);
  });

  test('确认后才保存成功', async ({ page }) => {
    await page.getByRole('button', { name: /配置|设置/ }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.seg__item', { hasText: '自定义' }).click();
    const panel = page.locator('.sheet__panel');
    const inputs = panel.locator('input');
    await inputs.nth(0).fill(endpoint);
    await inputs.nth(1).fill('ok');
    await inputs.nth(2).fill(TOKEN);
    await panel.getByRole('button', { name: '保存配置' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '确认并保存' }).click();
    await page.waitForTimeout(600);

    // 配置后应显示模型名与掩码 Key
    const ai = await page.locator('.ai').innerText();
    expect(ai).toContain('ok');
    expect(ai).toContain('••••');
    // 完整 Key 不能出现在页面上
    expect(ai).not.toContain(TOKEN);
  });

  test('Key 存在独立 localStorage 键，不进 AppState', async ({ page }) => {
    await configure(page);
    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys).toContain('lianji.ai.settings');
    const state = await readState(page);
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  test('已保存的密钥不会出现在编辑框或随服务商、模型和地址迁移', async ({ page }) => {
    await configure(page);
    const saved = await page.evaluate(() => localStorage.getItem('lianji.ai.settings'));
    await page.locator('.ai').getByRole('button', { name: '设置' }).click();
    const panel = page.locator('.sheet__panel');
    const inputs = panel.locator('input');
    const key = inputs.nth(2);
    await expect(key).toHaveValue('');
    await expect(key).toHaveAttribute('placeholder', '留空保留当前密钥');
    await inputs.nth(1).fill('another-local-model');
    await expect(key).toHaveAttribute('placeholder', '重新填写 API Key');
    await key.fill(TOKEN);
    await panel.getByRole('button', { name: '保存配置' }).click();
    await expect(panel.getByRole('button', { name: '确认并保存' })).toBeVisible();
    await inputs.nth(0).fill(endpoint + '/other');
    await expect(key).toHaveValue('');
    await expect(panel.getByRole('button', { name: '确认并保存' })).toHaveCount(0);
    await key.fill(TOKEN);
    await panel.getByRole('button', { name: 'DeepSeek', exact: true }).click();
    await expect(key).toHaveValue('');
    await panel.getByRole('button', { name: '关闭' }).click();
    expect(await page.evaluate(() => localStorage.getItem('lianji.ai.settings'))).toBe(saved);
  });

  test('动作草稿仅供参考，不显示采纳或计划修改入口', async ({ page }) => {
    await configure(page);
    await page.locator('.ai__input').fill('这周深蹲要不要加重量？');
    await page.getByRole('button', { name: '问教练' }).click();
    await page.waitForTimeout(2500);

    const ai = await page.locator('.ai').innerText();
    // 有草稿时不再显示原始 JSON，而是用人类可读的草稿区呈现
    expect(ai).toContain('建议草稿');
    expect(ai).toContain('通过基础校验 · 仅供参考');
    expect(ai).toContain('杠铃深蹲');
    await expect(page.getByRole('button', { name: /采纳|打开周目标手动调整/ })).toHaveCount(0);
    // 不应把原始 JSON 摊给用户
    expect(ai).not.toContain('{"summary"');
  });

  test('越界建议被拒并说明原因', async ({ page }) => {
    await configure(page, 'huge');
    await page.locator('.ai__input').fill('给我一个极限计划');
    await page.getByRole('button', { name: '问教练' }).click();
    await page.waitForTimeout(2500);

    const ai = await page.locator('.ai').innerText();
    expect(ai).toContain('已拒绝');
    expect(ai).toMatch(/999|超出/);
    await expect(page.getByRole('button', { name: /采纳|打开周目标手动调整/ })).toHaveCount(0);
  });

  test('无器械建议被拒（极简装备用户）', async ({ page }) => {
    await setFixture(page, { equipment: 'minimal' });
    await configure(page, 'no-equip');

    await page.locator('.ai__input').fill('推荐腿部动作');
    await page.getByRole('button', { name: '问教练' }).click();
    await page.waitForTimeout(2500);

    const ai = await page.locator('.ai').innerText();
    expect(ai).toContain('已拒绝');
    expect(ai).toContain('超出你当前的器械条件');
    expect(ai).not.toContain('通过基础校验');
  });

  test('普通文字回答不产生草稿', async ({ page }) => {
    await configure(page, 'plain');
    await page.locator('.ai__input').fill('随便说说');
    await page.getByRole('button', { name: '问教练' }).click();
    await page.waitForTimeout(2500);

    const ai = await page.locator('.ai').innerText();
    expect(ai).toContain('多练腿');
    expect(ai).not.toContain('建议草稿');
  });

  test('401 显示 Key 无效且可操作', async ({ page }) => {
    // 用错误 Key
    await page.getByRole('button', { name: /配置|设置/ }).first().click();
    await page.waitForTimeout(400);
    await page.locator('.seg__item', { hasText: '自定义' }).click();
    const panel = page.locator('.sheet__panel');
    const inputs = panel.locator('input');
    await inputs.nth(0).fill(endpoint);
    await inputs.nth(1).fill('ok');
    await inputs.nth(2).fill('wrong-key');
    await panel.getByRole('button', { name: '保存配置' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '确认并保存' }).click();
    await page.waitForTimeout(600);

    await page.locator('.ai__input').fill('测试');
    await page.getByRole('button', { name: '问教练' }).click();
    await page.waitForTimeout(2500);

    const ai = await page.locator('.ai').innerText();
    expect(ai).toMatch(/Key 无效|检查 Key/);
  });

  test('只有周目标也显示真实差异，点击只导航且重新加载后业务数据不变', async ({ page }) => {
    await setFixture(page, { week: true });
    const before = await readState(page);
    await configure(page, 'weekly');
    await page.locator('.ai__input').fill('把本周最低目标降到三次');
    await page.getByRole('button', { name: '问教练' }).click();
    const preview = page.getByTestId('coach-week-preview');
    await expect(preview).toContainText('4 → 3 次');
    await expect(preview).toContainText(TEST_WEEK);
    await expect(preview).toContainText('保留 4 个安排');
    await page.getByRole('button', { name: '打开周目标手动调整' }).click();
    await expect(page.getByRole('button', { name: '调整最低目标' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: '调整最低目标' })).toBeVisible();
    const after = await readState(page);
    expect(after?.weeklyGoal).toBe(5);
    for (const k of ['weekGoals', 'occurrences', 'sessions', 'activeTemplateId']) {
      expect(after?.[k]).toEqual(before?.[k]);
    }
  });

  test('草稿生成后更改计划偏好，回教练页立即标注过时', async ({ page }) => {
    await setFixture(page, { week: true });
    await configure(page, 'weekly');
    await page.locator('.ai__input').fill('把本周最低目标降到三次');
    await page.getByRole('button', { name: '问教练' }).click();
    await expect(page.getByTestId('coach-week-preview')).toBeVisible();
    await goTab(page, '我的');
    await goSeg(page, '设置');
    const goal = page.locator('input[type=number][min="1"][max="7"]').first();
    await goal.fill('6');
    await goal.press('Tab');
    await goTab(page, '教练');
    await expect(page.locator('.ai')).toContainText('建议已过时');
    await expect(page.getByTestId('coach-week-preview')).toHaveCount(0);
  });
});
