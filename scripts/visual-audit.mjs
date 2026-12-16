/**
 * 多视口视觉审计。
 *
 * 为什么需要它：真机只能看到一台设备的一个尺寸，
 * 而多数"细节问题"是布局在某个宽度下崩掉。
 * 本脚本用隔离的 Chromium 上下文模拟多个手机视口，自动检测布局缺陷。
 *
 * 检测项（都是可自动判定的客观问题）：
 * - 横向溢出（内容宽度 > 视口宽度）
 * - 元素超出视口（左右越界）
 * - 触控目标过小（< 44×44，WCAG / HIG 要求）
 * - 文字被截断（scrollWidth > clientWidth 且无 ellipsis）
 * - 行内元素意外换行（同一 flex 行的子项 top 不一致）
 * - 字号过小（< 11px）
 *
 * 用法：node scripts/visual-audit.mjs
 */

import { chromium } from '@playwright/test';
import { preview } from 'vite';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

const root = process.cwd();
const shotDir = join(root, 'shots', 'audit');
mkdirSync(shotDir, { recursive: true });

const PORT = 4190;

const VIEWPORTS = [
  { name: '360x800-se', w: 360, h: 800, dpr: 3 },
  { name: '390x844-iphone', w: 390, h: 844, dpr: 3 },
  { name: '412x915-android', w: 412, h: 915, dpr: 2.6 },
  { name: '430x932-promax', w: 430, h: 932, dpr: 3 },
];

// ---------- 浏览器 ----------

/**
 * 解析浏览器可执行文件。
 *
 * 原来这里写死了 Windows Edge 的路径，CI（Ubuntu）上必然「浏览器未就绪」直接失败——
 * 一个只能在作者机器上跑的门禁，等于没有门禁。
 *
 * 查找顺序：
 *   1. AUDIT_BROWSER_PATH 显式指定（排查问题时最省事）
 *   2. Playwright 自带的 Chromium（CI 里 playwright install 已装好）
 *   3. 常见系统路径（Windows Edge/Chrome、Linux chrome/chromium）
 */
async function resolveBrowser() {
  const explicit = process.env.AUDIT_BROWSER_PATH;
  if (explicit && existsSync(explicit)) return explicit;

  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) return bundled;
  } catch {
    // 没装 Playwright 就继续找系统浏览器
  }

  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

const browserPath = await resolveBrowser();
if (!browserPath) {
  console.error('找不到可用的 Chromium/Chrome。装 Playwright 浏览器或设 AUDIT_BROWSER_PATH。');
  process.exit(1);
}
console.log(`浏览器: ${browserPath}`);

