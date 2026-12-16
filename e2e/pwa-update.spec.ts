import { createServer } from 'node:http';
import { expect, test, type Page } from '@playwright/test';

/** 监视浏览器真正的安装结果；update() 自身在安装校验结束前就可能返回。 */
async function workerUpdate(page: Page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const status = new Promise<ServiceWorkerState>((resolve) => {
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing!;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'redundant' || worker.state === 'installed') resolve(worker.state);
        });
      }, { once: true });
    });
    await registration.update();
    return status;
  });
}

test('升级漏发动态 CSS 时保留旧版；完整更新等旧页退出后才接管', async ({ page, context, baseURL }) => {
  // Playwright 无法路由 Worker 脚本更新请求；在独立回环端口模拟两次发布。
  let release: 'first' | 'partial' | 'complete' = 'first';
  let missingCss = 0;
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url!, 'http://127.0.0.1').pathname;
      if (path === '/empty') { res.writeHead(200, { 'content-type': 'text/html' }).end('<title>初始化</title>'); return; }
      const missing = release === 'partial' && /\/TrainView-.*\.css$/.test(path);
      if (missing) missingCss++;
      // 静态站常把缺资源回退成 200 + index.html。
      const source = await fetch(new URL(missing ? './index.html' : path, baseURL));
      res.writeHead(source.status, { 'content-type': source.headers.get('content-type')!, 'cache-control': 'no-store' });
      if (path.endsWith('/sw.js') && release !== 'first') {
        res.end((await source.text()).replace(/const VERSION = '[^']+';/, "const VERSION = 'upgrade';"));
      } else {
        res.end(Buffer.from(await source.arrayBuffer()));
      }
    } catch { res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('本机预览服务未就绪');
    const origin = 'http://127.0.0.1:' + address.port;
    const url = origin + new URL(baseURL!).pathname;
    // 项目 E2E 使用 Chromium / Edge。只从无作用域的空白页观察本次回环站点，
    // 不让观察者成为旧版的受控页面，也不改变真实 Worker 或强制 skipWaiting。
    const observer = await context.newPage();
    const lifecycle = await context.newCDPSession(observer);
    const versions = new Map<string, string>();
    const script = new URL('sw.js', url).href;
    lifecycle.on('ServiceWorker.workerVersionUpdated', ({ versions: changed }) => {
      for (const v of changed) if (v.scriptURL === script) versions.set(v.versionId, v.status);
    });
    await lifecycle.send('ServiceWorker.enable');
    const ids = (status: string) => [...versions.keys()].filter(id => versions.get(id) === status);
    await page.goto(origin + '/empty');
    await page.evaluate(async () => {
      await caches.open('another-app');
      await caches.open('myfit-shell-%2Fother%2F-stable');
    });
    await page.goto(url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const before = await page.evaluate(() => caches.keys());
    expect(before).toEqual(expect.arrayContaining(['another-app', 'myfit-shell-%2Fother%2F-stable']));
    const old = before.find((key) => key.startsWith('myfit-shell-') && !key.endsWith('-stable'))!;
    expect(old).toBeTruthy();
    await expect.poll(() => ids('activated')).toHaveLength(1);
    const original = ids('activated')[0]!;

    release = 'partial';
    expect(await workerUpdate(page)).toBe('redundant');
    expect(missingCss).toBeGreaterThan(0);
    expect(await page.evaluate(() => caches.keys())).toEqual(before);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('.onb')).toBeVisible();
    await context.setOffline(false);

    release = 'complete';
    expect(await workerUpdate(page)).toBe('installed');
    expect(await page.evaluate(() => caches.keys())).toContain(old);
    await expect.poll(() => ids('installed')).toHaveLength(1);
    const upgrade = ids('installed')[0]!;
    expect(upgrade).not.toBe(original);

    // 有受控页时，快速重开的另一个同站点页面仍属于旧版，不能抢占。
    const peer = await context.newPage();
    await peer.goto(url);
    await expect(peer.locator('.onb')).toBeVisible();
    await page.close();
    expect(await peer.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return {
        controlled: !!reg?.active && navigator.serviceWorker.controller === reg.active,
        active: reg?.active?.state, waiting: reg?.waiting?.state,
      };
    })).toEqual({ controlled: true, active: 'activated', waiting: 'installed' });
    expect(await peer.evaluate(() => caches.keys())).toContain(old);
    await peer.close();
    expect(context.pages().filter(p => p.url().startsWith(origin + '/'))).toHaveLength(0);

    // page.close() 不是浏览器已完成 Worker 交接的信号。先等旧版退出、新版激活，
    // 再打开同作用域的新页面，否则新页面本身就有机会维持旧版的生命周期。
    await expect.poll(() => [versions.get(original), versions.get(upgrade)])
      .toEqual(['redundant', 'activated']);
    await lifecycle.detach();
    await observer.close();
    await context.setOffline(true);
    const next = await context.newPage();
    await next.goto(url);
    await expect(next.locator('.onb')).toBeVisible();
    expect(await next.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return !!reg?.active && reg.active.state === 'activated' &&
        navigator.serviceWorker.controller === reg.active && reg.waiting === null;
    })).toBe(true);
    await expect.poll(() => next.evaluate(() => caches.keys())).not.toContain(old);
    expect(await next.evaluate(() => caches.keys())).toEqual(expect.arrayContaining([
      'another-app', 'myfit-shell-%2Fother%2F-stable', expect.stringMatching(/-upgrade$/),
    ]));
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
