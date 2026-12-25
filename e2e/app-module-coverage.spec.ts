import { expect, test, type Page } from '@playwright/test';
import type { AppState } from '../src/domain/types';
import { completeOnboardingViaUi, goSeg, goTab, resetApp } from './helpers';

const NOW = '2026-12-14T10:00:00+08:00';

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

async function clearBrowserData(page: Page): Promise<void> {
  await page.evaluate(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    await Promise.all(dbs.map((d) => new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(d.name!);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    })));
  });
}

test.describe('模块覆盖补充：身体、体重与 BMI', () => {
  test('记体重、同日覆盖、删除撤销与身高 BMI 全部走真实界面并持久化', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await page.goto('/');
    await clearBrowserData(page);
    await page.reload();
    await completeOnboardingViaUi(page, { weeklyGoal: 3, keepDemo: false });
    await goTab(page, '我的');

    await expect(page.locator('.empty', { hasText: '还没有体重记录' })).toBeVisible();

    const heightInput = page.locator('.bodyfield', { hasText: '身高 cm' }).locator('input');
    await heightInput.fill('175');
    await heightInput.blur();
    await expect.poll(async () => (await saved(page)).profile.heightCm).toBe(175);

    await page.getByRole('button', { name: '记体重', exact: true }).click();
    await page.locator('.sheet input[inputmode=decimal]').fill('72.5');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.locator('.sheet')).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).weights.map((w) => [w.date, w.grams]))
      .toEqual([['2026-12-14', 72500]]);
    const currentWeightField = page.locator('.bodyfield', { hasText: '按最近一次记录' });
    const bmiField = page.locator('.bodyfield', { hasText: 'BMI（按当前体重）' });
    await expect(currentWeightField).toContainText('72.5');
    await expect(bmiField).toContainText('23.7');
    await expect(page.locator('.bmi')).toContainText('标准区间内');

    // 同一天再次记录会覆盖当天数值，不新增第二条。
    await page.getByRole('button', { name: '记体重', exact: true }).click();
    await page.locator('.sheet input[inputmode=decimal]').fill('71');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect.poll(async () => (await saved(page)).weights.map((w) => [w.date, w.grams]))
      .toEqual([['2026-12-14', 71000]]);
    await expect(page.locator('.weight__row')).toHaveCount(1);
    await expect(page.locator('.weight__row')).toContainText('71.0 kg');
    await expect(bmiField).toContainText('23.2');

    // 删除后 5 秒撤销入口应能恢复同一条记录。
    await page.locator('.weight__row button[aria-label="删除"]').click();
    const undoToast = page.locator('.toast', { hasText: '已删除这条体重记录' });
    await expect(undoToast).toBeVisible();
    await expect.poll(async () => (await saved(page)).weights.length).toBe(0);
    await expect(page.locator('.weight__row')).toHaveCount(0);
    await undoToast.getByRole('button', { name: '撤销' }).click();
    await expect(page.locator('.toast', { hasText: '已恢复' })).toBeVisible();
    await expect.poll(async () => (await saved(page)).weights.map((w) => w.grams)).toEqual([71000]);
    await expect(page.locator('.weight__row')).toContainText('71.0 kg');

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    await goTab(page, '我的');
    await expect(currentWeightField).toContainText('71.0');
    await expect(page.locator('.bmi')).toContainText('标准区间内');
  });
});

test.describe('模块覆盖补充：外观偏好', () => {
  test('主题可显式切换、跟随系统变化并持久化，且不写入业务快照', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await page.emulateMedia({ colorScheme: 'light' });
    await resetApp(page);
    await goTab(page, '我的');
    await goSeg(page, '设置');

    await page.getByRole('button', { name: '深色', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('lianji.theme'))).toBe('dark');
    const stateKeys = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('lianji.v2.state') ?? '{}')));
    expect(stateKeys).not.toContain('theme');

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await goTab(page, '我的');
    await goSeg(page, '设置');
    await expect(page.locator('.seg__item.is-on', { hasText: '深色' })).toBeVisible();

    await page.getByRole('button', { name: '浅色', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('lianji.theme'))).toBe('light');

    await page.getByRole('button', { name: '跟随系统', exact: true }).click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('lianji.theme'))).toBe('system');
  });
});