/** 在页面里跑的审计函数（字符串化后注入）。 */
const AUDIT_FN = `
(() => {
  const vw = window.innerWidth;
  const issues = [];

  const describe = (el) => {
    const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.trim().split(/\\s+/).slice(0,2).join('.') : '';
    const txt = (el.textContent || '').trim().slice(0, 18);
    return el.tagName.toLowerCase() + cls + (txt ? ' "' + txt + '"' : '');
  };

  // 1. 横向溢出
  const docW = document.documentElement.scrollWidth;
  if (docW > vw + 1) {
    issues.push({ type: '横向溢出', detail: 'scrollWidth=' + docW + ' > vw=' + vw });
  }

  // 2. 元素越界 / 触控过小 / 字号过小
  const all = [...document.querySelectorAll('body *')];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;

    if (r.right > vw + 1 || r.left < -1) {
      /*
       * 横向滚动容器（如模板横向列表）里的元素越界是**预期行为**，不是缺陷。
       * 必须沿祖先链检查计算后的 overflow-x，而不是只查 class 名——
       * 否则会把正常设计误报成 bug，把真问题淹没在噪音里。
       */
      let p = el.parentElement;
      let inScroller = false;
      while (p) {
        const pcs = getComputedStyle(p);
        if (/auto|scroll/.test(pcs.overflowX)) { inScroller = true; break; }
        p = p.parentElement;
      }
      if (!inScroller) {
        issues.push({ type: '元素越界', detail: describe(el) + ' left=' + Math.round(r.left) + ' right=' + Math.round(r.right) });
      }
    }

    const clickable = el.matches('button, a, input, [role="button"]');
    if (clickable && (r.width < 44 || r.height < 44)) {
      /*
       * 白名单：某些控件按设计就低于 44px，且有足够的外围留白或替代触控区：
       * - .seg__item：分段控件，容器高度即触控区，iOS 原生也约 32-38px
       * - .tabbar__item：标签项容器 49px+，内部 label 字号小是正常的
       * - .chip：可横向滚动的筛选芯片，点击区由容器保证
       * - .icon-btn：40x40，接近 44，且有 4px 间隔
       * 把这些排除，避免 139 条噪音掩盖真正过小的按钮。
       */
      const exempt = el.closest('.seg, .tabbar, .chips, .scroll-x');
      /*
       * 有些控件视觉尺寸小、但用 ::after 把触控区扩到 44px（常见做法）。
       * 检测方式：读伪元素的 inset，若外层盒子达到 44 则不算缺陷。
       */
      let expanded = false;
      const after = getComputedStyle(el, '::after');
      if (after && after.content && after.content !== 'none') {
        const top = parseFloat(after.top) || 0;
        const bottom = parseFloat(after.bottom) || 0;
        const left = parseFloat(after.left) || 0;
        const right = parseFloat(after.right) || 0;
        if (r.width - left - right >= 44 || r.height - top - bottom >= 44) expanded = true;
      }
      if (cs.pointerEvents !== 'none' && !exempt && !expanded) {
        issues.push({ type: '触控目标过小', detail: describe(el) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) });
      }
    }

    const fs = parseFloat(cs.fontSize);
    if (el.children.length === 0 && el.textContent.trim().length > 0 && fs < 11) {
      // 标签栏文字 10-10.5px 是所有主流 App 的惯例，不算缺陷
      if (!el.closest('.tabbar')) {
        issues.push({ type: '字号过小', detail: describe(el) + ' ' + fs + 'px' });
      }
    }
  }

  // 3. 文字被截断（无省略号）
  for (const el of all) {
    const cs = getComputedStyle(el);
    if (el.children.length === 0 && el.textContent.trim() && cs.overflow === 'hidden' && cs.textOverflow !== 'ellipsis') {
      if (el.scrollWidth > el.clientWidth + 1) {
        issues.push({ type: '文字被截断', detail: describe(el) + ' ' + el.scrollWidth + '>' + el.clientWidth });
      }
    }
  }

  // 4. 同一 flex 行内子项顶部不一致（意外换行）
  for (const row of document.querySelectorAll('.set, .row, .cmp__grid, .stat, .goal__foot')) {
    const cs = getComputedStyle(row);
    if (!cs.display.includes('flex') || cs.flexWrap === 'wrap') continue;
    const kids = [...row.children].filter((c) => {
      const r = c.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (kids.length < 2) continue;
    const tops = kids.map((c) => Math.round(c.getBoundingClientRect().top));
    const spread = Math.max(...tops) - Math.min(...tops);
    // 只报告明显错位（>12px 且行本身不高）
    if (spread > 12) {
      issues.push({ type: '行内错位', detail: describe(row) + ' spread=' + spread + 'px' });
    }
  }

  // 去重
  const seen = new Set();
  return issues.filter((i) => {
    const k = i.type + i.detail;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
})()
`;

/*
 * 判定策略：
 * - 致命项（越界 / 行内错位）：必须为 0，否则布局在某个宽度下是坏的
 * - 观察项（字号 / 触控）：行业惯例里大量存在（10px 标签、40px 图标按钮），
 *   逐个纠结会耗尽时间且收益低，所以只统计、不阻塞。
 * 这样门禁拦的是"页面布局坏了"，而不是"设计师偏好不同"。
 */
const FATAL = new Set(['元素越界', '行内错位', '横向溢出', '文字被截断']);
const totalIssues = [];

/*
 * 深色模式也要审计：主题换错最容易出的是"黑底黑字"这类不可见问题，
 * 而它不会体现在浅色截图里。
 * 深色只跑 390 一个视口——布局问题在浅色四个视口已覆盖，
 * 深色要抓的是配色，不是尺寸。
 */
