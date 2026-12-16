import { expect, test } from '@playwright/test';
import { expectReady, goTab, resetApp } from './helpers';

test('同一份接近力竭的合成记录，教练与实际训练均建议保持，不能一边让加一边让稳', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2030-01-07T12:00:00+08:00'));
  await resetApp(page);
  await page.evaluate(async () => {
    const key = 'lianji.v2.state';
    const state = JSON.parse(localStorage.getItem(key)!);
    const sample = state.sessions.find((s: { dayId: string }) => s.dayId === 'ul-upper-1');
    const bench = sample.exercises[0];
    bench.sets = [1, 2].map(i => ({
      ...bench.sets[1], id: 'work-' + i, kind: 'work', status: 'completed', loadGrams: 50000, reps: 8, rpe: 9.5,
    }));
    sample.exercises = [bench];
    state.sessions = [sample];
    state.demoMode = false;
    localStorage.setItem(key, JSON.stringify(state));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
  });
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  const advice = page.locator('.suggest[data-exercise="bb-bench"]');
  await expect(advice).toContainText('50 kg');
  await expect(advice).toContainText('平均 RPE 9.5');
  const text = (await advice.innerText()).split('：')[1]!;
  await goTab(page, '今日');
  await page.getByTestId('today-hero-primary').click();
  await expect(page.locator('.live__assist p')).toHaveText('建议 ' + text);
  await expect(page.locator('.live__assist')).not.toContainText('52.5 kg');
});
