/**
 * 商业云会话与设备设置。
 *
 * 令牌必须与业务快照分开：进 AppState 就会被导出、同步、备份，
 * 等于把刷新令牌交给任何拿到 JSON 的人。这里只写本机设备级存储。
 */
import { KEYS } from './storageKeys';

export interface CloudSettings {
  endpoint: string;
  deviceName: string;
  email: string;
}

export interface CloudSession {
  accountId: string;
  email: string;
  sessionId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export interface CloudSyncCheckpoint {
  generation: number;
  lastSyncedHash: string | null;
  remoteRevision: number;
  remoteEtag: string | null;
  remoteEpoch: number | null;
  remoteDatasetId: string | null;
  inflightKey: string | null;
  inflightHash?: string | null;
}

const INITIAL_CHECKPOINT: CloudSyncCheckpoint = {
  generation: 0,
  lastSyncedHash: null,
  remoteRevision: 0,
  remoteEtag: null,
  remoteEpoch: null,
  remoteDatasetId: null,
  inflightKey: null,
  inflightHash: null,
};

function readJson<T>(key: string): T | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 配额满时不抛，调用方下次再试 */
  }
}

export function loadCloudSettings(): CloudSettings {
  const saved = readJson<Partial<CloudSettings>>(KEYS.cloudSettings);
  return {
    endpoint: saved?.endpoint?.trim() ?? '',
    deviceName: saved?.deviceName?.trim() || 'MyFit',
    email: saved?.email?.trim() ?? '',
  };
}

export function saveCloudSettings(next: CloudSettings): void {
  writeJson(KEYS.cloudSettings, {
    endpoint: next.endpoint.trim(),
    deviceName: next.deviceName.trim() || 'MyFit',
    email: next.email.trim(),
  });
}

export function loadCloudSession(): CloudSession | null {
  const saved = readJson<CloudSession>(KEYS.cloudSession);
  if (!saved?.accessToken || !saved.refreshToken || !saved.accountId) return null;
  return saved;
}

export function saveCloudSession(session: CloudSession): void {
  writeJson(KEYS.cloudSession, session);
}

export function clearCloudSession(): void {
  try {
    localStorage.removeItem(KEYS.cloudSession);
  } catch {
    /* ignore */
  }
}

export function loadCloudCheckpoint(): CloudSyncCheckpoint {
  return { ...INITIAL_CHECKPOINT, ...readJson<Partial<CloudSyncCheckpoint>>(KEYS.cloudSync) };
}

export function saveCloudCheckpoint(next: CloudSyncCheckpoint): void {
  writeJson(KEYS.cloudSync, next);
}

export function clearCloudCheckpoint(): void {
  try {
    localStorage.removeItem(KEYS.cloudSync);
  } catch {
    /* ignore */
  }
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idemp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export { INITIAL_CHECKPOINT as INITIAL_CLOUD_CHECKPOINT };
