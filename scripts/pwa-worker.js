/*
 * 由 vite.config.ts 注入 VERSION 和 PRECACHE。原生 APK 不注册本 Worker。
 * 版本中包含外壳、所有路由代码与本脚本的摘要；不同部署子路径不共享缓存。
 */
const scope = new URL(self.registration.scope);
const prefix = 'myfit-shell-' + encodeURIComponent(scope.pathname) + '-';
const cacheName = prefix + VERSION;
const shell = new URL('index.html', scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = Object.entries(PRECACHE).map(([path, integrity]) =>
      new Request(new URL(path, scope), { cache: 'reload', integrity }),
    );
    // addAll 原子提交。即使静态服务把缺失的块回退成 200 HTML，摘要也能拦住。
    // 不 skipWaiting：已有标签页保留自己的版本，不中断训练或未提交表单。
    try {
      await cache.addAll(requests);
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const stale = keys.filter((key) =>
      (key.startsWith(prefix) && key !== cacheName) ||
      (scope.pathname === '/' && /^myfit-shell-v\d+$/.test(key)),
    );
    await Promise.all(stale.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(scope.href)) return;
  const url = new URL(req.url);
  const path = url.pathname.slice(scope.pathname.length);
  const navigation = req.mode === 'navigate' && (path === '' || path === 'index.html');
  // 仅静态白名单，绝不缓存同步/账号/模型请求。带参数的资源也不写进缓存。
  const image = /^assets\/[^/]+\.webp$/.test(path);
  if (!navigation && (url.search || (!Object.hasOwn(PRECACHE, path) && !image))) return;

  event.respondWith((async () => {
    // HTML 和 JS/CSS 必须同版；更新由浏览器的 Worker 更新检查触发。
    const hit = await caches.match(navigation ? shell : req, { cacheName });
    if (hit) return hit;
    const response = await fetch(req);
    if (image && response.ok && !/no-store/i.test(response.headers.get('cache-control') ?? '')) {
      try {
        const cache = await caches.open(cacheName);
        await cache.put(req, response.clone());
      } catch {
        // 可选示意图缓存失败不影响已获取的响应。
      }
    }
    return response;
  })());
});
