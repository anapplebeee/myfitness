import { expect, test } from '@playwright/test';
import { goSeg, goTab, readState, resetApp } from './helpers';

test.describe('自定义动作', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
  });

  test('可新建自定义动作并在空白训练中记录一组', async ({ page }) => {
    await goTab(page, '训练');
    await goSeg(page, '计划');

    const blank = page.getByTestId('train-blank');
    await expect(blank).toBeVisible();
    await blank.click();
    await page.waitForTimeout(1000);

    await page.locator('.chip', { hasText: '加动作' }).first().click();
    await page.waitForTimeout(500);

    await page.getByTestId('custom-ex-open').click();
    await expect(page.getByTestId('custom-ex-name')).toBeVisible();
    await page.getByTestId('custom-ex-name').fill('地雷杆深蹲');
    await page.getByTestId('custom-ex-save').click();
    await page.waitForTimeout(700);

    await expect(page.getByText('地雷杆深蹲').first()).toBeVisible();

    const weight = page.getByLabel('地雷杆深蹲 重量').first();
    const reps = page.getByLabel('地雷杆深蹲 次数').first();
    await expect(weight).toBeVisible({ timeout: 10_000 });
    await weight.fill('40');
    await reps.fill('8');
    await page.locator('.set:not(.set--warmup) .set__check').first().click();
    await page.waitForTimeout(700);
    await expect(page.getByText('已保存').first()).toBeVisible();

    const state = await readState(page);
    const customs =
      (state?.customExercises as Array<{ name: string; mode: string; id: string }> | undefined) ?? [];
    expect(
      customs.some((e) => e.name === '地雷杆深蹲' && e.mode === 'load_reps' && e.id.startsWith('custom-ex-')),
    ).toBe(true);
  });
});
