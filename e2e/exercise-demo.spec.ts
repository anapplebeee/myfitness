import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi, goSeg, goTab, readState } from './helpers';

test.use({
  hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2, reducedMotion: 'no-preference',
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function start(page: Page) {
  await page.clock.install({ time: new Date('2026-12-07T12:00:00+08:00') });
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  await page.getByTestId('today-hero-primary').tap();
  await expect(page.getByTestId('live-demo')).toBeInViewport();
}

test('进训练自动循环；暂停与半速不写记录，切换动作只播放当前项，做完收起', async ({ page }) => {
  await start(page);
  const player = page.locator('[data-inline-movement]');
  await expect(player).toHaveCount(1);
  await expect(player).toHaveAttribute('data-inline-movement', 'bb-bench');
  await expect(player).toBeInViewport();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => (await readState(page))?.sessions).toMatchObject([{ status: 'active' }]);
  const before = (await readState(page))?.sessions;
  const svg = player.getByRole('img');
  const pose = await svg.innerHTML();
  await expect.poll(() => svg.innerHTML()).not.toBe(pose);
  const phase = player.locator('.motion__now strong');
  await expect(phase).toHaveText('向上推起');
  await expect(phase).toHaveText('控制下放');
  await button(page, '暂停循环').tap();
  const frozen = await svg.innerHTML();
  await button(page, '循环半速').tap();
  await expect(button(page, '循环半速')).toHaveAttribute('aria-pressed', 'true');
  await page.clock.runFor(300);
  expect(await svg.innerHTML()).toBe(frozen);
  await page.locator('.rail button', { hasText: '杠铃划船' }).tap();
  await expect(player).toHaveCount(1);
  await expect(player).toHaveAttribute('data-inline-movement', 'bb-row');
  const row = await svg.innerHTML();
  await expect.poll(() => svg.innerHTML()).not.toBe(row);
  expect((await readState(page))?.sessions).toEqual(before);
  for (let i = 1; i <= 4; i++) {
    await button(page, `跳过第 ${i} 组`).tap();
  }
  await expect(player).toHaveCount(0);
  await page.locator('.live__next').tap();
  await expect(player).toBeInViewport();
  await expect(button(page, '暂停循环')).toBeVisible();
});

test('训练中暂停、分步、半速和返回不丢草稿、不停休息计时；下一动作切换示范', async ({ page }) => {
  await start(page);
  await page.getByLabel('杠铃卧推 第 1 组 重量（kg）', { exact: true }).fill('42.5');
  await page.getByLabel('杠铃卧推 第 1 组 次数', { exact: true }).fill('6');
  await button(page, '完成第 1 组').tap();
  const draft = page.getByLabel('杠铃卧推 第 2 组 重量（kg）', { exact: true });
  await draft.fill('45');
  await expect(page.locator('.rest__time')).toBeVisible();
  // 等待工作组和休息截止时间共同落盘，再比较演示操作前后的记录。
  await expect.poll(async () => (await readState(page))?.sessions).toMatchObject([{
    status: 'active', restEndsAt: expect.any(String),
  }]);
  const before = (await readState(page))?.sessions;
  await page.getByTestId('live-demo').tap();
  const panel = page.getByRole('dialog', { name: '杠铃卧推', exact: true });
  await expect(panel.locator('[data-movement="bb-bench"]')).toBeVisible();
  const timer = panel.getByRole('timer');
  const initial = await timer.innerText();
  const slider = panel.getByRole('slider');
  const at = await slider.inputValue();
  await expect.poll(() => slider.inputValue()).not.toBe(at);
  await button(page, '暂停演示').tap();
  const paused = await slider.inputValue();
  await expect(timer).not.toHaveText(initial);
  expect(await slider.inputValue()).toBe(paused);
  await button(page, '半速播放').tap();
  await expect(button(page, '半速播放')).toHaveAttribute('aria-pressed', 'true');
  await button(page, '中间姿势').tap();
  await expect(slider).toHaveValue('250');
  const svg = panel.getByRole('img');
  const middle = await svg.innerHTML();
  await button(page, '结束姿势').tap();
  await expect(slider).toHaveValue('500');
  expect(await svg.innerHTML()).not.toBe(middle);
  await slider.fill('700');
  await expect(slider).toHaveValue('700');
  await button(page, '播放演示').tap();
  await expect.poll(() => slider.inputValue()).not.toBe('700');
  await page.evaluate(() => history.back());
  await expect(panel).toHaveCount(0);
  await expect(draft).toHaveValue('45');
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');
  expect((await readState(page))?.sessions).toEqual(before);
  await page.locator('.rail button', { hasText: '杠铃划船' }).tap();
  await page.getByTestId('live-demo').tap();
  await expect(page.locator('[data-movement="bb-row"]')).toBeVisible();
  await expect(page.getByRole('img', { name: '杠铃划船 动作轨迹示意' })).toBeVisible();
  await expect(button(page, '关闭')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-movement]')).toHaveCount(0);
  await expect(page.locator('.live')).toBeVisible();
});

test('减少动态效果时默认静止，偏好变更会暂停；参考图可以手动切换并返回', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.setViewportSize({ width: 320, height: 690 });
  await start(page);
  const inline = page.locator('[data-inline-movement]');
  await expect(inline).toBeInViewport();
  await expect(button(page, '播放循环')).toBeVisible();
  const frozen = await inline.getByRole('img').innerHTML();
  await page.clock.runFor(500);
  expect(await inline.getByRole('img').innerHTML()).toBe(frozen);
  await page.getByTestId('live-demo').tap();
  const slider = page.getByRole('slider');
  await expect(button(page, '播放演示')).toBeVisible();
  await expect(slider).toHaveValue('0');
  await expect(page.locator('.demo')).toHaveCSS('transition-property', 'none');
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 690 });
    const overflow = await page.locator('.demo, .motion, .motion__controls, .motion__steps').evaluateAll(nodes =>
      nodes.some(el => el.scrollWidth > el.clientWidth + 1));
    expect(overflow).toBe(false);
  }
  await button(page, '查看参考图').tap();
  const image = page.getByRole('img', { name: '杠铃卧推 姿势参考图' });
  const one = await image.getAttribute('src');
  await button(page, '图二').tap();
  await expect(image).not.toHaveAttribute('src', one!);
  await button(page, '返回动画').tap();
  await expect(slider).toHaveValue('0');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, '播放演示').tap();
  await expect.poll(() => slider.inputValue()).not.toBe('0');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button(page, '播放演示')).toBeVisible();
  const position = await slider.inputValue();
  await page.clock.runFor(500);
  expect(await slider.inputValue()).toBe(position);
});

