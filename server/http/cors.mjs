/**
 * 可选 CORS。
 *
 * 默认不发任何 Access-Control 头：服务本来就绑定 127.0.0.1，
 * 文档也约定默认同源、无通配。只有显式配置 CLOUD_CORS_ORIGINS
 * （逗号分隔、精确匹配）时才放行，例如本机 Vite 开发地址。
 * 不允许 *。凭证请求需要精确 Origin。
 */

/**
 * @param {string} raw
 * @returns {string[]}
 */
export function parseCorsOrigins(raw) {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {string[]} origins
 * @returns {boolean} 是否接受该 Origin
 */
export function applyCors(req, res, origins) {
  if (!origins.length) return false;
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origins.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Idempotency-Key, If-Match, If-None-Match, X-Status-Token, X-Recent-Auth',
  );
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Access-Control-Expose-Headers', 'ETag, X-Request-Id, Idempotent-Replay');
  return true;
}