test.describe('模块覆盖补充：重量单位联动', () => {
  test('教练页切 lb 后训练历史、详情与刷新保持一致，并可切回 kg', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '教练');

    const pr = page.locator('.pr__value').first();
    await expect(pr).toContainText('kg');
    const kgPr = await pr.innerText();
    await page.locator('.coach__unit .seg__item', { hasText: /^lb$/ }).click();
    await expect(page.locator('.coach__unit .seg__item.is-on')).toHaveText('lb');
    expect(await page.evaluate(() => localStorage.getItem('lianji.unit'))).toBe('lb');
    await expect(pr).toContainText('lb');
    expect(await pr.innerText()).not.toBe(kgPr);
    await expect(page.locator('.coach__volume')).toContainText('lb');

    await goTab(page, '训练');
    await goSeg(page, '历史');
    await expect(page.locator('.history__summary')).toContainText('lb');
    await page.locator('button.history__row').first().click();
    const detail = page.locator('.detail');
    await expect(detail).toBeVisible();
    await expect(detail.locator('.detail__summary')).toContainText('lb');
    await detail.getByRole('button', { name: '返回' }).click();

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    await goTab(page, '教练');
    await expect(page.locator('.coach__unit .seg__item.is-on')).toHaveText('lb');
    await expect(page.locator('.pr__value').first()).toContainText('lb');
    await page.locator('.coach__unit .seg__item', { hasText: /^kg$/ }).click();
    await expect(page.locator('.coach__unit .seg__item.is-on')).toHaveText('kg');
    expect(await page.evaluate(() => localStorage.getItem('lianji.unit'))).toBe('kg');
    await expect(page.locator('.pr__value').first()).toContainText('kg');
  });
});

test.describe('模块覆盖补充：训练详情更正', () => {
  test('可更正单组重量与次数并写备注，详情标记、容量和刷新后数据一致', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '训练');
    await goSeg(page, '历史');
    await page.locator('button.history__row').first().click();
    const detail = page.locator('.detail');
    await expect(detail).toBeVisible();

    const editableSet = detail.locator('.set--completed', { hasText: 'kg' }).filter({ hasNotText: '热身' }).first();
    await expect(editableSet).toBeVisible();
    const beforeSummary = await detail.locator('.detail__summary').innerText();
    await editableSet.click();
    const sheet = page.locator('.sheet__panel');
    await expect(sheet).toBeVisible();
    const inputs = sheet.locator('input.input--lg');
    await expect(inputs).toHaveCount(2);
    await inputs.nth(0).fill('123');
    await inputs.nth(1).fill('11');
    await sheet.getByRole('button', { name: '保存更正' }).click();
    await expect(page.locator('.toast', { hasText: '已更正这一组' })).toBeVisible();
    await expect(page.locator('.sheet__panel')).toHaveCount(0);

    const edited = detail.locator('.set--completed', { hasText: '123 kg' }).first();
    await expect(edited).toBeVisible();
    await expect(edited).toContainText('已更正');
    await expect.poll(async () => (await saved(page)).sessions.some((s) =>
      s.exercises.some((ex) => ex.sets.some((set) => set.loadGrams === 123000 && set.reps === 11 && Boolean(set.editedAt))),
    )).toBe(true);
    expect(await detail.locator('.detail__summary').innerText()).not.toBe(beforeSummary);

    const note = page.locator('#session-note');
    await note.fill('膝盖略紧，档位 3');
    await note.blur();
    await expect(page.locator('.toast', { hasText: '备注已保存' })).toBeVisible();
    await expect.poll(async () => (await saved(page)).sessions.some((s) => s.note === '膝盖略紧，档位 3')).toBe(true);

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    await goTab(page, '训练');
    await goSeg(page, '历史');
    await page.locator('button.history__row').first().click();
    const reopened = page.locator('.detail');
    await expect(reopened).toBeVisible();
    await expect(page.locator('#session-note')).toHaveValue('膝盖略紧，档位 3');
    await expect(reopened.locator('.set--completed', { hasText: '123 kg' }).first()).toContainText('已更正');
  });
});

