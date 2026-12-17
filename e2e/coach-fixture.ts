import { expect, type Page } from '@playwright/test';
import { expectReady, goTab, resetApp } from './helpers';

export async function prepare(page: Page, dark = false, priorWeek = false, priorDay = false) {
  await page.setViewportSize({ width: dark ? 320 : 390, height: dark ? 720 : 844 });
  await page.clock.setFixedTime(new Date('2026-12-16T10:00:00+08:00'));
  await resetApp(page);
  await page.evaluate(async ({ night, priorWeek, priorDay }) => {
    const key = 'lianji.v2.state';
    const s = JSON.parse(localStorage.getItem(key)!);
    Object.assign(s.profile, {
      name: 'PRIVATE-FIXTURE-NAME', heightCm: 175, sex: 'male', birthYear: 1995, activity: 1.375, equipment: 'home',
    });
    Object.assign(s, {
      demoMode: false, activeTemplateId: null, activeTemplateSince: null, occurrences: [], weekGoals: [],
      targetKcal: 2200, targetProtein: 90, customTemplates: [], bodyGoalGrams: null,
      weights: [{ id: 'private-w', grams: 70000, date: '2026-12-15', note: 'PRIVATE-FIXTURE-WEIGHT' }],
      sessions: [],
      foods: ['manual','plan'].map((source, i) => ({
        id: 'private-f-' + i, source, label: 'PRIVATE-FIXTURE-MEAL', slot: i ? 'breakfast' : 'lunch',
        date: '2026-12-15', createdAt: '2026-12-15T03:00:00Z', kcal: i ? 900 : 480, protein: i ? 50 : 24,
      })),
    });
    if (priorDay) s.foods.push({ ...s.foods[0], id: 'prior-day-f', date: '2026-12-14', kcal: 715, protein: 25 });
    if (priorWeek) s.foods.push({ ...s.foods[0], id: 'prior-week-f', date: '2026-12-12' });
    localStorage.setItem('lianji.theme', night ? 'dark' : 'light');
    localStorage.setItem(key, JSON.stringify(s));
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('lianji', 1);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(s, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
      };
      req.onerror = () => reject(req.error);
    });
  }, { night: dark, priorWeek, priorDay });
  await page.reload();
  await expectReady(page);
  await goTab(page, '教练');
  await expect(page.getByRole('region', { name: '教练工作区' })).toBeVisible();
}
