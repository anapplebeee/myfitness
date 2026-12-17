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
