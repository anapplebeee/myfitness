import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, request } from './helpers.mjs';

describe('CORS', () => {
  it('默认不发 Access-Control-Allow-Origin', async () => {
    const server = await createTestServer();
    try {
      const res = await request(server.url, '/api/cloud/v1/health', {
        headers: { Origin: 'http://127.0.0.1:5173' },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
    } finally {
      await server.close();
    }
  });

  it('配置白名单后对匹配 Origin 放行预检与请求', async () => {
    const server = await createTestServer({
      env: { CLOUD_CORS_ORIGINS: 'http://127.0.0.1:5173,http://localhost:5173' },
    });
    try {
      const preflight = await fetch(`${server.url}/api/cloud/v1/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://127.0.0.1:5173',
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
      assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /Idempotency-Key/);

      const rejected = await fetch(`${server.url}/api/cloud/v1/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'GET' },
      });
      assert.equal(rejected.headers.get('access-control-allow-origin'), null);
    } finally {
      await server.close();
    }
  });
});
