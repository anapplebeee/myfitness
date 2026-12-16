import { expect, test, type Page } from '@playwright/test';
import { expectReady, goSeg, goTab, readState, resetApp } from './helpers';

/** 每天一条，测试未核对前不能把记过一餐当成全天。 */
async function seedIntakeHistory(page: Page, source: 'plan' | 'manual' = 'manual'): Promise<void> {
  await page.evaluate(async (source) => {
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
      source,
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
  }, source);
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

  test('连续勾计划不能形成可采纳建议，饮食页也不能把估算当实录', async ({ page }) => {
    await resetApp(page);
    await seedIntakeHistory(page, 'plan');
    await page.reload();
    await expectReady(page);
    await goTab(page, '我的');
    await goSeg(page, '身体');
    await expect(page.getByTestId('tdee-coverage')).toContainText('可核对 0/27 天');
    await expect(page.getByTestId('tdee-coverage')).toContainText('含计划估算 27 天');
    await expect(page.getByTestId('tdee-adopt')).toHaveCount(0);
    await expect(page.getByTestId('tdee-confirm')).toHaveCount(0);
    await goTab(page, '饮食');
    await expect(page.locator('.nutrition__kcal')).toHaveText('— kcal');
    await expect(page.locator('.nutrition')).toContainText('1 笔计划估算未计入');
    await expect(page.getByTestId('tdee-adopt')).toHaveCount(0);
    await goTab(page, '今日');
    await expect(page.locator('.nutrition')).toContainText('1 笔计划估算未计入');
    await expect(page.locator('.nutrition .h3')).not.toContainText('2000');
    expect((await readState(page))?.targetKcal).toBeNull();
  });

  test('逐日确认、预览与采纳分开，修改证据须重新确认，采纳可撤销', async ({ page }) => {
    await resetApp(page);
    await seedIntakeHistory(page);
    await page.reload();
    await expectReady(page);

    await goTab(page, '饮食');
    await page.getByRole('button', { name: '核对饮食并估算目标' }).click();
    const adopt = page.getByTestId('tdee-adopt');
    await expect(adopt).toHaveCount(0);
    await page.locator('#nutrition-goals summary').click();
    const checks = page.getByRole('checkbox', { name: /已记全/ });
    await expect(checks).toHaveCount(27);
    const confirm = page.getByTestId('tdee-confirm');
    for (let i = 0; i < 18; i++) await checks.nth(i).check();
    await expect(confirm).toBeDisabled();
    await checks.nth(18).check();
    const scope = page.getByRole('checkbox', { name: /我已成年/ });
    await expect(confirm).toBeDisabled();
    await scope.check();
    await expect(adopt).toHaveCount(0);
    await confirm.click();
    await expect(adopt).toBeVisible();
    await expect(page.getByTestId('tdee-hint')).toContainText('已核对的 19 天');
    expect((await readState(page))?.targetKcal).toBeNull();

    await checks.nth(1).uncheck();
    await expect(adopt).toHaveCount(0);
    await checks.nth(1).check();
    await confirm.click();
    await expect(adopt).toBeVisible();

    const protein = page.locator('#nutrition-goals input[type="number"]').nth(1);
    await protein.fill('110');
    await protein.blur();
    await expect(adopt).toHaveCount(0);
    await expect(checks.first()).not.toBeChecked();
    await expect(scope).not.toBeChecked();
    await scope.check();
    for (let i = 0; i < 19; i++) await checks.nth(i).check();
    await confirm.click();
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
    expect(after?.targetProtein).toBe(110);
    expect(JSON.stringify(after)).not.toContain('completeDates');
    expect(meta?.previousKcal ?? null).toBeNull();

    await page.getByTestId('tdee-undo').click();
    await expect(adopt).toHaveCount(0);
    await expect(page.locator('#nutrition-goals summary')).toBeVisible();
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
