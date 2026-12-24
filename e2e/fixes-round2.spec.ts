import { expect, test } from '@playwright/test';
import type { Session } from '../src/domain/types';
import { edgeSwipeBack, goSeg, goTab, readState, resetApp } from './helpers';

/**
 * 本轮用户反馈的回归用例。
 *
 * 这四条都曾经"看起来能用、实际状态错乱"，必须用真实点击锁住：
 * 1. 打开面板后按返回，应该关面板而不是换页面
 * 2. 鸡蛋这类食物按个数记录
 * 3. 周目标能看整月
 * 4. 练完之后周目标立刻 +1，且同一天不能重复开练
 */
test.describe('返回键与浮层', () => {
  test('返回键先关面板，路由不变', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '周目标');
    await expect(page.locator('.week')).toBeVisible();

    await page.locator('.week .day').first().click();
    await expect(page.locator('.sheet')).toBeVisible();

    const before = await page.evaluate(() => location.hash);
    await page.evaluate(() => history.back());

    await expect(page.locator('.sheet')).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe(before);
    await expect(page.locator('.week')).toBeVisible();
  });

  test('两层浮层时，返回只关最上层', async ({ page }) => {
    await resetApp(page);
    // 会话详情是全屏浮层，点某一组会再叠一层编辑面板
    await goTab(page, '训练');
    await page.locator('.seg__item', { hasText: '历史' }).click();
    await page.locator('.history__btn').first().click();
    await expect(page.locator('.detail')).toBeVisible();

    await page.locator('.detail .set').first().click();
    await expect(page.locator('.sheet')).toBeVisible();

    await page.evaluate(() => history.back());
    // 编辑面板关掉，详情仍在
    await expect(page.locator('.sheet')).toHaveCount(0);
    await expect(page.locator('.detail')).toBeVisible();

    // 再返回一次才退出详情
    await page.evaluate(() => history.back());
    await expect(page.locator('.detail')).toHaveCount(0);
  });

  test('链式跨模块跳转连续返回逐级回到来源，不在两个页面间打乒乓，也不污染浏览器历史', async ({ page }) => {
    await resetApp(page);
    // 我的 → 教练 → 训练（历史）
    await goTab(page, '我的');
    await page.locator('.me-link', { hasText: '教练' }).click();
    await expect(page.locator('.coach')).toBeVisible();
    await page.locator('.coach__hero-tap').click();
    await expect(page.locator('.coach')).toHaveCount(0);
    await expect(page.locator('.train')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('#train');

    // 第一次返回：训练 → 教练
    await edgeSwipeBack(page);
    await expect(page.locator('.coach')).toBeVisible({ timeout: 5_000 });
    expect(await page.evaluate(() => location.hash)).toBe('#coach');

    // 第二次返回：教练 → 我的（旧实现会跳回训练，来回打乒乓）
    await edgeSwipeBack(page);
    await expect(page.locator('.me')).toBeVisible({ timeout: 5_000 });
    expect(await page.evaluate(() => location.hash)).toBe('#me');

    // 浏览器后退真正回到进入「我的」之前的今日页，而不是刚离开的教练/训练
    await page.goBack();
    await expect(page.locator('.today')).toBeVisible({ timeout: 5_000 });
  });

  test('从今日进入周目标后边缘返回，回到今日并归还周卡焦点', async ({ page }) => {
    await resetApp(page);
    const weekly = page.getByRole('button', { name: '查看周目标' });
    await weekly.click();
    await expect(page.getByRole('heading', { name: '周目标', exact: true })).toBeVisible();
    await edgeSwipeBack(page);
    await expect(page.locator('.today')).toBeVisible({ timeout: 5_000 });
    await expect(weekly).toBeFocused();
  });
});

test.describe('饮食按个数', () => {
  test('鸡蛋按个记录，标签写清个数与克数', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '饮食');

    await page.locator('.meal .btn', { hasText: '添加' }).first().click();
    await page.locator('.add__item', { hasText: '鸡蛋' }).first().click();

    await expect(page.locator('.unitseg')).toBeVisible();
    await expect(page.locator('.unitseg .seg__item').first()).toHaveText('按个');

    // 默认 1 个 → 点 + 变成 2 个
    await page.locator('.confirm__amount .icon-btn').last().click();
    await expect(page.locator('.confirm__hint')).toContainText('2个 ≈ 100g');

    await page.getByRole('button', { name: '记录' }).click();
    await expect(page.locator('.meal__item .h3', { hasText: '鸡蛋 2个（100g）' })).toBeVisible();
  });

  test('可以切回按克录入', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '饮食');
    await page.locator('.meal .btn', { hasText: '添加' }).first().click();
    await page.locator('.add__item', { hasText: '鸡蛋' }).first().click();

    await page.locator('.unitseg .seg__item', { hasText: '按克' }).click();
    await expect(page.locator('.confirm__amount .small')).toHaveText('g');
    await expect(page.locator('.confirm__hint')).toHaveCount(0);
  });
});

