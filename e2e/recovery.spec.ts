import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { completeOnboardingViaUi, readState } from './helpers';

test.use({ serviceWorkers: 'block' });

for (const target of ['打开数据与备份', '回到今日']) {
  test(`训练模块载入失败后仍可${target}，保留进行中的训练`, async ({ page }) => {
    // 复现应用外壳仍在、网络中断或新部署使当前版本某个异步块不可用。
    const errors: string[] = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/assets/LiveWorkout-*.js', route => route.abort('failed'));
    await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
    await page.goto('/');
    await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
    await expect(page.locator('.crash')).toHaveCount(0);
    await page.getByTestId('today-hero-primary').click();
    await expect(page.locator('.crash')).toBeVisible();
    await expect.poll(async () => (await readState(page))?.sessions).toMatchObject([{ status: 'active' }]);
    const active = (await readState(page))?.sessions;

    await page.getByRole('button', { name: target }).click();
    if (target === '打开数据与备份') {
      await expect(page.getByRole('button', { name: '下载备份文件' })).toBeVisible();
    } else {
      await expect(page.getByTestId('today-hero-primary')).toContainText('继续');
    }
    await expect(page.locator('.crash')).toHaveCount(0);
    expect((await readState(page))?.sessions).toEqual(active);
    expect(errors).toEqual([]);
  });
}

test('数据页本身载入失败时也可以直接下载同格式的当前备份', async ({ page }) => {
  await page.route('**/assets/DataView-*.js', route => route.abort('failed'));
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  const before = await readState(page);
  await page.getByRole('button', { name: '数据保存在本机，打开数据与备份' }).click();
  await expect(page.locator('.crash')).toBeVisible();
  const exportFile = page.getByRole('button', { name: '直接下载备份' });
  await expect(exportFile).toBeVisible();
  const pending = page.waitForEvent('download');
  await exportFile.click();
  const download = await pending;
  const backup = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(backup.records.occurrences).toEqual(before?.occurrences);
  expect(backup.records.occurrences.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '回到今日' }).click();
  await expect(page.getByTestId('today-hero-primary')).toBeVisible();
});
