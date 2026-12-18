import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi, expectReady, goSeg, goTab, readState } from './helpers';

// 每条用例使用独立浏览器上下文，从真正的首启进入。固定上海日期，不依赖运行当天有课。
async function fromBlank(page: Page, date: string): Promise<void> {
  await page.clock.setFixedTime(new Date(`${date}T12:00:00+08:00`));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
}

async function assertFits(page: Page, selectors: string): Promise<void> {
  const bad = await page.locator(selectors).evaluateAll((elements) =>
    elements.filter((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1;
    }).map((el) => el.className),
  );
  expect(bad).toEqual([]);
}

test('首启的力量目标使用动作库的 ID，选择卧推后能关联训练', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '知道了，下一步' }).click();
  await page.getByRole('button', { name: /从空白开始/ }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  const lift = page.getByLabel('目标动作');
  await expect(lift.locator('option')).toHaveText(['杠铃深蹲', '杠铃卧推', '杠铃硬拉']);
  expect(await lift.locator('option').evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value)))
    .toEqual(['bb-squat', 'bb-bench', 'ext-barbell-deadlift']);
  await lift.selectOption({ label: '杠铃卧推' });
  await page.getByLabel('目标力量（kg）').fill('65');
  await page.getByRole('button', { name: '开始使用' }).click();
  await expectReady(page);
  expect((await readState(page))?.goals).toContainEqual(expect.objectContaining({
    kind: 'strength', exerciseId: 'bb-bench', targetGrams: 65000,
  }));
});

test('从计划直开，热身不覆盖负荷，隔天从历史恢复正确的工作组', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fromBlank(page, '2026-12-07'); // 周一
  await expect(page.locator('.hero__title')).toHaveText('上肢 A · 水平推拉');
  await expect(page.locator('.week__day')).toHaveCount(7);
  await page.getByTestId('today-hero-primary').click();
  await expect(page.locator('.live__name h2')).toHaveText('杠铃卧推');
  const first = page.locator('.set:not(.set--warmup)').first();
  const inputs = first.locator('.set__input');
  await inputs.first().fill('42.5');
  await inputs.first().press('Enter');
  await expect(inputs.nth(1)).toBeFocused();
  await inputs.nth(1).fill('6');
  await page.getByRole('button', { name: 'lb', exact: true }).click();
  await expect(inputs.first()).toHaveValue('93.7');
  await page.getByRole('button', { name: 'kg', exact: true }).click();
  await expect(inputs.first()).toHaveValue('42.5');
  await page.getByRole('button', { name: '加热身' }).click();
  await page.getByRole('button', { name: '完成热身第 1 组' }).click();
  await expect(page.locator('.rest')).toBeVisible();
  await expect(page.getByTestId('live-work-sets')).toContainText('0/17 组');
  await expect(inputs.first()).toHaveValue('42.5');
  await first.locator('.set__check').click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.getByTestId('hero-work-sets')).toContainText('1/17 组');
  await expect(page.locator('.hero__ring strong')).toHaveText('6%');
  await expect(page.getByTestId('hero-next-set')).toContainText('杠铃卧推 · 第 2 组');
  await page.clock.setFixedTime(new Date('2026-12-08T10:00:00+08:00'));
  await page.reload();
  await expectReady(page);
  await expect(page.locator('.hero__title')).toHaveText('下肢 A · 蹲主导');
  await expect(page.getByTestId('today-hero-primary')).toHaveText('开始训练');
  await goTab(page, '训练');
  await goSeg(page, '历史');
  await page.getByTestId('older-workout-drafts').getByRole('button', { name: /上肢 A · 水平推拉/ }).click();
  await page.getByRole('button', { name: '继续这场训练', exact: true }).click();
  await expect(page.locator('.live__title')).toContainText('12月7日');
  await expect(page.locator('.set.is-current')).toHaveAttribute('aria-label', '第 2 组');
  expect((await readState(page))?.sessions).toHaveLength(1);
});

test('休息日一键开空白训练，跳过可撤销，回到下一动作而非第一项', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await fromBlank(page, '2026-12-18'); // 周五，从空白起步本周没有训练日
  await expect(page.locator('.hero')).toHaveAttribute('data-state', 'rest');
  await expect(page.locator('.week__summary')).not.toContainText(/0\s*\/\s*4/);
  await page.getByTestId('today-hero-primary').click();
  const add = page.getByTestId('live-add-exercise');
  for (const name of ['平板支撑', '健腹轮']) {
    await add.click();
    await page.locator('.sheet__panel input[type=search]').fill(name);
    await page.locator('.picker__item').filter({ hasText: name }).first().click();
    await expect(page.locator('.live__name h2')).toHaveText(name);
  }
  await page.locator('.rail .chip').filter({ hasText: '平板支撑' }).click();
  await page.getByLabel('第 1 组 时长（秒）').fill('45');
  await page.getByRole('button', { name: '完成第 1 组' }).click();
  await page.getByRole('button', { name: '跳过第 2 组' }).click();
  await page.getByRole('button', { name: '恢复第 2 组' }).click();
  await page.getByRole('button', { name: '跳过第 2 组' }).click();
  await page.getByRole('button', { name: '跳过第 3 组' }).click();
  await expect(page.locator('.live__next')).toContainText('健腹轮');
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.getByTestId('hero-next-set')).toContainText('健腹轮 · 第 1 组');
  await goTab(page, '训练');
  await expect(page.locator('.resume')).toContainText('健腹轮 · 第 1 组');
  await page.locator('.resume').click();
  await expect(page.locator('.live__name h2')).toHaveText('健腹轮');
  await expect(page.locator('.rail [aria-pressed="true"]')).toContainText('健腹轮');
});

test('深色与浅色、320–430px：主区和组表不溢出，确认键可触达', async ({ page }) => {
  await fromBlank(page, '2026-12-07');
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: width === 360 || width === 430 ? 'dark' : 'light' });
    await assertFits(page, '.hero, .week, .week__strip, .tabbar, .empty-guide, .water');
  }
  await page.getByTestId('today-hero-primary').click();
  const button = page.locator('.set.is-current .set__check');
  await expect(button).toBeVisible();
  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ colorScheme: width < 390 ? 'dark' : 'light' });
    await assertFits(page, '.live, .live__panel, .live__head, .set, .live__actions');
    const rect = await button.boundingBox();
    expect(rect?.width).toBeGreaterThanOrEqual(44);
    expect(rect?.height).toBeGreaterThanOrEqual(44);
    expect(rect!.y + rect!.height).toBeLessThan(640);
  }
});
