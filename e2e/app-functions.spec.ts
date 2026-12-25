import { expect, test, type Page } from '@playwright/test';
import type { AppState } from '../src/domain/types';
import { completeOnboardingViaUi, goSeg, goTab, resetApp } from './helpers';

const NOW = '2026-12-14T10:00:00+08:00';
const WEEK_START = '2026-12-14';

async function saved(page: Page): Promise<AppState> {
  return page.evaluate(() => new Promise<AppState>((resolve, reject) => {
    const req = indexedDB.open('lianji', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction('state').objectStore('state').get('app');
      get.onerror = () => { db.close(); reject(get.error); };
      get.onsuccess = () => { db.close(); resolve(get.result as AppState); };
    };
  }));
}

function bodyGoalStart(state: AppState): number | null | 'missing' {
  const goal = state.goals[0];
  return goal?.kind === 'bodyweight' ? goal.startGrams : 'missing';
}

async function clearBrowserData(page: Page): Promise<void> {
  await page.evaluate(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    await Promise.all(dbs.map((d) => new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(d.name!);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    })));
  });
}

test.describe('App 功能补充：周计划操作', () => {
  test('计划项支持顺延、豁免、取消和恢复，状态落库且不改原始承诺数', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '周目标');

    const before = await saved(page);
    const goalBefore = before.weekGoals.find((g) => g.weekStart === WEEK_START);
    const target = before.occurrences.find(
      (o) => o.weekStart === WEEK_START && o.disposition === 'scheduled' && o.scheduledDate !== '2026-12-20',
    );
    expect(goalBefore).toBeTruthy();
    expect(target).toBeTruthy();

    const row = () => page.locator('button.item', { hasText: target!.title }).first();
    const savedOccurrence = async () =>
      (await saved(page)).occurrences.find((o) => o.id === target!.id);

    await expect(row()).toBeVisible();
    await row().click();
    await expect(page.locator('.sheet__panel')).toBeVisible();
    await page.locator('.sheet input[type=date]').fill('2026-12-20');
    await page.getByRole('button', { name: '顺延', exact: true }).click();
    await expect(page.locator('.toast', { hasText: '已顺延到' })).toBeVisible();
    await expect.poll(async () => (await savedOccurrence())?.scheduledDate).toBe('2026-12-20');

    await row().click();
    await page.locator('.sheet .act', { hasText: '豁免' }).click();
    await expect(page.locator('.toast', { hasText: '已豁免' })).toBeVisible();
    await expect.poll(async () => (await savedOccurrence())?.disposition).toBe('excused');

    await row().click();
    await page.locator('.sheet .act', { hasText: '恢复' }).click();
    await expect(page.locator('.toast', { hasText: '已恢复安排' })).toBeVisible();
    await expect.poll(async () => (await savedOccurrence())?.disposition).toBe('scheduled');

    await row().click();
    await page.locator('.sheet .act', { hasText: '取消' }).click();
    await expect(page.locator('.toast', { hasText: '已取消这一项' })).toBeVisible();
    await expect.poll(async () => (await savedOccurrence())?.disposition).toBe('cancelled');

    await row().click();
    await page.locator('.sheet .act', { hasText: '恢复' }).click();
    await expect.poll(async () => (await savedOccurrence())?.disposition).toBe('scheduled');

    const after = await saved(page);
    expect(after.weekGoals.find((g) => g.weekStart === WEEK_START)?.originalPlannedCount)
      .toBe(goalBefore!.originalPlannedCount);
    expect(after.occurrences.find((o) => o.id === target!.id)?.scheduledDate).toBe('2026-12-20');

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    expect((await saved(page)).occurrences.find((o) => o.id === target!.id)?.disposition).toBe('scheduled');
  });
});

