import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi, expectReady, goSeg, goTab, readState, resetApp } from './helpers';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

async function begin(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
}

async function view(page: Page, width: number, theme: 'light' | 'dark'): Promise<void> {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function fit(page: Page, selector: string): Promise<void> {
  const bad = await page.locator(selector).evaluateAll((els) => els.filter((el) => {
    const rect = el.getBoundingClientRect();
    return rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1;
  }).map(el => el.className));
  expect(bad).toEqual([]);
}

for (const [width, theme] of [[320, 'dark'], [390, 'light'], [430, 'dark']] as const) {
  test(`审阅优先，编辑可到达；${width}px ${theme} 底栏不遮保存`, async ({ page }) => {
    await view(page, width, theme);
    await begin(page);
    const before = await readState(page);
    await goTab(page, '教练');
    await page.getByRole('button', { name: '选择训练日' }).click();
    const choice = page.locator('.local-draft');
    await choice.getByRole('checkbox', { name: '周二', exact: true }).check();
    await choice.getByRole('checkbox', { name: '周六', exact: true }).check();
    await choice.getByRole('checkbox', { name: /可以使用健身房器材/ }).check();
    await choice.getByRole('button', { name: '预览训练草稿' }).click();
    const editor = page.locator('.editor');
    await expect(editor.getByRole('heading', { name: '审阅训练草稿' })).toBeVisible();
    await expect(page.locator('.tabbar, .topbar')).toHaveCount(0);
    await expect(editor.locator('.editor__exercise-list li')).toHaveCount(4);
    await expect(editor.locator('.editor__exercise-list li').first()).toContainText('杠铃深蹲');
    await fit(page, '.editor__head, .editor__overview, .editor__day-grid, .editor__preview, .editor__actions');
    const save = editor.getByRole('button', { name: '保存为未启用模板', exact: true });
    await expect(save).toBeInViewport();
    expect((await save.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    await editor.getByRole('button', { name: /周六/ }).click();
    await expect(editor.locator('.editor__preview-head h2')).toHaveText('全身 B');
    await editor.getByRole('button', { name: '编辑草稿', exact: true }).click();
    const title = editor.getByLabel('模板名称', { exact: true });
    await expect(title).toBeVisible();
    await title.fill('排期预览测试');
    await editor.getByRole('button', { name: '回到预览', exact: true }).click();
    await expect(editor.locator('.editor__overview h2')).toHaveText('排期预览测试');
    await save.click();
    await expect(page.getByText('已保存到我的模板，未启用')).toBeVisible();
    await expect.poll(async () => ((await readState(page))?.customTemplates as {title:string}[]).map(t=>t.title)).toContain('排期预览测试');
    const after = await readState(page);
    expect(after?.activeTemplateId).toBe(before?.activeTemplateId);
    expect(after?.occurrences).toEqual(before?.occurrences);
  });
}

test('估算按钮把焦点带到预览标题，适用范围与两个操作在三种尺寸均可到达', async ({ page }) => {
  await view(page, 390, 'light');
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await resetApp(page);
  await page.evaluate(async () => {
    const storage = 'lianji.v2.state';
    const state = JSON.parse(localStorage.getItem(storage)!);
    Object.assign(state.profile, { heightCm: 176, sex: 'male', birthYear: 1996, activity: 1.55 });
    localStorage.setItem(storage, JSON.stringify(state));
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('lianji', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('state', 'readwrite');
        tx.objectStore('state').put(state, 'app');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.reload();
  await expectReady(page);
  const demo = page.locator('.demo-banner__close');
  if (await demo.isVisible()) await demo.click();
  await goTab(page, '我的');
  await goSeg(page, '身体');
  await page.getByRole('button', { name: '按身体数据估算' }).click();
  const proposal = page.getByTestId('nutrition-draft');
  const heading = proposal.getByRole('heading', { name: '估算预览' });
  await expect(heading).toBeFocused();
  const start = await heading.boundingBox();
  const appHead = await page.locator('.topbar').boundingBox();
  expect(start!.y).toBeGreaterThanOrEqual(appHead!.height - 1);
  expect(start!.y).toBeLessThan(220);
  const confirm = proposal.getByRole('button', { name: '采纳估算' });
  await expect(confirm).toBeDisabled();
  await expect(proposal).toContainText('以下情况不适用');
  await proposal.getByRole('checkbox', { name: /我已成年/ }).check();

  for (const [width, theme] of [[320, 'dark'], [390, 'light'], [430, 'dark']] as const) {
    await view(page, width, theme);
    await fit(page, '.nutrition-proposal__review, .nutrition-proposal__comparison, .nutrition-proposal__metric, .nutrition-proposal__decisions');
    await expect(proposal).toContainText('未设置 →');
    await expect(confirm).toBeEnabled();
    expect((await confirm.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await proposal.getByRole('button', { name: '取消估算' }).click();
  await expect(proposal).toHaveCount(0);
  expect((await readState(page))?.targetKcal).toBeNull();
  expect((await readState(page))?.targetProtein).toBeNull();
});

test('实练表已录和待录的两列数字对齐，短视口下保留总结与键盘焦点', async ({ page }) => {
  await begin(page);
  await page.getByTestId('today-hero-primary').click();
  const weight = page.getByLabel('杠铃卧推 第 1 组 重量（kg）', { exact: true });
  const reps = page.getByLabel('杠铃卧推 第 1 组 次数', { exact: true });
  await weight.fill('42.5');
  await weight.press('Enter');
  await expect(reps).toBeFocused();
  await reps.fill('6');
  await page.getByRole('button', { name: '完成第 1 组', exact: true }).click();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');

  for (const [width, theme] of [[320, 'dark'], [390, 'light'], [430, 'dark']] as const) {
    await view(page, width, theme);
    await fit(page, '.live__head, .live__panel, .set, .sets__head, .live__actions');
    const cols = await page.locator('.sets').evaluate((table) => {
      const center = (el: Element) => { const r = el.getBoundingClientRect(); return r.x + r.width / 2; };
      return {
        recorded: Array.from(table.querySelectorAll('.set--completed .set__recorded strong')).map(center),
        pending: Array.from(table.querySelectorAll('.set.is-current input')).map(center),
      };
    });
    expect(cols.recorded).toHaveLength(2);
    expect(cols.pending).toHaveLength(2);
    for (let i = 0; i < 2; i++) expect(Math.abs(cols.recorded[i]! - cols.pending[i]!)).toBeLessThan(1);
    const rect = await page.locator('.set.is-current .set__check').boundingBox();
    expect(rect!.width).toBeGreaterThanOrEqual(44);
    expect(rect!.height).toBeGreaterThanOrEqual(44);
  }
  await page.locator('html').evaluate(el => el.style.setProperty('--workflow-safe-bottom', '26px'));
  await page.locator('.live__finish').click();
  const summary = page.getByRole('dialog', { name: '本场总结' });
  await expect(summary).toBeVisible();
  await page.setViewportSize({ width: 320, height: 445 });
  const note = summary.getByLabel('训练备注（可选）');
  await note.fill('合成测试备注');
  await expect(note).toBeFocused();
  await expect(summary.locator('.sheet__panel')).toHaveCSS('padding-bottom', '26px');
  await summary.getByRole('button', { name: '继续练', exact: true }).click();
  await expect(summary).toHaveCount(0);
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');
});
