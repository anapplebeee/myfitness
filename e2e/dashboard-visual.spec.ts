import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi, goTab } from './helpers';

test.use({ hasTouch: true, isMobile: true, timezoneId: 'Asia/Shanghai' });

async function firstMonday(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
}

for (const [width, height, colorScheme] of [
  [320, 690, 'dark'], [360, 800, 'light'], [390, 844, 'light'], [430, 932, 'dark'], [1024, 850, 'light'],
] as const) {
  test(`周历与餐次在 ${width}px ${colorScheme} 下可用；首笔饮水不挪动下一次点击位置`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await firstMonday(page);
    expect((await page.locator('.hero__title').innerText()).trim()).toBe('上肢 A · 水平推拉');
    // 一周七天的日期按钮必须都达到 44px 触控宽度；超窄屏通过卡片内横滑保持尺寸。
    const weekDays = page.locator('.today .week__day');
    await expect(weekDays).toHaveCount(7);
    const weekWidths = await weekDays.evaluateAll(els => els.map(el => el.getBoundingClientRect().width));
    expect(Math.min(...weekWidths)).toBeGreaterThanOrEqual(44);
    expect(await weekDays.first().evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    await goTab(page, '周目标');
    const badges = page.locator('.plan .day__badge');
    await expect(badges).toHaveCount(7);
    expect(await badges.evaluateAll(els => els.every(el => {
      const box = el.parentElement!.getBoundingClientRect();
      const text = el.getBoundingClientRect();
      return text.left >= box.left - .5 && text.right <= box.right + .5;
    }))).toBe(true);
    await expect(page.locator('.plan [aria-current="date"]')).toHaveCount(1);
    await goTab(page, '我的');
    await expect(page.locator('.weight__hint')).toBeVisible();
    await expect(page.locator('.weight svg')).toHaveCount(0);
    await expect(page.locator('.tabbar__item.is-active .tabbar__icon')).toHaveCSS('animation-name', 'none');
    await goTab(page, '饮食');
    const drink = page.locator('.water-card').getByRole('button', { name: '+200 ml', exact: true });
    // 用页面坐标，避免把 Playwright 的触控前滚动误判成布局变化。
    const buttonBox = () => drink.evaluate(el => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y + scrollY, r.height].map(Math.round);
    });
    const before = await buttonBox();
    expect(before[2]).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.water-card [role="img"]')).toHaveCount(0);
    await drink.tap();
    await expect(page.locator('.water-card [role="img"]')).toHaveAccessibleName(/已记饮水 200 毫升/);
    expect(await buttonBox()).toEqual(before);
    await drink.tap();
    await expect(page.locator('.water-card [role="img"]')).toHaveAccessibleName(/已记饮水 400 毫升/);
    const nav = page.locator('.date-nav');
    const previousHeight = await nav.evaluate(el => el.clientHeight);
    await page.getByRole('button', { name: '前一天', exact: true }).tap();
    await expect(nav).toContainText('回到今天');
    expect(await nav.evaluate(el => el.clientHeight)).toBe(previousHeight);
    await expect(page.locator('.water-card [role="img"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('点按换页过程中可以立刻打开弹层，遮罩仍在顶栏与底栏之上', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await firstMonday(page);
  // 故意拉长过渡，避免靠时延绕过有问题的首帧。
  await page.addStyleTag({ content: '.slide-next-enter-active { transition-duration: 4s !important; }' });
  // 在 DOM 提交时检查，而不是等 Playwright 认为目标稳定；后者会漏掉一次明显的跳屏。
  await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.stage__pane')!;
    const observer = new MutationObserver(() => {
      const train = stage.querySelector('.train');
      if (!train) return;
      observer.disconnect();
      const delta = train.getBoundingClientRect().top - stage.getBoundingClientRect().top;
      stage.dataset.firstDelta = String(Math.round(delta));
    });
    observer.observe(stage, { childList: true });
  });
  await page.locator('.tabbar').getByRole('button', { name: '训练' }).tap();
  await expect(page.locator('.stage__pane')).toHaveAttribute('data-first-delta', '0');
  const panel = page.locator('.train.slide-next-enter-active');
  await expect(panel).toHaveCSS('transform', 'none');
  await panel.getByRole('button', { name: '补记训练', exact: true }).tap();
  const shade = page.locator('.train .sheet');
  await expect(shade).toBeVisible();
  await expect.poll(() => shade.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.width === innerWidth && box.height === innerHeight &&
      el.contains(document.elementFromPoint(5, 5)) && el.contains(document.elementFromPoint(50, innerHeight - 20));
  })).toBe(true);
  await page.touchscreen.tap(5, 5);
  await expect(shade).toHaveCount(0);
  await page.locator('.tabbar').getByRole('button', { name: '我的' }).tap();
  await expect(page.locator('.me.slide-next-enter-active .me-link')).toBeVisible();
});