test.describe('月历', () => {
  test('训练历史里有整月日历', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '训练');
    await goSeg(page, '历史');

    await expect(page.locator('.mcal')).toBeVisible();
    const cells = await page.locator('.mcal__cell').count();
    expect(cells % 7).toBe(0);
    expect(cells).toBeGreaterThanOrEqual(28);

    // 点某天：有记录打开详情，有排期/未完成打开日程弹层，其余给出提示（都不应该无反应）
    await page.locator('.mcal__cell').nth(10).click();
    await page.waitForTimeout(400);
    const opened = await page.locator('.detail, [role="dialog"]').count();
    const toast = await page.locator('.toast').count();
    expect(opened + toast).toBeGreaterThan(0);
  });
});

test.describe('训练完成与周目标联动', () => {
  test('结束训练后周目标 +1，当天不能重复开练', async ({ page }) => {
    await resetApp(page);

    await goTab(page, '周目标');
    const beforeText = (await page.locator('.goalcard__value').innerText()).replace(/\s/g, '');
    const before = Number(beforeText.split('/')[0]);
    expect(Number.isFinite(before)).toBe(true);

    // 从"今天"的那张训练日卡片开始，保证会话绑定到今天的计划项
    await goTab(page, '训练');
    const todayCard = page.locator('.day', { has: page.locator('.chip', { hasText: '今天' }) });
    test.skip((await todayCard.count()) === 0, '今天没有计划项（休息日），跳过联动用例');
    await todayCard.first().click();

    const inputs = page.locator('.set:not(.set--warmup) .set__input');
    await expect(inputs.first()).toBeVisible({ timeout: 10_000 });
    await inputs.first().fill('100');
    await page.locator('.set:not(.set--warmup) .set__input').nth(1).fill('5');
    await page.locator('.set:not(.set--warmup) .set__check').first().click();
    await page.waitForTimeout(500);

    await page.locator('.live__finish').click();
    /*
     * 只完成 1 组属于"部分完成"，按新契约默认不勾"计入周目标"。
     * 这条用例验证的是"用户显式确认后周目标 +1"，所以这里主动勾上；
     * 默认不勾的行为由同文件的"部分完成"用例单独覆盖。
     */
    const credit = page.locator('.credit__box');
    if (!(await credit.isChecked())) await credit.check();
    await expect(credit).toBeChecked();
    await page.getByRole('button', { name: '确认结束' }).click();
    await page.waitForTimeout(800);

    // 训练页当天卡片变成已完成
    await goTab(page, '训练');
    const doneCard = page.locator('.day', { has: page.locator('.chip', { hasText: '已完成' }) });
    await expect(doneCard.first()).toBeVisible();

    // 周目标确实 +1
    await goTab(page, '周目标');
    const afterText = (await page.locator('.goalcard__value').innerText()).replace(/\s/g, '');
    const after = Number(afterText.split('/')[0]);
    expect(after).toBe(before + 1);

    // 再点已完成的那张卡，打开的是记录，而不是又开一场
    await goTab(page, '训练');
    await doneCard.first().click();
    await expect(page.locator('.detail')).toBeVisible();
    await expect(page.locator('.live')).toHaveCount(0);
    // 记录里能看到"已计入"以及对应的计划项
    await expect(page.locator('.creditcard')).toContainText('已计入');
  });
});

/**
 * 第二轮 PM 评审（2026-10-27）的 P0 回归。
 */
