import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KEYS } from './storageKeys';
import {
  clearCloudSession,
  INITIAL_CLOUD_CHECKPOINT,
  loadCloudCheckpoint,
  loadCloudSession,
  loadCloudSettings,
  saveCloudCheckpoint,
  saveCloudSession,
  saveCloudSettings,
} from './cloudAuthStore';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    _map: map,
  };
}

let storage: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  storage = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
});
afterEach(() => storage.clear());

describe('cloudAuthStore', () => {
  it('未配置时不预填本机地址，也不指向任何生产域名', () => {
    expect(loadCloudSettings().endpoint).toBe('');
  });

  it('会话写在独立键上，不进业务状态键', () => {
    saveCloudSettings({ endpoint: 'http://127.0.0.1:8787', deviceName: '机', email: 'a@b.c' });
    saveCloudSession({
      accountId: 'acc_1',
      email: 'a@b.c',
      sessionId: 'ses_1',
      accessToken: 'tok_access',
      accessExpiresAt: '2026-11-27T01:00:00.000Z',
      refreshToken: 'tok_refresh',
      refreshExpiresAt: '2026-12-27T01:00:00.000Z',
    });
    expect(storage.getItem(KEYS.state)).toBeNull();
    expect(storage.getItem(KEYS.cloudSession)).toContain('tok_refresh');
    expect(loadCloudSession()?.accessToken).toBe('tok_access');
    clearCloudSession();
    expect(loadCloudSession()).toBeNull();
  });

  it('同步检查点按账号与服务地址隔离，换号不会沿用旧 etag/摘要', () => {
    const scopeA = { accountId: 'acc_a', endpoint: 'https://a.example' };
    saveCloudCheckpoint(
      { ...INITIAL_CLOUD_CHECKPOINT, remoteEtag: 'etag-a', remoteRevision: 3, lastSyncedHash: 'hash-a', remoteDatasetId: 'ds_a' },
      scopeA,
    );
    expect(loadCloudCheckpoint(scopeA)).toMatchObject({ remoteEtag: 'etag-a', remoteRevision: 3, lastSyncedHash: 'hash-a' });
    // 换账号：按从未同步过处理，不暴露旧检查点
    expect(loadCloudCheckpoint({ accountId: 'acc_b', endpoint: 'https://a.example' })).toEqual(INITIAL_CLOUD_CHECKPOINT);
    // 同一账号但换服务地址：同样失效
    expect(loadCloudCheckpoint({ accountId: 'acc_a', endpoint: 'https://b.example' })).toEqual(INITIAL_CLOUD_CHECKPOINT);
    // 无作用域读取保留兼容（供内部/测试读取完整记录）
    expect(loadCloudCheckpoint().remoteEtag).toBe('etag-a');
  });

  it('不带作用域保存的旧检查点不会匹配任何带作用域的账号', () => {
    saveCloudCheckpoint({ ...INITIAL_CLOUD_CHECKPOINT, remoteEtag: 'legacy', remoteRevision: 2 });
    expect(loadCloudCheckpoint({ accountId: 'acc_a', endpoint: 'https://a.example' })).toEqual(INITIAL_CLOUD_CHECKPOINT);
  });
});