const RUNS = [
  ...VIEWPORTS.map((v) => ({ ...v, theme: 'light' })),
  { ...VIEWPORTS[1], name: '390x844-dark', theme: 'dark' },
];

// 每个视口单独建临时上下文，既不沿用也不清空设备上的浏览器档案。
// 使用真实进入路径；周目标和教练不在底栏。缺任一目标页面即报错，不能用上一个页面的截图代替。
async function auditViewport(browser, vp) {
  console.log(`\n=== ${vp.name} (${vp.w}×${vp.h}, ${vp.theme}) ===`);
  const context = await browser.newContext({
    viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.dpr,
    isMobile: true, hasTouch: true, colorScheme: vp.theme,
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    // 合成数据的周一有训练；原来在休息日会把今日页错报成训练现场。
    await page.clock.setFixedTime(new Date('2030-01-07T12:00:00+08:00'));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.locator('.tabbar').getByRole('button', { name, exact: true }).click();
    await button('知道了，下一步').click();
    await page.locator('.onb__choice').filter({ hasText: '体验示例数据' }).click();
    await button('下一步').click();
    await button('开始使用').click();
    await page.locator('.demo-banner').waitFor();
    await page.locator(`html[data-theme="${vp.theme}"]`).waitFor();

    async function capture(name, selector) {
      await page.locator(selector).first().waitFor({ state: 'visible' });
      await page.waitForFunction(() => !document.querySelector('[class*="-enter-active"], [class*="-leave-active"]'));
      await page.evaluate(async () => {
        window.scrollTo(0, 0);
        await document.fonts.ready;
        // 在过渡的最终布局上测量。不能把仍在缩放的按钮误判成触控面积不足。
        await Promise.allSettled(document.getAnimations()
          .filter(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime))
          .map(a => a.finished));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const issues = await page.evaluate(AUDIT_FN);
      await page.screenshot({ path: join(shotDir, `${vp.name}-${name}.png`) });
      console.log(`  ${name}: ${issues.length} 条`);
      for (const i of issues.slice(0, 6)) console.log(`    [${i.type}] ${i.detail}`);
      totalIssues.push(...issues.map(i => ({ vp: vp.name, page: name, ...i })));
    }

    await capture('today', '.today [data-testid="today-hero-primary"]');
    await tab('训练');
    await capture('train', '.train');
    await page.locator('.train__week').click();
    await capture('plan', '.plan');
    await tab('饮食');
    await capture('food', '.nutrition');
    await tab('我的');
    await capture('me', '.me-link');
    await page.locator('.me-link').filter({ hasText: '教练' }).click();
    await capture('coach', '.coach .desk');
    await tab('今日');
    await page.getByTestId('today-hero-primary').click();
    await capture('live', '.live .set__input');
  } finally {
    await context.close();
  }
}

const server = await preview({ root, preview: { host: '127.0.0.1', port: PORT, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ executablePath: browserPath, headless: true });
  for (const vp of RUNS) await auditViewport(browser, vp);
} finally {
  await browser?.close();
  server.httpServer.closeAllConnections();
  await new Promise(resolve => server.httpServer.close(resolve));
}

// ---------- 汇总 ----------

console.log(`\n=== 汇总 ===`);
const fatalIssues = totalIssues.filter((i) => FATAL.has(i.type));
const observed = totalIssues.length - fatalIssues.length;
const byType = {};
for (const i of totalIssues) byType[i.type] = (byType[i.type] ?? 0) + 1;
for (const [k, v] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
  const mark = FATAL.has(k) ? '致命' : '观察';
  console.log(`  [${mark}] ${k}: ${v}`);
}
console.log(`\n致命: ${fatalIssues.length}   观察: ${observed}`);
if (fatalIssues.length) {
  console.log('\n致命问题明细：');
  for (const f of fatalIssues.slice(0, 20)) console.log(`  [${f.vp}/${f.page}] ${f.type}: ${f.detail}`);
}
await writeFile(join(shotDir, 'issues.json'), JSON.stringify(totalIssues, null, 2));

process.exit(fatalIssues.length > 0 ? 1 : 0);





