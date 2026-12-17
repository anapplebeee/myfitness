import { expect, test, type Page } from '@playwright/test';
import { completeOnboardingViaUi } from './helpers';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
});

async function fromBlank(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-07T12:00:00+08:00'));
  await page.goto('/');
  await completeOnboardingViaUi(page, { weeklyGoal: 4, keepDemo: false });
}

/** 从屏幕中部穿过真实触摸监听。固定时钟时不依靠速度判定短滑。 */
async function swipePart(page: Page, part: 'drag' | 'end', dx: number): Promise<string> {
  return page.evaluate(({ part, dx }) => {
    const target = document.querySelector('.stage__pane')!;
    const emit = (type: 'touchstart' | 'touchmove' | 'touchend', x: number) => {
      const point = new Touch({ identifier: 0, target, clientX: x, clientY: 440 });
      target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true, touches: type === 'touchend' ? [] : [point],
        changedTouches: [point],
      }));
    };
    if (part === 'drag') {
      emit('touchstart', 200);
      emit('touchmove', 200 + dx);
    } else {
      emit('touchend', 200 + dx);
    }
    return location.hash;
  }, { part, dx });
}

const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('正常动效：左右手势能回弹和换页，点标签可中断尚未结束的手势', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fromBlank(page);
  await tab(page, '训练').tap();
  await expect(tab(page, '训练')).toHaveAttribute('aria-current', 'page');
  await tab(page, '今日').tap();
  await expect(tab(page, '今日')).toHaveAttribute('aria-current', 'page');

  await swipePart(page, 'drag', -24);
  await expect(page.locator('.stage--drag .pane-ghost')).toBeAttached();
  await swipePart(page, 'end', -24);
  await expect(page.locator('.stage--anim, .stage--drag')).toHaveCount(0);
  await expect(tab(page, '今日')).toHaveAttribute('aria-current', 'page');

  await swipePart(page, 'drag', -120);
  await expect(page.locator('.stage--drag .pane-ghost')).toBeAttached();
  await swipePart(page, 'end', -120);
  await expect(tab(page, '训练')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.stage--anim, .stage--drag')).toHaveCount(0);

  await swipePart(page, 'drag', 120);
  await expect(page.locator('.stage--drag')).toBeAttached();
  await swipePart(page, 'end', 120);
  await expect(page.locator('.stage--anim')).toBeAttached();
  // 在结算过渡完成前点击真实标签，禁止旧手势覆盖这次选择。
  await tab(page, '饮食').dispatchEvent('click');
  await expect(tab(page, '饮食')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.stage--anim, .stage--drag')).toHaveCount(0);
  await page.waitForTimeout(300); // 越过旧手势兜底，证明晚到回调也不会换回今日。
  await expect(tab(page, '饮食')).toHaveAttribute('aria-current', 'page');
});

test('减少动态效果：不拉屏、不等待回弹，仍能换标签和关弹层', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fromBlank(page);
  await swipePart(page, 'drag', -120);
  await expect(page.locator('.stage__pane')).toHaveCSS('transform', 'none');
  await expect(page.locator('.stage--drag, .pane-ghost')).toHaveCount(0);
  expect(await swipePart(page, 'end', -120)).toBe('#train');
  await expect(tab(page, '训练')).toHaveAttribute('aria-current', 'page');
  await tab(page, '补记训练').tap();
  await expect(page.locator('.sheet__panel')).toBeVisible();
  await expect(page.locator('.sheet__panel')).toHaveCSS('transition-property', 'none');
  await page.evaluate(() => history.back());
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(tab(page, '训练')).toHaveAttribute('aria-current', 'page');

  // 偏好在运行中切回，恢复跟手效果。
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await swipePart(page, 'drag', 120);
  await expect(page.locator('.stage--drag .pane-ghost')).toBeAttached();
  await swipePart(page, 'end', 120);
  await expect(tab(page, '今日')).toHaveAttribute('aria-current', 'page');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const top = await page.evaluate(() => {
    window.scrollTo(0, 500);
    const before = window.scrollY;
    document.querySelector<HTMLButtonElement>('[aria-label="回到今日"]')!.click();
    return { before, after: window.scrollY };
  });
  expect(top.before).toBeGreaterThan(0);
  expect(top.after).toBe(0);
});