test.describe('App 功能补充：训练历史删除与恢复', () => {
  test('删除后可从历史页「已删除的训练」找回，详情不可更正日期，恢复后重回历史', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '训练');
    await goSeg(page, '历史');

    const before = await saved(page);
    const activeBefore = before.sessions.filter((s) => !s.deletedAt).length;
    const rows = page.locator('button.history__row');
    await expect(rows.first()).toBeVisible();
    const visibleBefore = await rows.count();

    await rows.first().click();
    const detail = page.locator('.detail');
    await expect(detail).toBeVisible();
    await expect(detail.getByRole('button', { name: '更正日期', exact: true })).toBeVisible();

    await detail.getByRole('button', { name: '删除', exact: true }).click();
    await detail.getByRole('button', { name: '确认删除', exact: true }).click();
    await expect(detail).toContainText('已删除');
    await expect(detail.getByRole('button', { name: '更正日期', exact: true })).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).sessions.filter((s) => s.deletedAt).length).toBe(1);

    await detail.getByRole('button', { name: '返回' }).click();
    // 从历史点进详情再返回，应回到原来的「历史」分段，而不是被丢回「计划」。
    await expect(page.locator('.train')).toBeVisible();
    await expect(page.locator('.train__seg .seg__item.is-on')).toHaveText('历史');
    await expect(page.locator('button.history__row').first()).toBeVisible();
    const deletedSection = page.locator('[data-testid="deleted-history"]');
    await expect(deletedSection).toBeVisible();
    await page.locator('[data-testid="deleted-history-toggle"]').click();
    const deletedRow = deletedSection.locator('button.history__row').first();
    await expect(deletedRow).toContainText('已删除');
    await deletedRow.click();

    await expect(detail).toContainText('已删除');
    await expect(detail.getByRole('button', { name: '更正日期', exact: true })).toHaveCount(0);
    await detail.getByRole('button', { name: '恢复', exact: true }).click();
    await expect(page.locator('.toast', { hasText: '已恢复这场训练' })).toBeVisible();
    await expect.poll(async () => (await saved(page)).sessions.filter((s) => s.deletedAt).length).toBe(0);
    await expect(detail.getByRole('button', { name: '更正日期', exact: true })).toBeVisible();

    await detail.getByRole('button', { name: '返回' }).click();
    await expect(page.locator('.train__seg .seg__item.is-on')).toHaveText('历史');
    await expect(deletedSection).toHaveCount(0);
    await expect(rows).toHaveCount(visibleBefore);
    expect((await saved(page)).sessions.filter((s) => !s.deletedAt).length).toBe(activeBefore);
  });
});

test.describe('App 功能补充：体重目标起始基线', () => {
  test('空白用户先设体重目标、后首次记体重，自动补起始体重并显示进度', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto('/');
    await clearBrowserData(page);
    await page.reload();
    await completeOnboardingViaUi(page, { weeklyGoal: 3, keepDemo: false });
    await goTab(page, '我的');

    await page.getByRole('button', { name: '设定目标', exact: true }).click();
    await page.locator('.sheet__panel .seg__item', { hasText: '体重' }).click();
    await page.locator('.sheet__panel input[inputmode=decimal]').first().fill('70');
    await page.getByRole('button', { name: '保存目标', exact: true }).click();
    await expect(page.locator('.sheet__panel')).toHaveCount(0);

    const created = await saved(page);
    expect(created.goals).toMatchObject([{ kind: 'bodyweight', targetGrams: 70000, startGrams: null }]);
    await expect(page.locator('.goal__status')).toContainText('还没有体重记录');

    await page.getByRole('button', { name: '记体重', exact: true }).click();
    await page.locator('.sheet input[inputmode=decimal]').fill('72');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.locator('.sheet')).toHaveCount(0);
    await expect.poll(async () => bodyGoalStart(await saved(page))).toBe(72000);
    await expect(page.locator('.goal__status')).toContainText('还差 2.0 kg');
    await expect(page.locator('.goal__status')).not.toContainText('缺少起始体重');

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    expect(bodyGoalStart(await saved(page))).toBe(72000);
  });
});