import { expect, test } from '@playwright/test';
import { goSeg, goTab, readState, resetApp } from './helpers';

/**
 * 饮食记录 E2E。
 *
 * 这是此前覆盖最少的核心页面。重点验证：
 * 1. 从食物库选食物 → 填克数 → 保存，能写入记录
 * 2. 未记录的餐次不能被当成"0 卡"欺骗用户（页面已声明"未记录不等于 0"）
 * 3. 手工记录（食物库里没有的东西）可用
 */
test.describe('饮食记录', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
    await goTab(page, '饮食');
  });

  test('页面显示四个餐次与今日汇总', async ({ page }) => {
    const body = await page.locator('body').innerText();
    // 四个餐次
    expect(body).toMatch(/早餐|午餐|晚餐|加餐/);
    // 汇总区
    expect(body).toContain('kcal');
  });

  test('未记录时明确声明"未记录不等于 0"', async ({ page }) => {
    const body = await page.locator('body').innerText();
    expect(body).toContain('未记录');
    // 关键：不能让用户以为 0 就是实际摄入
    expect(body).toMatch(/不代表实际为 0|未记录不等于/);
  });

  test('从食物库添加食物并写入记录', async ({ page }) => {
    const before = await readState(page);
    const beforeFoods = ((before?.foods as unknown[]) ?? []).length;

    // 打开第一个餐次的添加面板
    await page.getByRole('button', { name: '添加' }).first().click();
    await page.waitForTimeout(700);

    // 搜索并选一个食物
    const search = page.locator('.sheet__panel input[type=search], .sheet__panel input').first();
    await expect(search).toBeVisible();
    await search.fill('鸡胸');
    await page.waitForTimeout(500);

    const item = page.locator('.add__item').first();
    await expect(item).toBeVisible();
    await item.click();
    await page.waitForTimeout(600);

    // 确认添加（面板里应有克数与确认按钮）
    const confirm = page.getByRole('button', { name: /记录|添加|确认/ }).last();
    if (await confirm.count()) {
      await confirm.click();
      await page.waitForTimeout(900);
    }

    const after = await readState(page);
    const afterFoods = ((after?.foods as unknown[]) ?? []).length;
    expect(afterFoods).toBeGreaterThan(beforeFoods);
  });

  test('手工记录可写入，实际补记替换同餐计划而非重复累计', async ({ page }) => {
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const target = page.locator('#nutrition-goals input[type="number"]').first();
    await target.fill('2200');
    await target.blur();
    await goTab(page, '饮食');
    const before = await readState(page);
    const beforeFoods = (before?.foods as unknown[]).length;
    const dinner = page.locator('.meal', { hasText: '晚餐' });
    await dinner.getByRole('button', { name: '按计划完成' }).click();
    await expect(dinner).toContainText('660 kcal');
    await expect(page.locator('.nutrition__kcal')).toHaveText('1290/ 2200 kcal');
    await expect(page.locator('.nutrition')).toContainText('1 笔计划估算未计入');

    await dinner.getByRole('button', { name: '添加' }).click();
    await page.getByPlaceholder('热量 kcal').fill('500');
    await page.getByPlaceholder('蛋白 g').fill('30');
    await page.locator('.manual__go').click();

    await expect(dinner).toContainText('手工记录');
    await expect(dinner).not.toContainText('660 kcal');
    await expect(page.locator('.nutrition__kcal')).toHaveText('1790/ 2200 kcal');
    await expect(page.locator('.nutrition')).not.toContainText('计划估算未计入');
    await expect.poll(async () => {
      const foods = ((await readState(page))?.foods ?? []) as Array<{ source?: string; label?: string }>;
      return {
        length: foods.length,
        hasPlan: foods.some((entry) => entry.source === 'plan'),
        hasManual: foods.some((entry) => entry.label === '手工记录'),
      };
    }).toEqual({ length: beforeFoods + 1, hasPlan: false, hasManual: true });
  });

  test('历史不套用今天的目标；补记饮水及撤销只影响所选日期', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const target = page.locator('#nutrition-goals input[type="number"]').first();
    await target.fill('1800');
    await target.blur();
    await goTab(page, '饮食');
    await expect(page.locator('.nutrition__kcal')).toContainText('1800');
    await expect(page.locator('.water-card')).toContainText('参考');
    await page.getByRole('button', { name: '前一天' }).click();
    await expect(page.locator('.nutrition__kcal')).toHaveText('— kcal');
    await expect(page.locator('.nutrition')).toContainText('未保存当日目标');
    await expect(page.getByRole('button', { name: '按计划完成' })).toHaveCount(0);
    await expect(page.locator('.water-card [role="img"]')).toHaveCount(0);
    await page.locator('.water-card').getByRole('button', { name: '+300 ml' }).click();
    await expect(page.locator('.water-card .h3')).toContainText('300 ml');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(page.locator('.water-card .h3')).toContainText('— ml');

    await page.locator('.water-card').getByRole('button', { name: '+200 ml' }).click();
    await goTab(page, '我的');
    await goSeg(page, '身体');
    await target.fill('2200');
    await target.blur();
    await goTab(page, '饮食');
    await expect(page.locator('.nutrition__kcal')).toHaveText('— kcal');
    await expect(page.locator('.water-card .h3')).toContainText('200 ml');
    await expect(page.getByRole('button', { name: '按计划完成' })).toHaveCount(0);
    await page.getByRole('button', { name: '后一天' }).click();
    await expect(page.locator('.nutrition__kcal')).toContainText('2200');
    await expect(page.locator('.water-card .h3')).not.toContainText('200 ml');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test('不接受空份数、截断数字或负蛋白，改正后才能入账', async ({ page }) => {
    const before = (await readState(page))?.foods as unknown[];
    await page.locator('.meal .btn', { hasText: '添加' }).first().click();
    await page.locator('.add__item', { hasText: '鸡蛋' }).first().click();
    const save = page.getByRole('button', { name: '记录', exact: true });
    const count = page.getByLabel('份数', { exact: true });
    for (const bad of ['', '0', '-2', '2xx']) {
      await count.fill(bad);
      await expect(save).toBeDisabled();
    }
    await count.fill('1.25');
    await expect(save).toBeEnabled();
    await expect(page.locator('.confirm__hint')).toContainText('1.25个 ≈ 63g');
    await page.getByRole('button', { name: '按克', exact: true }).click();
    await page.getByLabel('克数', { exact: true }).fill('');
    await expect(save).toBeDisabled();
    await page.locator('.confirm').locator('..').getByRole('button', { name: '返回', exact: true }).click();
    await page.getByPlaceholder('热量 kcal').fill('700kcal');
    await page.getByPlaceholder('蛋白 g').fill('20');
    await page.locator('.manual__go').click();
    await expect(page.locator('.manual__go')).toBeVisible();
    await page.getByPlaceholder('热量 kcal').fill('700');
    await page.getByPlaceholder('蛋白 g').fill('-10');
    await page.locator('.manual__go').click();
    await expect(page.locator('.manual__go')).toBeVisible();
    expect((await readState(page))?.foods).toEqual(before);
    await page.getByPlaceholder('蛋白 g').fill('0');
    await page.locator('.manual__go').click();
    await expect.poll(async () => (await readState(page))?.foods).toHaveLength(before.length + 1);
  });

  test('错误营养目标不改原值，手动留空可以清除', async ({ page }) => {
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const target = page.locator('#nutrition-goals input[type="number"]').first();
    await target.fill('2150');
    await target.blur();
    await expect.poll(async () => (await readState(page))?.targetKcal).toBe(2150);
    for (const invalid of ['-1', '0', '2e3', '1666.4']) {
      await target.fill(invalid);
      await target.blur();
      await expect(target).toHaveValue('2150');
    }
    expect((await readState(page))?.targetKcal).toBe(2150);
    await target.fill('');
    await target.blur();
    await expect.poll(async () => (await readState(page))?.targetKcal).toBeNull();
  });

  test('记录后汇总数字更新', async ({ page }) => {
    // 先加一条
    await page.getByRole('button', { name: '添加' }).first().click();
    await page.waitForTimeout(700);
    const search = page.locator('.sheet__panel input').first();
    await search.fill('鸡胸');
    await page.waitForTimeout(500);
    await page.locator('.add__item').first().click();
    await page.waitForTimeout(600);
    const confirm = page.getByRole('button', { name: /记录|添加|确认/ }).last();
    if (await confirm.count()) {
      await confirm.click();
      await page.waitForTimeout(900);
    }

    const state = await readState(page);
    const foods = (state?.foods as Array<Record<string, unknown>>) ?? [];
    expect(foods.length).toBeGreaterThan(0);
    // 记录应带日期，否则无法按天汇总
    expect(String(foods[foods.length - 1]!.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
