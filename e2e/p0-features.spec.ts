import { expect, test, type Page } from '@playwright/test';
import { goSeg, goTab, readState, resetApp } from './helpers';

async function startBlankWorkout(page: Page): Promise<void> {
  await goTab(page, '训练');
  await goSeg(page, '计划');
  await page.getByTestId('train-blank').click();
  await page.waitForTimeout(1000);
}

async function addExerciseBySearch(page: Page, keyword: string, name: string): Promise<void> {
  const opener = page.locator('.chip', { hasText: /加动作|换动作/ }).first();
  await expect(opener).toBeVisible();
  await opener.click();
  await page.waitForTimeout(400);
  const search = page.locator('.sheet__panel input[type=search]');
  await expect(search).toBeVisible();
  await search.fill(keyword);
  await page.waitForTimeout(400);
  const item = page.locator('.picker__item', { hasText: name }).first();
  await expect(item).toBeVisible();
  await item.click();
  await page.waitForTimeout(700);
}

async function fillAndCompleteFirstWorkSet(page: Page, load: string, reps: string): Promise<void> {
  const row = page.locator('.set:not(.set--warmup)').first();
  await expect(row).toBeVisible({ timeout: 10_000 });
  const inputs = row.locator('.set__input');
  await inputs.nth(0).fill(load);
  await inputs.nth(1).fill(reps);
  await row.locator('.set__check').click();
  await page.waitForTimeout(800);
}

test.describe('P0 训练现场', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
  });

  test('完成工作组时，刷新最大负荷会给出 PR 提示，首组波动仍只提示已保存', async ({ page }) => {
    await startBlankWorkout(page);
    await addExerciseBySearch(page, '深蹲', '杠铃深蹲');

    await fillAndCompleteFirstWorkSet(page, '20', '5');
    await expect(page.locator('.toast__text', { hasText: '已保存本组' })).toBeVisible();
    await expect(page.getByText('新的最大负荷')).toHaveCount(0);

    const second = page.locator('.set:not(.set--warmup)').nth(1);
    await expect(second).toBeVisible();
    await second.locator('.set__input').nth(0).fill('200');
    await second.locator('.set__input').nth(1).fill('5');
    await second.locator('.set__check').click();
    await page.waitForTimeout(800);
    await expect(page.locator('.toast__text', { hasText: '新的最大负荷' })).toBeVisible();
  });

  test('动作名旁「换」先给出等价替代，只改本场且新动作不继承负荷', async ({ page }) => {
    await startBlankWorkout(page);
    await addExerciseBySearch(page, '深蹲', '杠铃深蹲');
    await fillAndCompleteFirstWorkSet(page, '80', '5');

    const before = await readState(page);
    const templateId = before?.activeTemplateId;
    const customTemplates = JSON.stringify(before?.customTemplates ?? []);

    await page.locator('.live__swap').click();
    await page.waitForTimeout(400);
    await expect(page.getByText('换等价动作')).toBeVisible();
    await expect(page.getByText('建议替换')).toBeVisible();
    const suggestionCount = await page.evaluate(() => {
      const root = document.querySelector('.picker');
      if (!root) return 0;
      let counting = false;
      let n = 0;
      for (const el of Array.from(root.children)) {
        if (el.classList.contains('picker__section')) {
          if (el.textContent?.includes('建议替换')) {
            counting = true;
            continue;
          }
          break;
        }
        if (counting && el.classList.contains('picker__item')) n += 1;
      }
      return n;
    });
    expect(suggestionCount).toBeGreaterThan(0);
    expect(suggestionCount).toBeLessThanOrEqual(3);
    const suggestedGoblet = page
      .locator('.picker__section', { hasText: '建议替换' })
      .locator('xpath=following-sibling::button[contains(., "高脚杯深蹲")][1]');
    await expect(suggestedGoblet).toBeVisible();
    await suggestedGoblet.click();
    await page.waitForTimeout(700);
    await expect(page.getByText('已更新本场动作，仅影响本次')).toBeVisible();
    await expect(page.getByText('高脚杯深蹲').first()).toBeVisible();

    const after = await readState(page);
    const sessions = (after?.sessions as Array<{
      status?: string;
      templateId?: string | null;
      exercises?: Array<{
        exerciseId: string;
        sets: Array<{ status: string; loadGrams: number | null; reps: number | null }>;
      }>;
    }>) ?? [];
    const live = sessions.find((s) => s.status === 'active') ?? sessions[sessions.length - 1];
    expect(live?.exercises?.some((ex) => ex.exerciseId === 'bb-squat' && ex.sets.some((set) => set.status === 'completed'))).toBe(true);
    const swapped = live?.exercises?.find((ex) => ex.exerciseId === 'goblet-squat');
    expect(swapped).toBeTruthy();
    expect(swapped?.sets.every((set) => set.loadGrams === null && set.status === 'planned')).toBe(true);
    expect(after?.activeTemplateId).toBe(templateId);
    expect(JSON.stringify(after?.customTemplates ?? [])).toBe(customTemplates);
  });
});