test('记录组时盯住下一组：保留键盘焦点与进度比例，休息计时可以跳过', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fromBlank(page);
  await page.getByTestId('today-hero-primary').tap();
  await page.getByTestId('live-add-exercise').tap();
  const picker = page.getByRole('dialog', { name: '选择动作', exact: true });
  await expect(picker).toBeVisible();
  // 只有遮罩淡入；列表最后一项仍可用键盘聚焦，遮罩点击仍能关闭。
  await expect(picker).toHaveCSS('opacity', '1');
  const end = picker.locator('.picker__item').last();
  await end.focus();
  await expect(end).toBeFocused();
  await expect(end).toBeInViewport();
  await page.touchscreen.tap(5, 5);
  await expect(picker).toHaveCount(0);

  const weight = page.getByLabel('杠铃卧推 第 1 组 重量（kg）', { exact: true });
  const reps = page.getByLabel('杠铃卧推 第 1 组 次数', { exact: true });
  await weight.fill('42.5');
  // 用较短的 Web 视口模拟键盘占据页面；不把这当作真机软键盘测试。
  await page.setViewportSize({ width: 390, height: 445 });
  await weight.press('Enter');
  await expect(reps).toBeFocused();
  await reps.fill('6');
  await page.getByRole('button', { name: '完成第 1 组', exact: true }).tap();
  await expect(page.getByTestId('live-work-sets')).toContainText('1/17 组');
  await expect(page.locator('.set.is-current')).toHaveAttribute('aria-label', '第 2 组');
  const fill = page.locator('.live__progress .bar__fill');
  await expect(fill).toHaveCSS('transition-property', 'transform');
  await expect.poll(() => fill.evaluate((el) => {
    const width = el.getBoundingClientRect().width;
    return Math.round(100 * width / el.parentElement!.getBoundingClientRect().width);
  })).toBe(6);
  const rest = page.locator('.rest');
  await expect(rest).toBeVisible();
  await expect(rest).toHaveCSS('position', 'static');
  await expect(rest.locator('.rest__fill')).toHaveCSS('transition-property', 'transform');
  await rest.getByRole('button', { name: '跳过', exact: true }).tap();
  await expect(rest).toHaveCount(0);
  await expect(page.getByLabel('杠铃卧推 第 2 组 重量（kg）', { exact: true })).toHaveValue('42.5');
});

test('入场尚未结束时，动作选择器已覆盖整个视口并能接住边缘点按', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fromBlank(page);
  // 放大竞态窗口，不能靠等入场结束使遮罩“恢复正常”。
  await page.addStyleTag({ content: '.overlay-enter-active { transition-duration: 4s !important; }' });
  await page.getByTestId('today-hero-primary').tap();
  await page.getByTestId('live-add-exercise').tap();
  const picker = page.getByRole('dialog', { name: '选择动作', exact: true });
  await expect(picker).toBeVisible();
  const end = picker.locator('.picker__item').last();
  await end.focus();
  await expect(end).toBeInViewport();
  expect(await picker.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return {
      entering: !!document.querySelector('.live.overlay-enter-active'),
      viewport: rect.left === 0 && rect.top === 0 && rect.width === innerWidth && rect.height === innerHeight,
      hit: document.elementFromPoint(5, 5) === el,
    };
  })).toEqual({ entering: true, viewport: true, hit: true });
  await page.touchscreen.tap(5, 5);
  await expect(picker).toHaveCount(0);
});

test('第二个触点打断横滑会回到原位，下一次手势仍然可用', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fromBlank(page);
  await swipePart(page, 'drag', -120);
  await expect(page.locator('.stage--drag')).toBeAttached();
  await page.evaluate(() => {
    const target = document.querySelector('.stage__pane')!;
    const touches = [0, 1].map(identifier => new Touch({ identifier, target, clientX: 80 + 80 * identifier, clientY: 440 }));
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches, changedTouches: [touches[1]!] }));
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: touches }));
  });
  await expect(page.locator('.stage--drag, .stage--anim, .pane-ghost')).toHaveCount(0);
  await expect(tab(page, '今日')).toHaveAttribute('aria-current', 'page');
  await swipePart(page, 'drag', -120);
  await swipePart(page, 'end', -120);
  await expect(tab(page, '训练')).toHaveAttribute('aria-current', 'page');
});

test('减少动态效果：点「设目标」立即定位，之前的饮食跳转不能把输入框再拉走', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fromBlank(page);
  await page.setViewportSize({ width: 390, height: 540 });
  await tab(page, '饮食').tap();
  await tab(page, '去设置目标').tap();
  await tab(page, '设目标').tap();
  const target = page.getByLabel('目标体重 kg');
  await expect(target).toBeFocused();
  const y = await target.evaluate(el => el.getBoundingClientRect().top);
  await page.waitForTimeout(550); // 越过旧实现中两次延迟定位
  expect(await target.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(y, 0);
  await expect(target).toBeInViewport();
});
