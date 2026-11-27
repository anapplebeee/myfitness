import { expect, test, type Page } from '@playwright/test';
import { expectReady, goSeg, goTab, readState, resetApp } from './helpers';

/** 在示例体重跨度内补齐饮食记录，使自适应 TDEE 变得可信。 */
async function seedIntakeHistory(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const raw = localStorage.getItem('lianji.v2.state');
    if (!raw) return;
    const state = JSON.parse(raw) as {
      foods: Array<Record<string, unknown>>;
      weights: Array<{ date: string }>;
    };
    const dates = [...state.weights.map((w) => w.date)].sort();
    const from = dates[0];
    const to = dates[dates.length - 1];
    if (!from || !to) return;

    const days: string[] = [];
    for (let d = new Date(`${from}T12:00:00`); d <= new Date(`${to}T12:00:00`); d.setDate(d.getDate() + 1)) {
      days.push(d.toISOString().slice(0, 10));
    }
    const generated = days.map((date) => ({
      id: `f_tdee_${date}`,
      date,
      slot: 'lunch',
      label: '测试餐',
      kcal: 2000,
      protein: 120,
      createdAt: `${date}T12:00:00.000Z`,
    }));
    const keep = (state.foods ?? []).filter((f) => typeof f.date === 'string' && (f.date < from || f.date > to));
    state.foods = [...keep, ...generated];
    localStorage.setItem('lianji.v2.state', JSON.stringify(state));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
      req.onerror = () => reject(req.error);
    });
  });
}

test.describe('采纳自适应 TDEE', () => {
  test('示例数据不可信时只说明缺什么，不出现采纳按钮', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '我的');
    await goSeg(page, '身体');

    const hint = page.getByTestId('tdee-hint');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText('记了饮食');
    await expect(page.getByTestId('tdee-adopt')).toHaveCount(0);

    await goTab(page, '饮食');
    await expect(page.getByRole('button', { name: '去设置目标' })).toBeVisible();
    await expect(page.getByTestId('tdee-adopt')).toHaveCount(0);
  });

  test('数据可信时可一键采纳为当前热量目标，并可撤销', async ({ page }) => {
    await resetApp(page);
    await seedIntakeHistory(page);
    await page.reload();
    await expectReady(page);

    await goTab(page, '我的');
    await goSeg(page, '身体');

    const adopt = page.getByTestId('tdee-adopt');
    await expect(adopt).toBeVisible();
    await expect(page.getByTestId('tdee-hint')).toContainText('维持热量');
    await adopt.click();
    await expect(page.getByTestId('tdee-adopted')).toBeVisible();

    await expect
      .poll(async () => {
        const s = await readState(page);
        return s?.targetKcal ?? null;
      })
      .not.toBeNull();

    const after = await readState(page);
    const kcal = Number(after?.targetKcal);
    expect(kcal).toBeGreaterThan(1200);
    expect(kcal).toBeLessThan(6000);
    const meta = after?.tdeeAdoption as { kcal?: number; previousKcal?: number | null } | undefined;
    expect(meta?.kcal).toBe(kcal);
    expect(meta?.previousKcal ?? null).toBeNull();

    await page.getByTestId('tdee-undo').click();
    await expect(page.getByTestId('tdee-adopt')).toBeVisible();
    await expect
      .poll(async () => {
        const s = await readState(page);
        return s?.targetKcal ?? null;
      })
      .toBeNull();
    const reverted = await readState(page);
    expect(reverted?.tdeeAdoption ?? undefined).toBeUndefined();
  });
});
