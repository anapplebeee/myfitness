import { expect, type Page } from '@playwright/test';

/*
 * 下面两个函数逐字复刻 src/domain/transfer.ts 的 canonicalJson / stableHash。
 * 不直接 import 源码：transfer.ts 间接引入 JSON 资源包，Node 侧 ESM 无法加载。
 */
function canonical(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonical);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) out[key] = canonical(v);
  }
  return out;
}

function stableHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  for (let i = input.length - 1; i >= 0; i -= 1) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  const mixed = ((h1 ^ Math.imul(h2, 0x85ebca6b)) >>> 0).toString(16).padStart(8, '0');
  const tail = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${mixed}${tail}-${input.length.toString(16)}`;
}

/**
 * 给手工构造的导入信封补上真实校验和。
 *
 * 省略 checksum 的文件会被判为"校验和不匹配"，只允许合并；
 * 需要测"替换"路径的用例必须用这个包一层。
 */
export function withChecksum<T extends Record<string, unknown>>(envelope: T): T {
  const { checksum: _ignored, ...rest } = envelope;
  return { ...rest, checksum: stableHash(JSON.stringify(canonical(rest))) } as unknown as T;
}

/**
 * 测试辅助。
 *
 * 每个用例都从**干净存储**开始：清 IndexedDB + localStorage 后重载。
 * 种子数据会在首次加载时写入，因此 datasetId 每次不同——测试不应依赖它。
 */
export async function resetApp(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    localStorage.clear();
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(d.name!);
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
          }),
      ),
    );
  });
  await page.reload();
  // 远端给 TabBar 的 v-if 加了 onboarded 条件：必须先处理引导，
  // 否则 expectReady 会一直等一个永远不会出现的 .tabbar（15s 超时）。
  await skipOnboarding(page);
  await expectReady(page);
}

/**
 * 跳过首次引导。
 *
 * 引导是真实产品行为，但 E2E 关注的是引导之后的主路径；
 * 直接写入 onboarded 状态比点击三步更快也更稳定。
 * 需要测引导本身的用例，用 completeOnboardingViaUi()。
 */
export async function skipOnboarding(page: Page): Promise<void> {
  // reload 后 Vue 还没挂载，直接 count() 会误判"没有引导"。
  // 等引导或主界面任一出现：有引导就跳过，已有 tabbar 说明已经 onboarded。
  await page.waitForSelector('.onb, .tabbar', { state: 'visible', timeout: 15_000 });
  const onb = page.locator('.onb');
  if (await onb.count()) {
    await page.evaluate(async () => {
      const raw = localStorage.getItem('lianji.v2.state');
      if (!raw) return;
      const state = JSON.parse(raw) as Record<string, unknown>;
      state.onboarded = true;
      localStorage.setItem('lianji.v2.state', JSON.stringify(state));
      // IDB已真实启用，测试前置状态必须更新两个副本，不能只改回退存储。
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('lianji', 1);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('state', 'readwrite');
          tx.objectStore('state').put(state, 'app');
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
        };
        req.onerror = () => reject(req.error);
      });
    });
    await page.reload();
    await expectReady(page);
  }
}

/** 通过界面走完引导（测引导本身时用）。 */
export async function completeOnboardingViaUi(
  page: Page,
  opts: { weeklyGoal?: number; keepDemo?: boolean } = {},
): Promise<void> {
  await expect(page.locator('.onb')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: '知道了，下一步' }).click();
  await page.waitForTimeout(300);

  /*
   * 第二步是「每周练几次」，它同时决定用哪套计划——
   * 引导里不再单独问「选哪套模板」。
   */
  if (opts.weeklyGoal) {
    await page.locator('.onb__goal', { hasText: new RegExp(`^${opts.weeklyGoal}\\s*次/周$`) }).first().click();
  }
  if (opts.keepDemo === false) {
    // 示例数据是两张选择卡：点"从空白开始"即清空
    await page.locator('.onb__choice', { hasText: '从空白开始' }).click();
  }

  await page.getByRole('button', { name: '下一步' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: '开始使用' }).click();
  await expectReady(page);
}

/** 等待应用真正可用（不是仅 DOM 加载）。 */
export async function expectReady(page: Page): Promise<void> {
  await page.waitForSelector('.tabbar', { timeout: 15_000 });
  // 种子数据异步落盘，等它稳定再断言
  await page.waitForTimeout(400);
}

/** 切换底部标签。周目标、教练已移出底栏，改走对应次级入口或深链。 */
export async function goTab(page: Page, label: string): Promise<void> {
  if (label === '周目标') {
    await page.locator('.tabbar button', { hasText: '今日' }).first().click();
    await page.waitForTimeout(200);
    await page.getByRole('button', { name: '查看周目标' }).click();
    await page.waitForTimeout(350);
    return;
  }
  if (label === '教练') {
    await page.locator('.tabbar button', { hasText: '我的' }).first().click();
    await page.waitForTimeout(200);
    await page.locator('.me-link', { hasText: '教练' }).first().click();
    await page.waitForTimeout(350);
    return;
  }
  await page.locator('.tabbar button', { hasText: label }).first().click();
  await page.waitForTimeout(350);
}

/**
 * 从今日页进入录制页。
 *
 * 有当日计划时直接开课；休息日一键创建空白训练。无可用动作清单时才进入训练页选择。
 * 测试不应把"今天恰好有计划"当成前提，
 * 否则日期一变 CI 就红。
 */
export async function startWorkoutFromToday(page: Page): Promise<void> {
  await page.getByTestId('today-hero-primary').click();
  await page.waitForTimeout(600);
  if (!await page.locator('.live').count()) {
    await page.getByTestId('train-blank').click();
    await expect(page.locator('.live')).toBeVisible({ timeout: 10_000 });
  }
  // 空白训练没有动作，录制页自然没有输入框；补一个负荷动作后用例才有的填
  if (await page.locator('.set:not(.set--warmup) .set__input').count() === 0) {
    await page.locator('.chip', { hasText: '加动作' }).first().click();
    const search = page.locator('.sheet__panel input[type=search]');
    await expect(search).toBeVisible();
    await search.fill('深蹲');
    await page.waitForTimeout(400);
    await page.locator('.picker__item').first().click();
    await expect(page.locator('.set:not(.set--warmup) .set__input').first()).toBeVisible({ timeout: 10_000 });
  }
}

/** 切换页内分段控件（如 计划/动作库/历史）。 */
export async function goSeg(page: Page, label: string): Promise<void> {
  await page.locator('.seg__item', { hasText: label }).first().click();
  await page.waitForTimeout(300);
}

/**
 * 合成一次从屏幕左边缘向右的滑动（走 useEdgeSwipeBack → requestBack 路径）。
 * 适用于没有 Android 返回键的浏览器 E2E，验证返回栈/边缘返回行为。
 */
export async function edgeSwipeBack(page: Page): Promise<void> {
  await page.evaluate(() => {
    const touch = (x: number) => new Touch({
      identifier: 1, target: document.body, clientX: x, clientY: 300,
      pageX: x, pageY: 300, screenX: x, screenY: 300,
    });
    const fire = (type: string, x: number) => {
      const point = touch(x);
      const active = type === 'touchend' ? [] : [point];
      document.body.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true, touches: active, targetTouches: active, changedTouches: [point],
      }));
    };
    fire('touchstart', 5);
    fire('touchmove', 110);
    fire('touchend', 110);
  });
  await page.waitForTimeout(500);
}

/** 读取 localStorage 中的应用状态快照。 */
export async function readState(page: Page): Promise<Record<string, unknown> | null> {
  return page.evaluate(() => {
    const raw = localStorage.getItem('lianji.v2.state');
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  });
}

/**
 * 打开数据管理页（导出/导入/同步/清空）。
 *
 * 注意：DataView 是一个独立路由，不是"我的"里的分段。
 * 需要先切到"数据"分段，再点"导出、导入与备份"按钮。
 */
export async function openDataPage(page: Page): Promise<void> {
  await goTab(page, '我的');
  await goSeg(page, '数据');
  await page.getByRole('button', { name: '导出、导入与备份' }).click();
  await page.waitForTimeout(500);
  await expectDataPage(page);
}

export async function expectDataPage(page: Page): Promise<void> {
  await page.waitForSelector('.data__count', { timeout: 10_000 });
}
