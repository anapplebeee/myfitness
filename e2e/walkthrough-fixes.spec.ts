import { expect, test, type Page } from '@playwright/test';
import { goSeg, goTab, openDataPage, readState, resetApp } from './helpers';

async function writeState(page: Page, patch: (state: Record<string, unknown>) => void): Promise<void> {
  await page.evaluate(async (fn) => {
    const apply = new Function('state', fn) as (state: Record<string, unknown>) => void;
    const raw = localStorage.getItem('lianji.v2.state');
    if (!raw) return;
    const state = JSON.parse(raw) as Record<string, unknown>;
    apply(state);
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
  }, `return (${patch.toString()})(state)`);
  await page.reload();
  await page.waitForSelector('.tabbar', { timeout: 15_000 });
  await page.waitForTimeout(400);
}

async function tabbarTop(page: Page): Promise<number> {
  return page.locator('.tabbar').evaluate((el) => el.getBoundingClientRect().top);
}

async function expectAboveTabbar(page: Page, locator: ReturnType<Page['getByRole']>): Promise<void> {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).toBeTruthy();
  const top = await tabbarTop(page);
  expect(box!.y + box!.height).toBeLessThanOrEqual(top + 1);
}

test.describe('走查修复', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
  });

  test('设置页和导出页滚到底时，危险操作完整露在底栏之上', async ({ page }) => {
    await goTab(page, '我的');
    await goSeg(page, '设置');
    const clearCache = page.getByRole('button', { name: '清理缓存并重新加载' });
    await clearCache.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await expectAboveTabbar(page, clearCache);

    await openDataPage(page);
    const wipe = page.getByRole('button', { name: '清空本机数据' });
    await wipe.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await expectAboveTabbar(page, wipe);
  });

  test('训练页「有一场未结束」保持横向，不被右侧按钮挤成竖排', async ({ page }) => {
    await goTab(page, '训练');
    await goSeg(page, '计划');
    await page.getByTestId('train-blank').click();
    await page.waitForTimeout(800);
    await page.locator('.live .icon-btn[aria-label="返回"]').click();
    await page.waitForTimeout(500);

    const title = page.locator('.page-head__title', { hasText: '有一场未结束' });
    await expect(title).toBeVisible();
    const box = await title.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeGreaterThan(box!.height * 2);

    const styles = await title.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { writingMode: cs.writingMode, height: (el as HTMLElement).offsetHeight, width: (el as HTMLElement).offsetWidth, text: el.textContent };
    });
    expect(styles.writingMode).toBe('horizontal-tb');
    expect(styles.width).toBeGreaterThan(styles.height * 2);
  });

  test('活动量种子为中度 1.55，未设置时显示未设置', async ({ page }) => {
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const select = page.locator('label', { hasText: '日常活动量' }).locator('select');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue('1.55');
    const selected = await select.locator('option:checked').innerText();
    expect(selected).toContain('中度');
    expect(selected).not.toMatch(/(^|[^\d.])1\.5([^\d.]|$)/);

    const state = await readState(page);
    expect((state?.profile as { activity?: number } | undefined)?.activity).toBe(1.55);

    await writeState(page, (s) => {
      const profile = (s.profile ?? {}) as Record<string, unknown>;
      profile.activity = null;
      s.profile = profile;
    });
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const unset = page.locator('label', { hasText: '日常活动量' }).locator('select');
    await expect(unset).toHaveValue('');
    await expect(unset.locator('option:checked')).toHaveText('未设置');

    // 旧种子 1.5 不在选项里，硬刷新后必须显示「中度」而不是空白
    await writeState(page, (s) => {
      const profile = (s.profile ?? {}) as Record<string, unknown>;
      profile.activity = 1.5;
      s.profile = profile;
    });
    await goTab(page, '我的');
    await goSeg(page, '身体');
    const legacy = page.locator('label', { hasText: '日常活动量' }).locator('select');
    await expect(legacy).toHaveValue('1.55');
    await expect(legacy.locator('option:checked')).toContainText('中度');
    const migrated = await readState(page);
    expect((migrated?.profile as { activity?: number } | undefined)?.activity).toBe(1.55);
  });

  test('周目标和饮食月历使用「周一」到「周日」', async ({ page }) => {
    await goTab(page, '周目标');
    await expect(page.getByText('周一', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('周日', { exact: true }).first()).toBeVisible();
    const weekStrip = await page.locator('.week, .plan, body').first().innerText();
    expect(weekStrip).not.toMatch(/(^|\n)一(\n|$)/);

    await goTab(page, '饮食');
    await page.getByRole('button', { name: '打开饮食日历' }).click();
    await page.waitForTimeout(400);
    const cal = page.locator('.fcal__week');
    await expect(cal).toBeVisible();
    await expect(cal).toContainText('周一');
    await expect(cal).toContainText('周日');
    expect(await cal.innerText()).not.toBe('一二三四五六日');
  });

  test('待训练时今日标题带课次名，「去设置目标」落到营养目标', async ({ page }) => {
    const hero = page.locator('.hero__title');
    await expect(hero).toBeVisible();
    // 按真实排课验证标题，而不是根据标题前缀跳过；营养入口在休息日也要测。
    if (await page.locator('.hero[data-state="planned"]').count()) {
      const date = await page.locator('.week [aria-current="date"] time').getAttribute('datetime');
      const state = await readState(page);
      const items = state?.occurrences as { scheduledDate: string; disposition: string; title: string }[];
      const titles = items.filter((item) => item.scheduledDate === date && item.disposition === 'scheduled').map((item) => item.title);
      expect(titles).toContain((await hero.innerText()).trim());
    }

    await writeState(page, (s) => {
      s.targetKcal = null;
    });
    // 矮视口下营养目标在首屏以下，才能抓住「切页回顶盖掉滚动」的竞态
    await page.setViewportSize({ width: 430, height: 700 });
    await goTab(page, '饮食');
    await expect(page.getByRole('button', { name: '去设置目标' })).toBeVisible();
    await page.getByRole('button', { name: '去设置目标' }).click();
    const goals = page.locator('#nutrition-goals');
    await expect(goals).toBeVisible();
    await expect
      .poll(async () => goals.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const tabTop = document.querySelector('.tabbar')?.getBoundingClientRect().top ?? window.innerHeight;
        const headerBottom = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
        return r.top >= headerBottom - 8 && r.top < tabTop && r.bottom > headerBottom + 48;
      }), { timeout: 3000 })
      .toBe(true);
    await expect(goals.getByText('营养目标')).toBeVisible();
  });

  test('示例餐条目展示碳水脂肪，关闭和芯片触控区约 44px', async ({ page }) => {
    await goTab(page, '饮食');
    const oats = page.locator('.recent__body', { hasText: '燕麦片 + 牛奶' });
    await expect(oats).toBeVisible();
    await expect(oats).toContainText('碳 54g');
    await expect(oats).toContainText('脂 12g');
    await expect(oats).not.toContainText('未计');

    const foodChip = page.locator('button.chip').first();
    await expect(foodChip).toBeVisible();
    const chipHit = await foodChip.evaluate((el) => {
      const cs = getComputedStyle(el, '::after');
      const r = el.getBoundingClientRect();
      const top = Number.parseFloat(cs.top) || 0;
      const bottom = Number.parseFloat(cs.bottom) || 0;
      return r.height + Math.abs(top) + Math.abs(bottom);
    });
    expect(chipHit).toBeGreaterThanOrEqual(43);

    const close = page.locator('.demo-banner__close').first();
    if (await close.count()) {
      const box = await close.boundingBox();
      expect(box).toBeTruthy();
      expect(box!.height).toBeGreaterThanOrEqual(43);
      expect(box!.width).toBeGreaterThanOrEqual(43);
    }

    const icon = page.locator('.date-nav .icon-btn').first();
    await expect(icon).toBeVisible();
    const iconBox = await icon.boundingBox();
    expect(iconBox).toBeTruthy();
    expect(iconBox!.height).toBeGreaterThanOrEqual(43);
    expect(iconBox!.width).toBeGreaterThanOrEqual(43);

    const foodDel = page.locator('.meal__del').first();
    await expect(foodDel).toBeVisible();
    const foodDelHit = await foodDel.evaluate((el) => {
      const cs = getComputedStyle(el, '::after');
      const r = el.getBoundingClientRect();
      const insetTop = Number.parseFloat(cs.top) || 0;
      const insetBottom = Number.parseFloat(cs.bottom) || 0;
      const insetLeft = Number.parseFloat(cs.left) || 0;
      const insetRight = Number.parseFloat(cs.right) || 0;
      return {
        width: r.width + Math.abs(insetLeft) + Math.abs(insetRight),
        height: r.height + Math.abs(insetTop) + Math.abs(insetBottom),
      };
    });
    expect(foodDelHit.height).toBeGreaterThanOrEqual(43);
    expect(foodDelHit.width).toBeGreaterThanOrEqual(43);

    await goTab(page, '我的');
    await goSeg(page, '身体');
    const weightDel = page.locator('.meal__del').first();
    await expect(weightDel).toBeVisible();
    const weightDelHit = await weightDel.evaluate((el) => {
      const cs = getComputedStyle(el, '::after');
      const r = el.getBoundingClientRect();
      const insetTop = Number.parseFloat(cs.top) || 0;
      const insetBottom = Number.parseFloat(cs.bottom) || 0;
      const insetLeft = Number.parseFloat(cs.left) || 0;
      const insetRight = Number.parseFloat(cs.right) || 0;
      return {
        width: r.width + Math.abs(insetLeft) + Math.abs(insetRight),
        height: r.height + Math.abs(insetTop) + Math.abs(insetBottom),
      };
    });
    expect(weightDelHit.height).toBeGreaterThanOrEqual(43);
    expect(weightDelHit.width).toBeGreaterThanOrEqual(43);
  });
});
