import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi, goSeg, goTab, readState } from './helpers';

async function blank(page: Page) {
  await goTab(page, '训练');
  await goSeg(page, '计划');
  await page.getByTestId('train-blank').click();
}

async function add(page: Page, name: string) {
  await page.getByTestId('live-add-exercise').click();
  await page.getByPlaceholder('搜索动作，如 平板 / 快走').fill(name);
  await page.locator('.picker__item', { has: page.getByText(name, { exact: true }) }).click();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  await blank(page);
});

test('空白训练自重次数和计时时长有真值；双击快捷按钮只保存一组，未录草稿不被覆盖', async ({ page }) => {
  await add(page, '俯卧撑');
  const quick = page.getByTestId('quick-record');
  const reps = page.getByLabel('俯卧撑 第 1 组 次数');
  const second = page.getByLabel('俯卧撑 第 2 组 次数');
  await expect(reps).toHaveValue('8');
  await second.fill('11');
  await expect(page.getByRole('region', { name: '当前工作组快捷记录' })).toContainText('8 次');
  await expect(quick).toHaveText('记录第 1 组');
  await quick.dblclick();
  await expect(quick).toHaveText('记录第 2 组');
  await expect(second).toHaveValue('11');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.set--completed')).toHaveCount(1);
  await expect.poll(async () => {
    const sessions = (await readState(page))?.sessions as { exercises: { sets: { status: string; reps: number | null }[] }[] }[];
    return sessions?.at(-1)?.exercises[0]?.sets.filter(s => s.status === 'completed').map(s => s.reps);
  }).toEqual([8]);
  await add(page, '平板支撑');
  await expect(page.getByLabel('第 1 组 时长（秒）', { exact: true })).toHaveValue('30');
  await expect(page.getByRole('region', { name: '当前工作组快捷记录' })).toContainText('30 秒');
});

test('未知辅助配重不猜；输一次、一键记录，其余组和下次训练可复用', async ({ page }) => {
  await add(page, '辅助引体向上');
  const quick = page.getByTestId('quick-record');
  const weight = page.getByLabel('辅助引体向上 第 1 组 重量（kg）');
  await expect(weight).toHaveValue('');
  await expect(page.getByLabel('辅助引体向上 第 1 组 次数')).toHaveValue('8');
  await expect(quick).toHaveText('填写当前组');
  await quick.click();
  await expect(weight).toBeFocused();
  await expect(page.locator('.set--completed')).toHaveCount(0);
  await weight.fill('35');
  await expect(page.getByRole('region', { name: '当前工作组快捷记录' })).toContainText('辅助 35 kg');
  await quick.click();
  await expect(page.getByLabel('辅助引体向上 第 2 组 重量（kg）')).toHaveValue('35');
  await page.getByRole('button', { name: '结束训练', exact: true }).click();
  await page.getByRole('button', { name: '确认结束', exact: true }).click();
  await expect(page.locator('.live')).toHaveCount(0);
  await blank(page);
  await add(page, '辅助引体向上');
  await expect(weight).toHaveValue('35');
  await expect(page.locator('.set--completed')).toHaveCount(0);
});