test.describe('P0 提醒文案', () => {
  test('网页端说明页面开着才有效，不再承诺关闭也能提醒，打开提醒也不弹出自启动引导', async ({ page }) => {
    await resetApp(page);
    await goTab(page, '我的');
    await goSeg(page, '设置');

    const settings = page.locator('.card', { hasText: '提醒与饮水' });
    await expect(settings).toBeVisible();
    await expect(settings.getByText('页面开着才有效').first()).toBeVisible();
    await expect(settings).toContainText('自启动');
    await expect(page.getByText('关闭也能提醒')).toHaveCount(0);
    await expect(page.getByText('请允许自启动与后台运行')).toHaveCount(0);

    const workout = page.locator('label', { hasText: '训练提醒' }).locator('input[type=checkbox]');
    if (await workout.isChecked()) {
      await workout.click();
      await page.waitForTimeout(200);
    }
    await workout.click();
    await page.waitForTimeout(400);
    await expect(page.getByText('请允许自启动与后台运行')).toHaveCount(0);

    const rest = page.locator('label', { hasText: '组间休息提醒' }).locator('input[type=checkbox]');
    if (!(await rest.isChecked())) {
      await rest.click();
      await page.waitForTimeout(400);
    }
    await expect(page.getByText('请允许自启动与后台运行')).toHaveCount(0);
  });
});

test.describe('P0 饮食常用路径', () => {
  test.beforeEach(async ({ page }) => {
    await resetApp(page);
    await goTab(page, '饮食');
  });

  test('可从常吃一键添加上次份量', async ({ page }) => {
    const before = await readState(page);
    const beforeCount = ((before?.foods as unknown[]) ?? []).length;

    await page.getByRole('button', { name: '添加' }).first().click();
    await page.waitForTimeout(500);
    await expect(page.locator('.sheet__panel .label', { hasText: '常吃' })).toBeVisible();
    const chip = page.locator('.sheet__panel .frequent__row .chip').first();
    await expect(chip).toBeVisible();
    const label = (await chip.innerText()).trim();
    await chip.click();
    await page.waitForTimeout(700);

    const after = await readState(page);
    expect(((after?.foods as unknown[]) ?? []).length).toBeGreaterThan(beforeCount);
    const foods = (after?.foods as Array<{ label: string }>) ?? [];
    expect(foods.some((item) => item.label.includes(label) || label.includes(item.label.split(' ')[0] ?? ''))).toBe(true);
  });

  test('可复制昨日整日或某一餐', async ({ page }) => {
    await page.getByRole('button', { name: '前一天' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '添加' }).first().click();
    await page.waitForTimeout(500);
    const search = page.locator('.sheet__panel input[type=search], .sheet__panel input').first();
    await search.fill('鸡胸');
    await page.waitForTimeout(400);
    await page.locator('.add__item').first().click();
    await page.waitForTimeout(500);
    const confirm = page.getByRole('button', { name: /记录|添加|确认/ }).last();
    if (await confirm.count()) {
      await confirm.click();
      await page.waitForTimeout(800);
    }

    await page.locator('.date-nav__label').click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '复制昨日' }).click();
    await page.waitForTimeout(800);
    await expect(page.getByText(/已复制/)).toBeVisible();

    const after = await readState(page);
    const foods = (after?.foods as Array<{ date: string; label: string; slot?: string }>) ?? [];
    const today = foods
      .map((item) => item.date)
      .sort()
      .at(-1);
    expect(foods.some((item) => item.date === today && item.label.includes('鸡胸'))).toBe(true);

    await page.getByRole('button', { name: '复制上次' }).first().click();
    await page.waitForTimeout(700);
    await expect(page.locator('.toast__text', { hasText: /已复制上次这一餐|没有可复制的记录/ })).toBeVisible();
  });

  test('可新建自定义食物，进入本机库并参与搜索', async ({ page }) => {
    await page.getByRole('button', { name: '添加' }).first().click();
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: '新建自定义食物' }).click();
    await expect(page.getByRole('heading', { name: '新建自定义食物' })).toBeVisible();

    const panel = page.locator('.sheet__panel');
    await panel.getByPlaceholder('例如 番茄炒蛋').fill('E2E番茄炒蛋');
    await panel.getByPlaceholder('热量 kcal').fill('140');
    await panel.getByPlaceholder('蛋白 g').fill('8');
    await panel.getByPlaceholder('碳水 g').fill('10');
    await panel.getByPlaceholder('脂肪 g').fill('7');
    await page.getByRole('button', { name: '保存并选用' }).click();
    await page.waitForTimeout(700);
    await expect(page.getByText('已保存到本机食物库')).toBeVisible();

    const confirm = page.getByRole('button', { name: /记录|添加|确认/ }).last();
    if (await confirm.count()) {
      await confirm.click();
      await page.waitForTimeout(800);
    }

    const afterAdd = await readState(page);
    const custom = (afterAdd?.customFoods as Array<{ name: string }>) ?? [];
    expect(custom.some((food) => food.name === 'E2E番茄炒蛋')).toBe(true);
    const foods = (afterAdd?.foods as Array<{ label: string }>) ?? [];
    expect(foods.some((item) => item.label.includes('番茄炒蛋'))).toBe(true);

    await page.getByRole('button', { name: '添加' }).nth(1).click();
    await page.waitForTimeout(500);
    const search = page.locator('.sheet__panel input[type=search], .sheet__panel input').first();
    await search.fill('E2E番茄');
    await page.waitForTimeout(400);
    await expect(page.locator('.add__item', { hasText: 'E2E番茄炒蛋' })).toBeVisible();
  });
});
