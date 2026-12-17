import { expect, test, type Page } from '@playwright/test';
import type { AppState } from '../src/domain/types';
import { goSeg, goTab, resetApp } from './helpers';

const NOW = '2026-12-14T10:00:00+08:00';
const overnightId = 'synthetic-overnight';

async function fixture(page: Page, kind: 'limited' | 'overnight'): Promise<void> {
  await page.clock.setFixedTime(new Date(NOW));
  await resetApp(page);
  await page.evaluate(({ kind, overnightId }) => {
    const raw = JSON.parse(localStorage.getItem('lianji.v2.state')!) as AppState & { __persistedAt?: number };
    if (kind === 'limited') {
      const day = {
        id: 'only-monday', title: '一次性上肢', slot: 0, date: '2026-12-14',
        exercises: [{ exerciseId: 'bb-bench', sets: 3, repMin: 5, repMax: 8, restSeconds: 90, incrementGrams: 2500 }],
      };
      raw.customTemplates.push({
        id: 'one-off-synthetic', version: 1, title: '一次性样例', subtitle: '测试专用',
        days: [day], daysPerWeek: 1, level: 'beginner', equipment: 'gym', progression: '',
      });
    } else {
      const week = raw.occurrences.find((o) => o.weekStart === '2026-12-07');
      if (!week || !raw.sessions[0]) throw new Error('合成夹具缺少示例计划或组记录');
      raw.sessions.push({
        ...raw.sessions[0], id: overnightId, title: '跨夜记录样例', status: 'completed',
        businessDate: '2026-12-13', startedAt: new Date('2026-12-13T23:50:00+08:00').toISOString(),
        endedAt: new Date('2026-12-14T00:20:00+08:00').toISOString(),
        occurrenceId: week.id, goalCreditConfirmed: true,
      });
    }
    raw.__persistedAt = Math.max(raw.__persistedAt ?? 0, Date.now()) + 1;
    localStorage.setItem('lianji.v2.state', JSON.stringify(raw));
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(raw, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }, { kind, overnightId });
  await page.reload();
  await expect(page.locator('.tabbar')).toBeVisible();
}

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

test('限期模板不能覆写常规安排，实际 IndexedDB 与刷新后计划一致', async ({ page }) => {
  await fixture(page, 'limited');
  await goTab(page, '训练');
  const before = await saved(page);
  expect(before.activeTemplateId).toBe('upper-lower-4');
  await page.locator('button.tpl', { hasText: '一次性样例' }).click();
  await expect(page.locator('.toast')).toContainText('原计划及后续安排未改动');
  await expect(page.locator('.template__sub')).toContainText('下肢各两次');
  await page.reload();
  await expect(page.locator('.tabbar')).toBeVisible();
  const after = await saved(page);
  expect(after.activeTemplateId).toBe(before.activeTemplateId);
  expect(after.sessions).toEqual(before.sessions);
  expect(after.occurrences).toEqual(before.occurrences);
  expect(after.weekGoals).toEqual(before.weekGoals);
});

test('跨午夜历史更正日期仍是同一场和 30 分钟，并解除已跨周的关联', async ({ page }) => {
  await fixture(page, 'overnight');
  await goTab(page, '训练');
  await goSeg(page, '历史');
  await page.locator('button.history__row', { hasText: '跨夜记录样例' }).click();
  await expect(page.locator('.detail')).toContainText('30:00');
  await page.getByRole('button', { name: '更正日期', exact: true }).click();
  await page.locator('.sheet input[type=date]').fill('2026-12-06');
  await page.getByRole('button', { name: '保存日期', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('已解除原周计划关联');
  await expect(page.locator('.detail')).toContainText('30:00');
  await expect.poll(async () => (await saved(page)).sessions.find((s) => s.id === overnightId)?.businessDate).toBe('2026-12-06');
  await page.reload();
  await expect(page.locator('.tabbar')).toBeVisible();
  const record = (await saved(page)).sessions.find((s) => s.id === overnightId)!;
  expect(record.startedAt).toBe('2026-12-06T15:50:00.000Z');
  expect(record.endedAt).toBe('2026-12-06T16:20:00.000Z');
  expect(record.occurrenceId).toBeUndefined();
  expect(record.goalCreditConfirmed).toBe(false);
});

test('补录非法组数不写入；修正后只保存所录组数，时长未知', async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await resetApp(page);
  await goTab(page, '训练');
  await goSeg(page, '历史');
  const before = (await saved(page)).sessions.length;
  await page.getByRole('button', { name: '补记训练', exact: true }).click();
  await page.locator('#backfill-title').fill('不猜时长的记录');
  await page.locator('#backfill-sets').fill('100001');
  await page.locator('.sheet .pick-grid .chip', { hasText: '杠铃深蹲' }).first().click();
  await page.getByRole('button', { name: '保存补录', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('组数需是 1–100 的整数');
  expect((await saved(page)).sessions.length).toBe(before);
  await page.locator('#backfill-sets').fill('2');
  await page.getByRole('button', { name: '保存补录', exact: true }).click();
  await expect(page.locator('button.history__row', { hasText: '不猜时长的记录' })).toContainText('时长未记');
  await expect.poll(async () => (await saved(page)).sessions.find((s) => s.title === '不猜时长的记录')).toMatchObject({
    status: 'completed', endedAt: null,
    exercises: [{ exerciseId: 'bb-squat', sets: [{ reps: 8, completedAt: null }, { reps: 8, completedAt: null }] }],
  });
});

test('模板同日两次卧推时，第二段可独立加组、记组，第一段原样保留', async ({ page }) => {
  await page.clock.setFixedTime(new Date(NOW));
  await resetApp(page);
  await goTab(page, '训练');
  await page.getByRole('button', { name: '编辑', exact: true }).first().click();
  await page.getByRole('button', { name: '+ 添加动作' }).first().click();
  await page.getByPlaceholder('搜索动作').fill('杠铃卧推');
  await page.locator('.picker__item', { hasText: '杠铃卧推' }).first().click();
  await page.getByRole('button', { name: '保存为新版本' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await page.locator('.day', { hasText: '上肢 A · 水平推拉' }).click();
  const benches = page.locator('.live__exlist .chip', { hasText: '杠铃卧推' });
  await expect(benches).toHaveCount(2);
  await benches.last().click();
  await expect(benches.last()).toHaveAttribute('aria-pressed', 'true');
  const activeBenches = async () => (await saved(page)).sessions
    .find(s => s.status === 'active')?.exercises.filter(e => e.exerciseId === 'bb-bench');
  await expect.poll(async () => (await activeBenches())?.length).toBe(2);
  const first = (await activeBenches())![0]!;
  await page.getByRole('button', { name: '加一组', exact: true }).click();
  const sets = page.locator('.set:not(.set--warmup)');
  await expect(sets).toHaveCount(4);
  await sets.first().locator('.set__input').nth(0).fill('45');
  await sets.first().locator('.set__input').nth(1).fill('9');
  await sets.first().locator('.set__check').click();
  await expect.poll(async () => (await activeBenches())?.[1]?.sets.find(s => s.kind === 'work'))
    .toMatchObject({ status: 'completed', loadGrams: 45000, reps: 9 });
  await page.reload();
  expect((await activeBenches())?.[0]).toEqual(first);
});