test('四分化中的五个动作现场自动播放，切换后遵循减少动效', async ({ page }) => {
  await start(page);
  const svg = page.locator('[data-inline-movement]').getByRole('img');
  const actions = [
    ['面拉', 'face-pull'], ['保加利亚分腿蹲', 'bulgarian-split-squat'],
    ['哈克深蹲', 'hack-squat'], ['辅助引体向上', 'assisted-pullup'], ['弓步走', 'walking-lunge'],
  ] as const;
  for (const [name, id] of actions) {
    await page.getByTestId('live-add-exercise').tap();
    await page.getByPlaceholder('搜索动作，如 平板 / 快走').fill(name);
    await page.locator('.picker__item', { has: page.getByText(name, { exact: true }) }).tap();
    await expect(page.locator('[data-inline-movement]')).toHaveAttribute('data-inline-movement', id);
    await expect(svg).toHaveAccessibleName(name + ' 动作轨迹示意');
    await expect(svg).toBeInViewport();
    const before = await svg.innerHTML();
    await expect.poll(() => svg.innerHTML()).not.toBe(before);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button(page, '播放循环')).toBeVisible();
  const paused = await svg.innerHTML();
  await page.clock.runFor(700);
  expect(await svg.innerHTML()).toBe(paused);
});
test('原来无动画的常用动作切换后立即在线循环，支持窄屏', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await start(page);
  const player = page.locator('[data-inline-movement]');
  for (const [name, id] of [
    ['双杠臂屈伸', 'dip'], ['锤式弯举', 'hammer-curl'],
    ['过顶臂屈伸', 'overhead-triceps'], ['坡度快走', 'incline-walk'], ['划船机', 'rower'],
  ] as const) {
    await page.getByTestId('live-add-exercise').tap();
    await page.getByPlaceholder('搜索动作，如 平板 / 快走').fill(name);
    await page.locator('.picker__item', { has: page.getByText(name, { exact: true }) }).tap();
    await expect(player).toHaveAttribute('data-inline-movement', id);
    const svg = player.getByRole('img', { name: name + ' 动作轨迹示意', exact: true });
    await expect(svg).toBeInViewport();
    const before = await svg.innerHTML();
    await expect.poll(() => svg.innerHTML()).not.toBe(before);
    await expect(page.getByTestId('live-demo')).toHaveText('放大');
    if (id === 'rower') {
      // 长提示会折行；即使文案和控件同时存在也不能被卡片底边裁掉。
      await player.getByRole('button', { name: '暂停循环' }).tap();
      const visibleControls = await player.evaluate(el => {
        const card = el.getBoundingClientRect();
        return [...el.querySelectorAll('button')].every(b => {
          const r = b.getBoundingClientRect();
          return r.height >= 44 && r.width >= 44 && r.bottom <= card.bottom - 2 && r.right <= card.right;
        });
      });
      expect(visibleControls).toBe(true);
    }
    expect(await player.evaluate(el => el.scrollWidth > el.clientWidth + 1)).toBe(false);
  }
});
test('自定义动作即使名称含深蹲也不冒用内置动画，能关掉要领并继续记录', async ({ page }) => {
  await start(page);
  await page.getByTestId('live-add-exercise').tap();
  await page.getByTestId('custom-ex-open').tap();
  await page.getByTestId('custom-ex-name').fill('我的深蹲组合');
  await page.getByTestId('custom-ex-save').tap();
  const open = page.getByTestId('live-demo');
  await expect(open).toHaveText('要领');
  await expect(page.locator('[data-inline-movement]')).toHaveCount(0);
  await open.tap();
  const panel = page.getByRole('dialog', { name: '我的深蹲组合' });
  await expect(panel).toContainText('暂无演示');
  await expect(panel.getByRole('img')).toHaveCount(0);
  await panel.getByRole('button', { name: '知道了' }).tap();
  await expect(page.getByLabel('我的深蹲组合 第 1 组 重量（kg）', { exact: true })).toBeVisible();
});

test('离线冷启动后首次进动作库能看平板支撑图解，无外部负荷公式', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
  const url = page.url().split('#')[0]!;
  await page.close();
  await context.setOffline(true);
  const offline = await context.newPage();
  const response = await offline.goto(url);
  expect(response?.fromServiceWorker()).toBe(true);
  await goTab(offline, '训练');
  await goSeg(offline, '动作库');
  await offline.locator('.lib__btn').filter({ hasText: '平板支撑' }).first().tap();
  const panel = offline.getByRole('dialog', { name: '平板支撑', exact: true });
  await expect(panel.locator('[data-movement="plank"]')).toBeVisible();
  await expect(panel).not.toContainText('Epley');
  await expect(panel).toContainText('全程均匀呼吸');
  await button(offline, '查看参考图').tap();
  await expect(panel).toContainText('参考图暂时无法加载');
  await button(offline, '返回动画').tap();
  await expect(panel.getByRole('slider')).toBeVisible();
});
