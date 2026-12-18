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

test('一键完成当前动作：照可见组值写入，快速点两次也不写下一动作，不结束训练', async ({ page }) => {
  const when = new Date('2026-12-18T10:00:00+08:00');
  await page.clock.setFixedTime(when);
  await add(page, '平板支撑');
  await add(page, '俯卧撑');
  await page.getByRole('button', { name: '完成第 1 组', exact: true }).click();
  await expect(page.locator('.set--completed')).toHaveCount(1);
  await page.getByLabel('俯卧撑 第 2 组 次数').fill('11');
  const batch = page.getByRole('group', { name: '当前动作可一起记录的剩余组' });
  await expect(batch).toContainText('第 2 组：11 次');
  await expect(batch).toContainText('第 3 组：8 次');
  const afterASet = new Date(when.getTime() + 60_000);
  await page.clock.setFixedTime(afterASet);
  // Dispatch twice at the same DOM button, even if the first click instantly removes that target.
  await page.getByTestId('finish-exercise').evaluate(button => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(page.locator('.set--completed')).toHaveCount(3);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /下一项.*平板支撑/ })).toBeVisible();
  await expect.poll(async () => {
    const sessions = (await readState(page))?.sessions as { status: string; restEndsAt: string; exercises: {
      exerciseId: string; sets: { status: string; reps: number | null; completedAt: string | null }[];
    }[] }[];
    const s = sessions?.at(-1);
    const plank = s?.exercises.find(ex => ex.exerciseId === 'plank')?.sets;
    const pushup = s?.exercises.find(ex => ex.exerciseId === 'pushup')?.sets;
    return { status: s?.status, deadline: s?.restEndsAt, plank: plank?.map(set => set.status),
      pushup: pushup?.map(set => [set.status, set.reps, set.completedAt]) };
  }).toEqual({
    status: 'active', deadline: new Date(afterASet.getTime() + 90_000).toISOString(),
    plank: ['planned', 'planned', 'planned'],
    pushup: [
      ['completed', 8, when.toISOString()],
      ['completed', 11, afterASet.toISOString()],
      ['completed', 8, afterASet.toISOString()],
    ],
  });
});

test('缺少辅助配重时只能补录或明确跳过当前动作，不制造完成、重量或休息', async ({ page }) => {
  await add(page, '辅助引体向上');
  // An intentional partial edit must not be fanned out into other groups as fact.
  await page.getByLabel('辅助引体向上 第 1 组 重量（kg）').fill('35');
  await expect(page.getByTestId('finish-exercise')).toHaveCount(0);
  await expect(page.getByRole('group', { name: '当前动作可一起记录的剩余组' })).toContainText('第 2、3 组：数据未填完整');
  await expect(page.getByTestId('skip-exercise')).toContainText('跳过本动作剩余 3 组');
  await page.getByTestId('skip-exercise').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.set--skipped')).toHaveCount(3);
  await expect(page.locator('.set--completed')).toHaveCount(0);
  await expect.poll(async () => {
    const sessions = (await readState(page))?.sessions as { status: string; restEndsAt: string | null;
      exercises: { sets: { status: string; loadGrams: number | null }[] }[] }[];
    const s = sessions?.at(-1);
    return { status: s?.status, deadline: s?.restEndsAt, sets: s?.exercises[0]?.sets.map(
      ({ status, loadGrams }) => [status, loadGrams],
    ) };
  }).toEqual({ status: 'active', deadline: null, sets: [['skipped', null], ['skipped', null], ['skipped', null]] });
});

test('磁盘写失败时此动作没有部分完成，修改过的组数值保留可一键重试', async ({ page }) => {
  await add(page, '俯卧撑');
  await page.getByLabel('俯卧撑 第 2 组 次数').fill('10');
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('lianji', 1);
      open.onerror = reject;
      open.onsuccess = () => { open.result.close(); resolve(); };
    });
    const tag = window as typeof window & { restoreExerciseStore?: () => void };
    const set = Storage.prototype.setItem, tx = IDBDatabase.prototype.transaction;
    tag.restoreExerciseStore = () => { Storage.prototype.setItem = set; IDBDatabase.prototype.transaction = tx; };
    Storage.prototype.setItem = function(key, value) {
      if (key === 'lianji.v2.state') throw new DOMException('full', 'QuotaExceededError');
      return set.call(this, key, value);
    };
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[1] === 'readwrite') throw new DOMException('full', 'QuotaExceededError');
      return tx.apply(this, args);
    };
  });
  await page.getByTestId('finish-exercise').click();
  await expect(page.getByText('未能保存，本动作的待录组保持原样，请重试。', { exact: true })).toBeVisible();
  await expect(page.locator('.set--completed')).toHaveCount(0);
  await expect(page.getByLabel('俯卧撑 第 2 组 次数')).toHaveValue('10');
  await page.evaluate(() => (window as typeof window & { restoreExerciseStore?: () => void }).restoreExerciseStore?.());
  await expect(page.getByTestId('finish-exercise')).toBeEnabled();
  // Skip the double-tap guard interval before the deliberate retry.
  await page.waitForTimeout(650);
  await page.getByTestId('finish-exercise').click();
  await expect(page.locator('.set--completed')).toHaveCount(3);
});
