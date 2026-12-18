import { expect, test, type Page } from '@playwright/test';
import type { Session } from '../src/domain/types';
import { completeOnboardingViaUi, goSeg, goTab, readState } from './helpers';

const beforeMidnight = new Date('2026-12-07T23:55:00+08:00');
const afterMidnight = new Date('2026-12-08T00:02:00+08:00');
const hero = (page: Page) => page.getByTestId('today-hero-primary');
const training = (page: Page) => page.locator('.live');
const readSessions = async (page: Page) => (await readState(page))?.sessions as Session[];

async function start(page: Page): Promise<void> {
  await page.clock.install({ time: beforeMidnight });
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  await hero(page).click();
  await expect(training(page).getByRole('heading', { level: 1 })).toHaveText('上肢 A · 水平推拉');
}
function back(page: Page) { return training(page).getByRole('button', { name: '返回', exact: true }).click(); }
async function recordFirst(page: Page): Promise<void> {
  await page.getByLabel('杠铃卧推 第 1 组 重量（kg）', { exact: true }).fill('42.5');
  await page.getByLabel('杠铃卧推 第 1 组 次数', { exact: true }).fill('6');
  await page.getByRole('button', { name: '完成第 1 组', exact: true }).click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');
}

test.use({ timezoneId: 'Asia/Shanghai', locale: 'zh-CN', reducedMotion: 'reduce' });

test('前台跨到次日并重开：今天是新训练，昨天的草稿和已记组只在历史等显式入口保留', async ({ page }) => {
  await start(page);
  await recordFirst(page);
  await back(page);
  await expect(hero(page)).toHaveText('继续训练');
  await expect.poll(async () => (await readSessions(page))[0]?.exercises[0]?.sets[0]?.status).toBe('completed');
  const old = (await readSessions(page))[0]!;
  expect(old.status).toBe('active');
  expect(old.businessDate).toBe('2026-12-07');
  await page.clock.fastForward(+afterMidnight - +beforeMidnight);
  await expect(hero(page)).toHaveText('开始训练');
  await expect(page.locator('.today')).toContainText('下肢 A · 蹲主导');
  await expect(page.getByRole('button', { name: '12月7日 未结束', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '12月7日 进行中', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(hero(page)).toHaveText('开始训练');
  await goTab(page, '训练');
  await expect(page.getByTestId('train-blank')).toBeVisible();
  await expect(page.locator('.resume')).toHaveCount(0);
  await goSeg(page, '历史');
  const draft = page.getByTestId('older-workout-drafts').getByRole('button', { name: /上肢 A · 水平推拉/ });
  await expect(draft).toContainText('未结束');
  await draft.click();
  await expect(page.locator('.detail')).toContainText('42.5 kg');
  expect((await readSessions(page)).find(s => s.id === old.id)).toEqual(old);
  await page.locator('.detail').getByRole('button', { name: '返回', exact: true }).click();
  await goTab(page, '今日');
  await hero(page).click();
  await expect(training(page).getByRole('heading', { level: 1 })).toHaveText('下肢 A · 蹲主导');
  await expect.poll(async () => (await readSessions(page)).map(s => [s.businessDate, s.status])).toEqual([
    ['2026-12-07', 'active'], ['2026-12-08', 'active'],
  ]);
  await back(page);
  await expect(hero(page)).toHaveText('继续训练');
  await hero(page).click();
  await expect(training(page).getByRole('heading', { level: 1 })).toHaveText('下肢 A · 蹲主导');
});

test('录组界面自身跨午夜：明确归昨天，不关训练、不丢草稿，可从历史显式继续', async ({ page }) => {
  await start(page);
  await recordFirst(page);
  const draft = page.getByLabel('杠铃卧推 第 2 组 重量（kg）', { exact: true });
  await draft.fill('45');
  await page.clock.fastForward(+afterMidnight - +beforeMidnight);
  await expect(training(page)).toContainText('本场仍记在 12月7日');
  await expect(draft).toHaveValue('45');
  await page.getByLabel('杠铃卧推 第 2 组 次数', { exact: true }).fill('5');
  await page.getByRole('button', { name: '完成第 2 组', exact: true }).click();
  await expect(page.getByTestId('live-work-sets')).toContainText('2/17 组');
  await back(page);
  await expect(hero(page)).toHaveText('开始训练');
  await goTab(page, '训练');
  await goSeg(page, '历史');
  await page.getByTestId('older-workout-drafts').getByRole('button', { name: /上肢 A · 水平推拉/ }).click();
  await page.getByRole('button', { name: '继续这场训练', exact: true }).click();
  await expect(training(page)).toContainText('本场仍记在 12月7日');
  await expect(page.getByTestId('live-work-sets')).toContainText('2/17 组');
  const records = await readSessions(page);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ businessDate: '2026-12-07', endedAt: null, status: 'active' });
  expect(records[0]!.exercises[0]!.sets.slice(0, 2).map(s => [s.status, s.loadGrams])).toEqual([
    ['completed', 42500], ['completed', 45000],
  ]);
});

test('用户实际粘贴的分腿蹲下划线 ID 可导入，启用计划后动作区自动循环', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date('2026-12-07T12:00:00+08:00') });
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  await goTab(page, '教练');
  await page.getByRole('button', { name: '导入结构化草稿' }).click();
  await page.getByLabel('训练草稿 JSON').fill(JSON.stringify({
    kind: 'training', title: '分腿蹲导入验收', text: '保加利亚分腿蹲',
    days: [{ weekday: 1, name: '下肢训练', movements: [
      { id: 'bulgarian_split_squat', sets: 3, low: 8, high: 8, rest: 90 },
    ] }],
  }));
  await page.getByRole('button', { name: '校验草稿' }).click();
  await page.getByRole('button', { name: '核对并编辑计划' }).click();
  await expect(page.getByRole('button', { name: '保存为新计划' })).toBeEnabled();
  await page.getByRole('button', { name: '保存为新计划' }).click();
  await page.getByRole('button', { name: '查看新计划' }).click();
  await page.getByLabel('刚保存的训练计划').getByRole('button', { name: '使用这套计划' }).click();
  await goTab(page, '今日');
  await hero(page).click();
  const inline = page.locator('[data-inline-movement="bulgarian-split-squat"]');
  const svg = inline.getByRole('img', { name: '保加利亚分腿蹲 动作轨迹示意' });
  await expect(svg).toBeInViewport();
  const first = await svg.innerHTML();
  await expect.poll(() => svg.innerHTML()).not.toBe(first);
});
