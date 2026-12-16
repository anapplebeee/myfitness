import { expect, test } from '@playwright/test';
import { completeOnboardingViaUi, goTab, readState, startWorkoutFromToday } from './helpers';

/**
 * 不通过 resetApp 预热第二次页面，也不给空闲预取兜底：
 * 仅在线打开一次，完成安装和引导，关页后断网开新页。
 */
test('PWA 首装后可离线冷启、记饮食、保存训练并重开', async ({ page, context }) => {
  await context.addInitScript(() => { window.requestIdleCallback = () => 0; });
  await page.goto('./');
  const install = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const manifestUrl = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;
    const manifest = await (await fetch(manifestUrl)).json();
    const icons = await Promise.all(manifest.icons.map(async (icon: { src: string }) => {
      const response = await fetch(new URL(icon.src, manifestUrl));
      return response.headers.get('content-type');
    }));
    return {
      start: new URL(manifest.start_url, manifestUrl).href,
      scope: new URL(manifest.scope, manifestUrl).href,
      worker: registration.scope,
      icons,
    };
  });
  expect(install.start).toBe(page.url());
  expect(install.scope).toBe(page.url());
  expect(install.worker).toBe(page.url());
  expect(install.icons).toEqual(['image/png', 'image/png', 'image/png']);
  await completeOnboardingViaUi(page, { keepDemo: false });
  const datasetId = (await readState(page))?.datasetId;
  expect(datasetId).toBeTruthy();
  await page.close();

  await context.setOffline(true);
  const offline = await context.newPage();
  const errors: string[] = [];
  offline.on('pageerror', (error) => errors.push(error.message));
  const response = await offline.goto(install.start + '#train');
  expect(response?.fromServiceWorker()).toBe(true);
  await expect(offline.getByTestId('train-blank')).toBeVisible();

  await goTab(offline, '饮食');
  await offline.getByRole('button', { name: '添加' }).first().click();
  await offline.getByPlaceholder('热量 kcal').fill('482');
  await offline.getByPlaceholder('蛋白 g').fill('36');
  await offline.locator('.manual__go').click();
  await expect.poll(async () => (await readState(offline))?.foods).toMatchObject([{ kcal: 482 }]);

  await goTab(offline, '今日');
  await startWorkoutFromToday(offline);
  const inputs = offline.locator('.set:not(.set--warmup) .set__input');
  await inputs.nth(0).fill('90');
  await inputs.nth(1).fill('5');
  await offline.locator('.set:not(.set--warmup) .set__check').first().click();
  await expect(offline.getByText('已保存').first()).toBeVisible();

  await offline.goto(install.start + '#data');
  await offline.reload();
  await expect(offline.locator('.data__count')).toBeVisible();
  const state = await readState(offline);
  expect(state?.datasetId).toBe(datasetId);
  expect(state?.foods).toMatchObject([{ kcal: 482 }]);
  expect(state?.sessions).toMatchObject([{
    status: 'active',
    exercises: expect.arrayContaining([expect.objectContaining({
      sets: expect.arrayContaining([expect.objectContaining({ loadGrams: 90000, reps: 5 })]),
    })]),
  }]);
  expect(errors).toEqual([]);
});
