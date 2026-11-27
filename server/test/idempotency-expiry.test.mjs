import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClock, createTestServer, getDataset, login, makeSnapshot, putDataset } from './helpers.mjs';

describe('幂等过期', () => {
  it('7 天后同一幂等键不再回放，可作为新请求写入', async () => {
    const clock = createClock();
    const server = await createTestServer({ clock });
    try {
      const auth = await login(server.url, server.mailer, 'ttl@example.com');
      const key = 'key-expire-0001';
      const first = await putDataset(server.url, auth.accessToken, {
        snapshot: makeSnapshot('ds_will_be_replaced'),
        etag: '*',
        idempotencyKey: key,
      });
      assert.equal(first.status, 200);
      const revision = first.body.revision;
      clock.advanceDays(8);
      // 访问令牌已过期，重新登录拿新令牌；幂等回执按账号保存，与会话无关。
      const later = await login(server.url, server.mailer, 'ttl@example.com');
      const after = await putDataset(server.url, later.accessToken, {
        snapshot: makeSnapshot('ds_will_be_replaced'),
        etag: '*',
        idempotencyKey: key,
      });
      assert.equal(after.status, 412);
      assert.notEqual(after.headers['idempotent-replay'], 'true');
      const current = await getDataset(server.url, later.accessToken);
      assert.equal(current.body.revision, revision);
    } finally {
      await server.close();
    }
  });
});