test.describe('记录可信度', () => {
  test('补录后立刻能在历史里看到', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-16T12:00:00+08:00'));
    await resetApp(page);
    await goTab(page, '训练');
    await goSeg(page, '历史');

    const beforeText = await page.locator('.history__summary .stat__value').first().innerText();
    const before = Number(beforeText.replace(/[^\d]/g, ''));

    await page.getByRole('button', { name: '补记训练' }).click();
    await expect(page.locator('.sheet')).toBeVisible();
    await page.locator('.sheet input[type=date]').fill('2026-10-25');
    await page.locator('.sheet input[placeholder="3"]').fill('3');
    await page.locator('.sheet input[placeholder="8"]').fill('8');
    await page.locator('.sheet input[placeholder="选填"]').fill('60');
    await page.locator('.sheet .pick-grid .chip', { hasText: '杠铃深蹲' }).first().click();
    await page.getByRole('button', { name: '保存补录' }).click();
    await expect(page.locator('.sheet')).toHaveCount(0);
    await expect.poll(async () => {
      const sessions = (await readState(page))?.sessions as Session[];
      const matches = sessions.filter((s) => s.backfilledAt && s.businessDate === '2026-10-25');
      return matches.map((s) => s.exercises[0]);
    }).toEqual([expect.objectContaining({
      exerciseId: 'bb-squat',
      sets: Array(3).fill(expect.objectContaining({ status: 'completed', loadGrams: 60000, reps: 8 })),
    })]);
    const afterText = await page.locator('.history__summary .stat__value').first().innerText();
    const after = Number(afterText.replace(/[^\d]/g, ''));
    expect(after).toBe(before + 1);
    const rows = page.locator('.history__btn');
    await expect(rows.first()).toContainText('刚补录');
    await expect(rows.first()).toContainText('1440 kg');
    // 本次查看置顶，退出后回归日期顺序；加载后不能丢失或重复。
    await goSeg(page, '计划');
    await goSeg(page, '历史');
    await expect(rows.first()).not.toContainText('补录');
    while (await page.locator('.history__more').count()) {
      const previous = await rows.count();
      await page.locator('.history__more').click();
      await expect.poll(() => rows.count()).toBeGreaterThan(previous);
    }
    await expect(rows).toHaveCount(after);
    await expect(rows.filter({ hasText: '补录' })).toHaveCount(1);
  });

  test('只完成少量组不算练完，且默认不计入周目标', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '周目标');
    const beforeText = (await page.locator('.goalcard__value').innerText()).replace(/\s/g, '');
    const before = Number(beforeText.split('/')[0]);

    await goTab(page, '训练');
    const todayCard = page.locator('.day', { has: page.locator('.chip', { hasText: '今天' }) });
    test.skip((await todayCard.count()) === 0, '今天没有计划项（休息日），跳过联动用例');
    await todayCard.first().click();
    await page.waitForTimeout(1200);

    // 只完成一组
    await page.locator('.set:not(.set--warmup) .set__input').first().fill('100');
    await page.locator('.set:not(.set--warmup) .set__input').nth(1).fill('5');
    await page.locator('.set:not(.set--warmup) .set__check').first().click();
    await page.waitForTimeout(600);

    await page.locator('.live__finish').click();
    await page.waitForTimeout(600);
    // 部分完成：默认不勾"计入周目标"
    await expect(page.locator('.credit__box')).not.toBeChecked();
    await expect(page.locator('.sheet__panel')).toContainText('默认不计入周目标');
    await page.getByRole('button', { name: '确认结束' }).click();
    await page.waitForTimeout(1200);

    await goTab(page, '今日');
    await expect(page.locator('.hero__eyebrow')).toContainText('部分完成');
    await expect(page.getByTestId('hero-work-sets')).toContainText(/1\/\d+ 组/);
    await expect(page.getByTestId('today-hero-primary')).toContainText('继续这场');

    await goTab(page, '周目标');
    const afterText = (await page.locator('.goalcard__value').innerText()).replace(/\s/g, '');
    expect(Number(afterText.split('/')[0])).toBe(before);
  });

  test('放弃训练需要二次确认', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '训练');
    const todayCard = page.locator('.day', { has: page.locator('.chip', { hasText: '今天' }) });
    test.skip((await todayCard.count()) === 0, '今天没有计划项（休息日），跳过联动用例');
    await todayCard.first().click();
    await page.waitForTimeout(1200);

    // 放弃被收进「更多操作」，不再是一级按钮
    await page.getByRole('button', { name: '更多操作' }).click();
    await page.getByRole('button', { name: '放弃这场训练' }).click();
    // 「更多」与「放弃确认」两个面板在动画期间会同时存在，按文案限定
    await expect(page.locator('.sheet__panel').filter({ hasText: '丢掉这场训练' })).toBeVisible();
    await page.getByRole('button', { name: '继续练' }).click();
    await page.waitForTimeout(400);
    // 仍在训练页，没有丢
    await expect(page.locator('.live')).toBeVisible();

    await page.getByRole('button', { name: '更多操作' }).click();
    await page.getByRole('button', { name: '放弃这场训练' }).click();
    await page.getByRole('button', { name: '确认放弃' }).click();
    await page.waitForTimeout(800);
    await expect(page.locator('.live')).toHaveCount(0);
  });
});
