import { expect, test } from '@playwright/test';
import { completeOnboardingViaUi, readState } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
});

test('跨周后移点返回先关确认，再关项目；两次均不改计划、不离开周目标', async ({ page }) => {
  await page.getByRole('button', { name: '查看周目标' }).click();
  const item = page.locator('.items .item').last();
  await item.click();
  // 把最后一项调至周日，再触发跨周确认，不依赖默认模板的星期排列。
  await page.locator('.sheet input[type=date]').fill('2026-12-13');
  await page.getByRole('button', { name: '顺延', exact: true }).click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(item.locator('.item__date strong')).toHaveText('13');
  await item.click();
  const before = (await readState(page))?.occurrences;
  const move = page.getByRole('button', { name: '这一天后移' });
  await move.click();
  const prompt = page.getByRole('heading', { name: '后移会超出本周' });
  await expect(prompt).toBeVisible();
  await page.goBack();
  await expect(prompt).toHaveCount(0);
  await expect(move).toBeVisible();
  await page.goBack();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page).toHaveURL(/#plan$/);
  expect((await readState(page))?.occurrences).toEqual(before);
});

test('加动作的两层面板只操作顶层，关闭后归还焦点和未保存的重量', async ({ page }) => {
  await page.getByTestId('today-hero-primary').click();
  const weight = page.getByLabel('杠铃卧推 第 1 组 重量（kg）', { exact: true });
  await weight.fill('42.5');
  const add = page.getByTestId('live-add-exercise');
  await add.click();
  const picker = page.getByRole('dialog', { name: '选择动作', exact: true });
  const close = picker.getByRole('button', { name: '关闭' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(picker.locator('.picker__item').last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  const custom = page.getByTestId('custom-ex-open');
  await custom.click();
  const editor = page.getByRole('dialog', { name: '新建动作' });
  await expect(editor.getByRole('button', { name: '关闭' })).toBeFocused();
  await page.getByTestId('custom-ex-name').fill('临时草稿');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(custom).toBeFocused();
  await page.goBack();
  await expect(picker).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(weight).toHaveValue('42.5');
});
