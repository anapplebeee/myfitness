import { expect, test } from '@playwright/test';
import { goSeg, goTab, readState, resetApp } from './helpers';

test.describe('超级组', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
  });

  test('可标记超级组：组间不休息，成对后开始休息', async ({ page }) => {
    await goTab(page, '训练');
    await goSeg(page, '计划');

    await expect(page.getByTestId('train-blank')).toBeVisible();
    await page.getByTestId('train-blank').click();
    await page.waitForTimeout(1000);

    await page.getByTestId('live-add-exercise').click();
    await page.waitForTimeout(400);
    const search = page.locator('.sheet__panel input[type=search]');
    await expect(search).toBeVisible();
    await search.fill('平板');
    await page.waitForTimeout(400);
    await page.locator('.picker__item').filter({ hasText: '平板支撑' }).first().click();
    await page.waitForTimeout(700);
    await expect(page.getByText('平板支撑').first()).toBeVisible();

    await page.getByTestId('live-add-exercise').click();
    await page.waitForTimeout(400);
    await page.locator('.sheet__panel input[type=search]').fill('健腹轮');
    await page.waitForTimeout(400);
    await page.locator('.picker__item').filter({ hasText: '健腹轮' }).first().click();
    await page.waitForTimeout(700);
    await expect(page.getByText('健腹轮').first()).toBeVisible();

    await page.getByTestId('superset-toggle').click();
    await expect(page.getByTestId('superset-hint')).toBeVisible();
    await expect(page.getByTestId('superset-hint')).toContainText('成对后休息');

    await page.locator('.live__exlist .chip').filter({ hasText: '平板支撑' }).click();
    await page.waitForTimeout(300);
    const duration = page.locator('.set:not(.set--warmup) .set__input').first();
    await expect(duration).toBeVisible({ timeout: 10_000 });
    await duration.fill('45');
    await page.locator('.set:not(.set--warmup) .set__check').first().click();
    await page.waitForTimeout(700);
    await expect(page.locator('.rest.card--ink')).toHaveCount(0);
    await expect(page.getByText('健腹轮').first()).toBeVisible();

    const reps = page.getByLabel('次数').first();
    await expect(reps).toBeVisible({ timeout: 10_000 });
    await reps.fill('10');
    await page.locator('.set:not(.set--warmup) .set__check').first().click();
    await page.waitForTimeout(700);
    await expect(page.locator('.rest.card--ink')).toBeVisible();
    await expect(page.getByText('休息').first()).toBeVisible();

    const state = await readState(page);
    const sessions = (state?.sessions as Array<{ exercises?: Array<{ supersetId?: string; exerciseId: string }> }>) ?? [];
    const live = sessions[sessions.length - 1];
    const ids = (live?.exercises ?? []).filter((e) => e.exerciseId === 'plank' || e.exerciseId === 'ab-wheel');
    expect(ids).toHaveLength(2);
    expect(ids[0]?.supersetId).toBeTruthy();
    expect(ids[0]?.supersetId).toBe(ids[1]?.supersetId);
  });
});
