import { expect, test } from '@playwright/test';
import { expectReady, goSeg, goTab, readState, resetApp } from './helpers';

/**
 * 引导第四步（可选目标）+ 清理缓存。
 */

/**
 * 全新状态。
 *
 * 不能用 resetApp()：它会自动跳过引导，导致看不到引导流程。
 * 这是本项目早已记录的坑，这里必须自己清存储再 reload。
 */
async function freshStart(
  page: import('@playwright/test').Page,
  at?: string,
): Promise<void> {
  // 需要固定业务日期时先装时钟（必须在导航前）
  if (at) await page.clock.install({ time: new Date(at) });
  await page.goto('/');
  await page.evaluate(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(d.name!);
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
          }),
      ),
    );
  });
  await page.reload();
  // 远端给 TabBar 加了 onboarded 条件：全新状态下没有 tabbar，
  // 这里要测引导本身，等引导出现即可（不能用 expectReady）。
  await page.waitForSelector('.onb', { state: 'visible', timeout: 15_000 });
}

test.describe('引导 · 可选目标', () => {
  test.beforeEach(async ({ page }) => {
    await freshStart(page);
  });

  /** 走到第三步。 */
  async function toLastStep(page: import('@playwright/test').Page): Promise<void> {
    await page.getByRole('button', { name: /知道了/ }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '下一步' }).click();
    await page.waitForTimeout(400);
  }

  test('最后一步出现可选目标，且说明可跳过', async ({ page }) => {
    await toLastStep(page);
    const body = await page.locator('.onb').innerText();
    // 最后一步标题已改为「想练成什么样？」，不再是「定个目标」
    expect(body).toMatch(/想练成什么样|目标体重/);
    expect(body).toMatch(/跳过|之后可以|不填也能/);
  });

  test('填体重目标后保存到 goals', async ({ page }) => {
    await toLastStep(page);
    const inputs = page.locator('.onb__optional input');
    await inputs.nth(0).fill('72');
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1200);

    const state = await readState(page);
    const goals = (state?.goals as Array<Record<string, unknown>>) ?? [];
    const bw = goals.find((g) => g.kind === 'bodyweight');
    expect(bw).toBeDefined();
    expect(bw!.targetGrams).toBe(72000);
  });

  test('体重目标以当前最新体重为起点', async ({ page }) => {
    await toLastStep(page);
    await page.locator('.onb__optional input').nth(0).fill('72');
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1200);

    const state = await readState(page);
    const goals = (state?.goals as Array<Record<string, unknown>>) ?? [];
    const bw = goals.find((g) => g.kind === 'bodyweight');
    // 示例数据里有体重记录，起点不应为空
    expect(bw!.startGrams).not.toBeNull();
    expect(Number(bw!.startGrams)).toBeGreaterThan(0);
  });

  test('填力量目标后保存', async ({ page }) => {
    await toLastStep(page);
    const inputs = page.locator('.onb__optional input');
    await inputs.nth(1).fill('100');
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1200);

    const state = await readState(page);
    const goals = (state?.goals as Array<Record<string, unknown>>) ?? [];
    const st = goals.find((g) => g.kind === 'strength');
    expect(st).toBeDefined();
    expect(st!.targetGrams).toBe(100000);
  });

  test('完全跳过也能完成引导', async ({ page }) => {
    await toLastStep(page);
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1200);

    const state = await readState(page);
    expect(state?.onboarded).toBe(true);
    expect(((state?.goals as unknown[]) ?? []).length).toBe(0);
  });

  test('不填目标时不会被写入无效目标', async ({ page }) => {
    await toLastStep(page);
    await page.locator('.onb__optional input').nth(0).fill('0');
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1200);

    const state = await readState(page);
    const goals = (state?.goals as Array<Record<string, unknown>>) ?? [];
    expect(goals.some((g) => g.kind === 'bodyweight')).toBe(false);
  });

  test('非法体重或力量目标阻止完成引导并提示原因，修正后可完成', async ({ page }) => {
    await toLastStep(page);
    const inputs = page.locator('.onb__optional input');
    await inputs.nth(0).fill('30');
    await page.getByRole('button', { name: '开始使用' }).click();
    await expect(page.getByRole('alert')).toContainText('35–250 kg');
    expect(await page.locator('.onb').count()).toBe(1);
    expect((await readState(page))?.onboarded).toBe(false);

    await inputs.nth(0).fill('72');
    await inputs.nth(1).fill('600');
    await page.getByRole('button', { name: '开始使用' }).click();
    await expect(page.getByRole('alert')).toContainText('超出合理范围');
    expect((await readState(page))?.onboarded).toBe(false);

    await inputs.nth(1).fill('100');
    await page.getByRole('button', { name: '开始使用' }).click();
    await expectReady(page);
    const state = await readState(page);
    expect(state?.onboarded).toBe(true);
    expect((state?.goals as Array<Record<string, unknown>>).map((g) => g.kind).sort())
      .toEqual(['bodyweight', 'strength']);
  });

  /*
   * 回归（PM 评审 P0）：选"不保留示例数据"后 occurrences 被清空，
   * 但当时没有重新预建本周计划，周目标页显示"本周没有设定计划 0/0"，
   * 刷新一次才恢复——新用户第一条路径就断在最核心的功能上。
   */
  test('从零开始后本周计划立即存在，不用刷新', async ({ page }) => {
    // 固定到课表适用期内：今天是 12-09（最后一天）时没有未来训练日，
    // 计划自然是空的，那不是"没重建"而是事实。用例要防的是清空后不重建。
    await freshStart(page, '2026-12-03T09:00:00+08:00');
    // 勾选框在第二步（示例说明 → 每周几次），先走一步再取消
    await page.getByRole('button', { name: /知道了/ }).click();
    await page.waitForTimeout(400);
    await page.locator('.onb__choice', { hasText: '从空白开始' }).click();
    await page.getByRole('button', { name: '下一步' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '开始使用' }).click();
    await page.waitForTimeout(1500);

    const state = await readState(page);
    expect(((state?.sessions as unknown[]) ?? []).length).toBe(0);
    expect(((state?.occurrences as unknown[]) ?? []).length).toBeGreaterThan(0);
    expect(((state?.weekGoals as unknown[]) ?? []).length).toBeGreaterThan(0);

    /*
     * 断言"计划已生成"，不绑死当前周。
     *
     * 原来断言本周目标的分母 > 0。这在周末必挂：
     * 模板的训练日都在周一二四五，周六引导时本周剩下的日期是 0，
     * 本周目标自然是 0/0——这是事实，不是缺陷。
     * 用例要验的是"不用刷新就有计划"，所以看任意一周有计划即可。
     */
    const goals = (state?.weekGoals as Array<{ originalPlannedCount?: number }>) ?? [];
    expect(goals.some((g) => (g.originalPlannedCount ?? 0) > 0)).toBe(true);
  });
});

