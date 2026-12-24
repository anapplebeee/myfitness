import { expect, test } from '@playwright/test';
import { resetApp } from './helpers';

/**
 * 多标签页写入提示。
 *
 * 整份状态写入是后写覆盖先写；另一个标签页写入 localStorage 时，
 * 当前页应给出可操作的重新加载提示，而不是静默让后续保存覆盖对方。
 */
test.describe('多标签页', () => {
  test('其他标签页写入后提示重新加载，重新加载后提示消失', async ({ page, context }) => {
    await resetApp(page);
    const other = await context.newPage();
    await other.goto('/');
    await expect(other.locator('.tabbar')).toBeVisible({ timeout: 15_000 });

    // 改一个字段再写回：同值 setItem 不会触发其他标签页的 storage 事件
    await other.evaluate(() => {
      const key = 'lianji.v2.state';
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const state = JSON.parse(raw) as { profile: Record<string, unknown> };
      state.profile.name = '另一个标签页';
      localStorage.setItem(key, JSON.stringify(state));
    });

    await expect(page.getByText('数据已在其他标签页更新')).toBeVisible({ timeout: 5_000 });
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.locator('.tabbar')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('数据已在其他标签页更新')).toHaveCount(0);
    await other.close();
  });
});