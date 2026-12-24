import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error 服务端测试辅助是无类型的 ESM，仅在集成测试里引用
import { createTestServer, login } from '../../server/test/helpers.mjs';
import { CloudClientError, cloudEndpointIssue, createCloudClient } from './cloud-client';
import { previewBinding, pushLocalSnapshot } from './cloud-sync';
import { snapshotFor } from './sync';
import { seedState } from '../store/seed';
import { INITIAL_CLOUD_CHECKPOINT } from '../store/cloudAuthStore';

interface Harness {
  url: string;
  close: () => Promise<void>;
  mailer: { lastCode: (email: string, purpose?: string) => string | null };
}

let server: Harness | undefined;

afterEach(async () => {
  if (server) await server.close();
  server = undefined;
});

async function boot() {
  server = await createTestServer() as Harness;
  return server;
}

function snapshot() {
  const state = seedState();
  state.datasetId = 'ds_cloud_test';
  return snapshotFor(state);
}

describe('商业云客户端', () => {
  it('发码后验证得到令牌，健康检查无需登录', async () => {
    const { url, mailer } = await boot();
    const client = createCloudClient(url);
    await client.health();
    await client.requestCode('user@example.com');
    const code = mailer.lastCode('user@example.com');
    expect(code).toMatch(/^\d{6}$/);
    const tokens = await client.verify('user@example.com', code!, '测试机');
    expect(tokens.accessToken).toBeTruthy();
    expect(tokens.refreshToken).toBeTruthy();
    expect(JSON.stringify(tokens)).not.toContain(code);
  });

  it('条件写：空库用 If-None-Match: * 初始化，旧 ETag 被拒', async () => {
    const { url, mailer } = await boot();
    let session = { access: '', refresh: '' };
    const client = createCloudClient(url, {
      getAccessToken: () => session.access,
      getRefreshToken: () => session.refresh,
      onTokens: (t) => {
        session = { access: t.accessToken, refresh: t.refreshToken };
      },
    });
    await client.requestCode('write@example.com');
    await client.verify('write@example.com', mailer.lastCode('write@example.com')!, '机');

    const snap = snapshot();
    const first = await pushLocalSnapshot(client, snap, INITIAL_CLOUD_CHECKPOINT, {
      idempotencyKey: '11111111-1111-4111-8111-111111111111',
    });
    expect(first.ok).toBe(true);
    expect(first.checkpoint.remoteRevision).toBe(1);

    const stale = await pushLocalSnapshot(client, snap, INITIAL_CLOUD_CHECKPOINT, {
      idempotencyKey: '22222222-2222-4222-8222-222222222222',
    });
    expect(stale.ok).toBe(false);
    expect(stale.code).toBe('DATASET_EXISTS');
  });

  it('同幂等键重试不推进版本', async () => {
    const { url, mailer } = await boot();
    let session = { access: '', refresh: '' };
    const client = createCloudClient(url, {
      getAccessToken: () => session.access,
      getRefreshToken: () => session.refresh,
      onTokens: (t) => {
        session = { access: t.accessToken, refresh: t.refreshToken };
      },
    });
    await client.requestCode('idem@example.com');
    await client.verify('idem@example.com', mailer.lastCode('idem@example.com')!, '机');
    const snap = snapshot();
    const key = '33333333-3333-4333-8333-333333333333';
    const a = await pushLocalSnapshot(client, snap, INITIAL_CLOUD_CHECKPOINT, { idempotencyKey: key });
    const b = await pushLocalSnapshot(client, snap, INITIAL_CLOUD_CHECKPOINT, { idempotencyKey: key });
    expect(a.ok && b.ok).toBe(true);
    expect(a.checkpoint.remoteRevision).toBe(b.checkpoint.remoteRevision);
  });

  it('绑定预览：空云端提示上传，非空且无共同基线进入冲突', async () => {
    const { url, mailer } = await boot();
    const auth = await login(url, mailer, 'preview@example.com');
    const client = createCloudClient(url, {
      getAccessToken: () => auth.accessToken,
      getRefreshToken: () => auth.refreshToken,
    });
    const empty = await previewBinding(client, snapshot(), true, INITIAL_CLOUD_CHECKPOINT);
    expect(empty.kind).toBe('empty_remote');

    const pushed = await pushLocalSnapshot(client, snapshot(), INITIAL_CLOUD_CHECKPOINT, {
      idempotencyKey: '44444444-4444-4444-8444-444444444444',
    });
    expect(pushed.ok).toBe(true);

    const other = snapshot();
    other.records.weeklyGoal = 9;
    const conflict = await previewBinding(client, other, true, INITIAL_CLOUD_CHECKPOINT);
    expect(conflict.kind).toBe('conflict');
  });

  it('错误码可被客户端读到，且不含业务正文', async () => {
    const { url } = await boot();
    const client = createCloudClient(url);
    await expect(client.requestCode('not-an-email')).rejects.toMatchObject({
      status: 422,
    });
    try {
      await client.requestCode('not-an-email');
    } catch (error) {
      expect(error).toBeInstanceOf(CloudClientError);
      const err = error as CloudClientError;
      expect(err.message).not.toMatch(/@/);
      expect(err.code).toBeTruthy();
    }
  });

  it('退出登录：access token 过期时先刷新再撤销服务端会话', async () => {
    const { url, mailer } = await boot();
    let session = { access: '', refresh: '' };
    let unauthorized = 0;
    const client = createCloudClient(url, {
      getAccessToken: () => session.access,
      getRefreshToken: () => session.refresh,
      onTokens: (t) => {
        session = { access: t.accessToken, refresh: t.refreshToken };
      },
      onUnauthorized: () => {
        unauthorized += 1;
      },
    });
    await client.requestCode('logout@example.com');
    const tokens = await client.verify('logout@example.com', mailer.lastCode('logout@example.com')!, '机');
    // 模拟 access token 已过期（服务端拒绝），refresh token 仍然有效
    session = { access: 'expired.access.token', refresh: tokens.refreshToken };
    await client.logout();
    expect(unauthorized).toBeGreaterThan(0);
    // 服务端会话已撤销：原 refresh token 不能再换新令牌
    const res = await fetch(`${url}/api/cloud/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    expect(res.status).toBe(401);
  });
});

describe('商业云服务地址校验', () => {
  it('只允许 https，本机调试保留 loopback http', () => {
    expect(cloudEndpointIssue('https://cloud.example.com')).toBeNull();
    expect(cloudEndpointIssue('https://cloud.example.com/prefix/')).toBeNull();
    expect(cloudEndpointIssue('http://127.0.0.1:8787')).toBeNull();
    expect(cloudEndpointIssue('http://localhost:8787')).toBeNull();
    expect(cloudEndpointIssue('http://[::1]:8787')).toBeNull();
    expect(cloudEndpointIssue('http://192.168.1.10:8787')).toMatch(/https/);
    expect(cloudEndpointIssue('http://cloud.example.com')).toMatch(/https/);
    expect(cloudEndpointIssue('ftp://cloud.example.com')).toMatch(/https/);
    expect(cloudEndpointIssue('https://user:pass@cloud.example.com')).toMatch(/账号/);
    expect(cloudEndpointIssue('https://cloud.example.com?x=1')).toMatch(/查询/);
    expect(cloudEndpointIssue('https://cloud.example.com#frag')).toMatch(/片段/);
    expect(cloudEndpointIssue('not a url')).toMatch(/格式/);
    expect(cloudEndpointIssue('   ')).toMatch(/请填写/);
  });

  it('createCloudClient 拒绝非 https 的远程地址', () => {
    expect(() => createCloudClient('http://192.168.1.10:8787')).toThrow(/https/);
    expect(() => createCloudClient('http://127.0.0.1:8787')).not.toThrow();
  });
});
