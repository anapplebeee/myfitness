import { test, expect } from '@playwright/test';
import { expectReady, goSeg, goTab, openDataPage, readState, resetApp } from './helpers';

test('删除有历史的自定义动作后仍能下载并还原本机备份', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '训练');
  await page.getByTestId('train-blank').click();
  await page.locator('.chip', { hasText: '加动作' }).first().click();
  await page.getByTestId('custom-ex-open').click();
  const name = '自定义深蹲回归';
  await page.getByTestId('custom-ex-name').fill(name);
  await page.getByTestId('custom-ex-save').click();
  await page.getByLabel(name + ' 第 1 组 重量（kg）', { exact: true }).fill('40');
  await page.getByLabel(name + ' 第 1 组 次数', { exact: true }).fill('8');
  await page.getByRole('button', { name: '完成第 1 组', exact: true }).click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/3 组');
  await page.getByRole('button', { name: '结束训练' }).click();
  await page.getByRole('button', { name: '确认结束' }).click();
  await expect(page.locator('.live')).toHaveCount(0);
  await goTab(page, '训练');
  await goSeg(page, '动作库');
  const row = page.locator('.lib__btn', { hasText: name });
  await row.click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect(row).toHaveCount(0);
  await openDataPage(page);
  const before = (await readState(page))!;
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '下载备份文件' }).click();
  const stream = await (await downloaded).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  expect(buffer.toString()).not.toContain(name);
  await page.setInputFiles('input[type=file]', { name: 'history.json', mimeType: 'application/json', buffer });
  await expect(page.locator('.preview, .issues--bad')).toBeVisible();
  await expect(page.locator('.issues--bad')).toHaveCount(0);
  await page.getByRole('button', { name: '替换', exact: true }).click();
  await page.locator('.credit__box').check();
  await page.getByRole('button', { name: '确认替换', exact: true }).click();
  await expect(page.getByRole('button', { name: '恢复到替换前' })).toBeVisible();
  await page.reload();
  await expectReady(page);
  expect((await readState(page))?.sessions).toEqual(before.sessions);
  await goTab(page, '训练');
  await goSeg(page, '动作库');
  await page.getByRole('button', { name: '自定义', exact: true }).first().click();
  await expect(page.locator('.lib__btn')).toHaveCount(0);
});

test('饮水目标留空后重启保持清除，不把默认参考量当作用户目标', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  await page.getByRole('checkbox', { name: /喝水提醒/ }).check();
  const target = page.getByPlaceholder('默认参考 2000');
  await target.fill('2500');
  await target.blur();
  await expect.poll(async () => (await readState(page))?.waterGoalMl).toBe(2500);
  await target.fill('');
  await target.blur();
  await expect.poll(async () => (await readState(page))?.waterGoalMl).not.toBe(2500);
  await page.reload();
  await expectReady(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  await expect(target).toHaveValue('');
});

test('镜像超额后主库读取短暂失败，重试恢复最近值而不载入旧镜像', async ({ page }) => {
  await resetApp(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'lianji.v2.state' && value.length > 100) throw new DOMException('full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  const weekly = page.locator('.me input[type=number][max="7"]');
  await weekly.fill('6');
  await weekly.blur();
  await expect.poll(async () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const req = indexedDB.open('lianji', 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('state', 'readonly');
      const get = tx.objectStore('state').get('app');
      tx.oncomplete = () => { db.close(); resolve(get.result.weeklyGoal); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }))).toBe(6);
  const mirror = await readState(page);
  expect(mirror?.weeklyGoal).not.toBe(6);
  // 主库第一次读取失败，用户点重试后恢复。保留真实持久化内容。
  await page.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args: Parameters<typeof open>) {
      if (args[0] === 'lianji') {
        IDBFactory.prototype.open = open;
        throw new DOMException('unavailable', 'InvalidStateError');
      }
      return open.apply(this, args);
    };
  });
  await page.reload();
  await expect(page.locator('.boot-error, .tabbar')).toBeVisible();
  await expect(page.locator('.tabbar')).toHaveCount(0);
  expect(await readState(page)).toEqual(mirror);
  await page.getByRole('button', { name: '重试读取' }).click();
  await expectReady(page);
  await goTab(page, '我的');
  await goSeg(page, '设置');
  await expect(weekly).toHaveValue('6');
});
