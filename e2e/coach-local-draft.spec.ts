import { expect, test, type Page } from '@playwright/test';
import { goTab, readState, resetApp } from './helpers';

async function review(page: Page): Promise<void> {
  await page.getByRole('button', { name: '选择训练日' }).click();
  const card = page.locator('.local-draft');
  await card.getByRole('checkbox', { name: '周二', exact: true }).check();
  await card.getByRole('checkbox', { name: '周六', exact: true }).check();
  await expect(card.getByRole('button', { name: '预览训练草稿' })).toBeDisabled();
  await card.getByRole('checkbox', { name: /可以使用健身房器材/ }).check();
  await card.getByRole('button', { name: '预览训练草稿' }).click();
  await expect(page.locator('.editor')).toBeVisible();
  await expect(page.locator('.editor')).toContainText('不会自动启用');
}

async function primarySnapshot(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(() => new Promise<Record<string, unknown>>((resolve, reject) => {
    const req = indexedDB.open('lianji', 1);
    req.onsuccess = () => {
      const db = req.result;
      const get = db.transaction('state', 'readonly').objectStore('state').get('app');
      get.onsuccess = () => { db.close(); resolve(get.result); };
      get.onerror = () => { db.close(); reject(get.error); };
    };
    req.onerror = () => reject(req.error);
  }));
}

test.describe('本机教练草稿', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
    await goTab(page, '教练');
  });

  test('不配置模型可审阅，保存不启用且只多一个草稿模板', async ({ page, baseURL }) => {
    // Browser pages can fetch the bundled local editor, but not third-party traffic.
    const origin = new URL(baseURL!).origin;
    const external: string[] = [];
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (new URL(url).origin === origin) await route.continue();
      else { external.push(url); await route.abort(); }
    });
    const before = await primarySnapshot(page);
    await review(page);
    expect((await primarySnapshot(page)).customTemplates).toEqual(before.customTemplates);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.locator('.editor')).toHaveCount(0);
    expect((await primarySnapshot(page)).customTemplates).toEqual(before.customTemplates);

    await review(page);
    await page.getByRole('button', { name: '保存为未启用模板' }).first().click();
    await expect(page.getByText('已保存到我的模板，未启用')).toBeVisible();
    await page.reload();
    const saved = await primarySnapshot(page);
    expect(saved.customTemplates).toMatchObject([{ daysPerWeek: 2, days: [{ slot: 1 }, { slot: 5 }] }]);
    expect((await readState(page))?.customTemplates).toEqual(saved.customTemplates);
    for (const k of ['activeTemplateId', 'occurrences', 'weekGoals', 'weeklyGoal', 'sessions', 'weights', 'foods']) {
      expect(saved[k]).toEqual(before[k]);
    }
    expect(external).toEqual([]);
  });

  test('两份存储都无法写入时不报成功，可以原地重试且不会复制', async ({ page }) => {
    const before = await primarySnapshot(page);
    await review(page);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      const write = Storage.prototype.setItem;
      Object.assign(window, { restoreCoachTestStorage: () => {
        IDBObjectStore.prototype.put = put;
        Storage.prototype.setItem = write;
      } });
      IDBObjectStore.prototype.put = function(value, key) {
        if (this.name === 'state' && key === 'app') throw new DOMException('fixture quota', 'QuotaExceededError');
        return put.call(this, value, key);
      };
      Storage.prototype.setItem = function(key, value) {
        if (key === 'lianji.v2.state') throw new DOMException('fixture quota', 'QuotaExceededError');
        write.call(this, key, value);
      };
    });

    await page.getByRole('button', { name: '保存为未启用模板' }).first().click();
    await expect(page.locator('.editor')).toContainText('这次保存尚未确认');
    await expect(page.getByText('已保存到我的模板，未启用')).toHaveCount(0);
    expect((await primarySnapshot(page)).customTemplates).toEqual(before.customTemplates);
    expect((await readState(page))?.customTemplates).toEqual(before.customTemplates);

    await page.evaluate(() => (window as typeof window & { restoreCoachTestStorage: () => void }).restoreCoachTestStorage());
    await page.getByRole('button', { name: '保存为未启用模板' }).first().click();
    await expect(page.getByText('已保存到我的模板，未启用')).toBeVisible();
    const saved = await primarySnapshot(page);
    expect(saved.customTemplates).toHaveLength(1);
    for (const k of ['activeTemplateId', 'occurrences', 'weekGoals', 'sessions']) {
      expect(saved[k]).toEqual(before[k]);
    }
  });
});