test.describe('清理缓存', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
    await goTab(page, '我的');
    await goSeg(page, '设置');
  });

  test('设置页有清理缓存，并说明不删数据', async ({ page }) => {
    const card = page.locator('.cache');
    await expect(card).toBeVisible();
    const text = await card.innerText();
    expect(text).toMatch(/不会删除/);
    expect(text).toMatch(/训练|记录/);
  });

  test('清理缓存后业务数据仍在', async ({ page }) => {
    const before = await readState(page);
    const beforeCount = ((before?.sessions as unknown[]) ?? []).length;
    expect(beforeCount).toBeGreaterThan(0);

    // 造一个假缓存，确认真的被清
    await page.evaluate(async () => {
      const c = await caches.open('e2e-fake-v1');
      await c.put('/x', new Response('y'));
    });

    await Promise.all([
      page.waitForNavigation({ timeout: 15_000 }).catch(() => null),
      page.getByRole('button', { name: /清理缓存并重新加载/ }).click(),
    ]);
    await page.waitForTimeout(2000);

    const after = await readState(page);
    expect(((after?.sessions as unknown[]) ?? []).length).toBe(beforeCount);
    // 外来缓存应被清空；应用自己的 SW 外壳缓存（myfit-shell-*）会在重载后重建，属预期
    const names = await page.evaluate(async () =>
      (await caches.keys()).filter((k) => !k.startsWith('myfit-shell-')),
    );
    expect(names).toHaveLength(0);
  });

  test('重新加载后带时间戳参数（绕过 HTTP 缓存）', async ({ page }) => {
    await Promise.all([
      page.waitForNavigation({ timeout: 15_000 }).catch(() => null),
      page.getByRole('button', { name: /清理缓存并重新加载/ }).click(),
    ]);
    await page.waitForTimeout(1500);
    expect(page.url()).toContain('_r=');
  });

  test('清理缓存不影响 AI Key', async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem(
        'lianji.ai.settings',
        JSON.stringify({ provider: 'deepseek', endpoint: 'https://x', model: 'm', apiKey: 'sk-keep', egressConfirmed: true, confirmedEndpoint: 'https://x' }),
      );
    });
    await Promise.all([
      page.waitForNavigation({ timeout: 15_000 }).catch(() => null),
      page.getByRole('button', { name: /清理缓存并重新加载/ }).click(),
    ]);
    await page.waitForTimeout(1500);

    const key = await page.evaluate(() => {
      const raw = localStorage.getItem('lianji.ai.settings');
      return raw ? JSON.parse(raw).apiKey : null;
    });
    expect(key).toBe('sk-keep');
  });
});



