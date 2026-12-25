import { expect, test } from '@playwright/test';
import { goSeg, goTab, readState, resetApp } from './helpers';

test('网页重启时先恢复提醒开关；未授权不弹框，已授权也不发送关闭的训练提醒', async ({ page }) => {
  await page.addInitScript(() => {
    // 本测试只模拟浏览器的通知 API，不触发真实授权或操作系统弹窗。
    Object.defineProperty(window, 'Notification', { configurable: true, value: class {
      static get permission() { return sessionStorage.getItem('test:permission') ?? 'denied'; }
      static requestPermission() {
        sessionStorage.setItem('test:requested', 'yes');
        return Promise.resolve('denied');
      }
      constructor(title: string) {
        const messages = JSON.parse(sessionStorage.getItem('test:notification') ?? '[]');
        sessionStorage.setItem('test:notification', JSON.stringify([...messages, title]));
      }
    } });
  });
  await page.clock.setFixedTime(new Date('2026-12-16T19:00:00+08:00'));
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  await expect(page.locator('.reminder__foot')).toContainText('已拒绝');
  const workout = page.locator('.reminder__row', { hasText: '训练提醒' }).locator('input[type=checkbox]');
  await workout.uncheck();
  await expect.poll(async () => (await readState(page))?.reminders).toMatchObject({ workoutEnabled: false });
  expect(await page.evaluate(() => sessionStorage.getItem('test:requested'))).toBeNull();

  await page.evaluate(() => sessionStorage.setItem('test:permission', 'granted'));
  await page.reload();
  await goSeg(page, '设置');
  await expect(page.locator('.reminder__foot')).toContainText('已允许');
  await expect(workout).not.toBeChecked();
  const notices = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('test:notification') ?? '[]'));
  expect(await notices()).toEqual(['该喝水了']);

  // 正向对照：同一时刻重新打开且启用，网页应能正常提醒。
  await workout.check();
  await expect.poll(async () => (await readState(page))?.reminders).toMatchObject({ workoutEnabled: true });
  await page.reload();
  await expect.poll(notices).toEqual(['该喝水了', '该训练了']);
});

test('存储故障时休息提醒保持关闭，设置页明确提示没有保存', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  const rest = page.locator('.reminder__row', { hasText: '组间休息提醒' }).locator('input[type=checkbox]');
  await expect(rest).toBeChecked();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lianji.restNotify') throw new DOMException('Storage unavailable', 'QuotaExceededError');
      write.call(this, key, value);
    };
  });
  await rest.uncheck();
  await expect(page.getByText('休息提醒已临时关闭', { exact: false })).toBeVisible();
  await rest.click();
  await expect(rest).not.toBeChecked();
  await expect(page.getByText('休息提醒偏好未保存', { exact: false })).toBeVisible();
});

test('设置页拒绝越界的每周目标并回填，不破坏后续导出/导入', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  const weekly = page.locator('.card', { hasText: '训练偏好' }).locator('input[type=number]').first();
  const before = await weekly.inputValue();
  await weekly.fill('8');
  await weekly.blur();
  await expect(weekly).toHaveValue(before);
  await expect(page.locator('.toast', { hasText: '1–7' })).toBeVisible();
  expect((await readState(page))?.weeklyGoal).toBe(Number(before));

  const next = before === '3' ? '4' : '3';
  await weekly.fill(next);
  await weekly.blur();
  await expect(weekly).toHaveValue(next);
  await expect.poll(async () => (await readState(page))?.weeklyGoal).toBe(Number(next));
  expect(((await readState(page))?.profile as Record<string, unknown>).weeklyTarget).toBe(Number(next));
});

test('喝水提醒开始时间晚于结束时间时回填并提示，修正后保存', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  const start = page.locator('.reminder__grid input[type=time]').nth(0);
  const end = page.locator('.reminder__grid input[type=time]').nth(1);
  await expect(start).toHaveValue('09:00');
  await expect(end).toHaveValue('21:00');
  await start.fill('22:00');
  await start.blur();
  await expect(start).toHaveValue('09:00');
  await expect(page.locator('.toast', { hasText: '开始时间需早于结束时间' })).toBeVisible();
  expect((await readState(page))?.reminders).toMatchObject({ waterStart: '09:00', waterEnd: '21:00' });

  await start.fill('08:00');
  await start.blur();
  await expect(start).toHaveValue('08:00');
  await expect.poll(async () => ((await readState(page))?.reminders as Record<string, unknown>)?.waterStart).toBe('08:00');
});