test.describe('模块覆盖补充：模板复制与切换', () => {
  test('复制内置模板生成独立副本，取消编辑不丢副本，切换后生效并跨刷新保留', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '训练');

    const before = await saved(page);
    const customBefore = before.customTemplates?.length ?? 0;
    const activeBefore = before.activeTemplateId;
    await page.locator('.tpl__tool', { hasText: '复制' }).first().click();
    await expect(page.locator('.editor')).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('.toast', { hasText: '已复制为' })).toBeVisible();
    await expect.poll(async () => (await saved(page)).customTemplates.some((t) => t.title.includes('（副本）'))).toBe(true);
    const afterCopy = await saved(page);
    const copy = (afterCopy.customTemplates ?? []).find((t) => t.title.includes('（副本）'));
    expect(copy).toBeTruthy();
    expect((afterCopy.customTemplates ?? []).length).toBe(customBefore + 1);
    expect(afterCopy.activeTemplateId).toBe(activeBefore);
    expect(copy!.days.length).toBeGreaterThan(0);
    expect(copy!.id).not.toBe(activeBefore);

    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.locator('.editor')).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).customTemplates?.length ?? 0).toBe(customBefore + 1);

    // 打开浮层后返回仍在「计划」分段，副本卡片可选并真正生效。
    const copyCard = page.locator('.tpl', { hasText: '（副本）' }).first();
    await expect(copyCard).toBeVisible();
    await copyCard.click();
    await expect.poll(async () => (await saved(page)).activeTemplateId).toBe(copy!.id);
    await expect(copyCard).toHaveClass(/is-on/);

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    await goTab(page, '训练');
    expect((await saved(page)).activeTemplateId).toBe(copy!.id);
    await expect(page.locator('.tpl', { hasText: '（副本）' }).first()).toHaveClass(/is-on/);
  });
});

test.describe('模块覆盖补充：周目标最低目标调整', () => {
  test('调低最低目标记录原因且不改原始承诺数，周页与今日卡同步并持久化', async ({ page }) => {
    await page.clock.setFixedTime(new Date(NOW));
    await resetApp(page);
    await goTab(page, '周目标');

    const before = (await saved(page)).weekGoals.find((g) => g.weekStart === '2026-12-14');
    expect(before).toBeTruthy();
    await page.locator('.goalcard__edit').click();
    const sheet = page.locator('.sheet__panel');
    await expect(sheet).toBeVisible();
    await sheet.locator('input[type=number]').fill('1');
    await sheet.locator('input:not([type=number])').fill('这周出差，先保 1 次');
    await sheet.getByRole('button', { name: '保存目标' }).click();
    await expect(page.locator('.sheet__panel')).toHaveCount(0);

    const after = (await saved(page)).weekGoals.find((g) => g.weekStart === '2026-12-14');
    expect(after?.minimumTarget).toBe(1);
    expect(after?.originalPlannedCount).toBe(before!.originalPlannedCount);
    expect(after?.adjustments.at(-1)?.reason).toBe('这周出差，先保 1 次');
    expect(after?.adjustments.at(-1)?.afterMinimum).toBe(1);
    await expect(page.locator('.goalcard__value')).toContainText('/1');

    await page.getByRole('button', { name: '返回今日' }).click();
    await expect(page.locator('.today')).toBeVisible();
    await expect(page.locator('.week__metric')).toContainText('/ 1 项达成');

    await page.reload();
    await expect(page.locator('.tabbar')).toBeVisible();
    expect((await saved(page)).weekGoals.find((g) => g.weekStart === '2026-12-14')?.minimumTarget).toBe(1);
  });
});