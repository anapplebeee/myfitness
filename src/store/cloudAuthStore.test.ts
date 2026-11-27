import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KEYS } from './storageKeys';
import {
  clearCloudSession,
  loadCloudSession,
  loadCloudSettings,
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
  it('默认服务地址指向本机内测端口，不指向任何生产域名', () => {
    expect(loadCloudSettings().endpoint).toBe('http://127.0.0.1:8787');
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
});
