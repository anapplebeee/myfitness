/**
 * 商业云 HTTP 客户端：/api/cloud/v1。
 *
 * 只负责把协议说清楚——状态码分流、条件头、幂等键、令牌刷新。
 * 绑定预览和冲突决策在 cloud-sync.ts。不预设任何生产域名。
 */

export interface CloudErrorBody {
  code: string;
  message: string;
  requestId?: string;
}

export class CloudClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'CloudClientError';
  }

  get retryable(): boolean {
    return this.status >= 500 || this.status === 429 || this.status === 0;
  }
}

export interface CloudResponse<T> {
  status: number;
  body: T;
  etag: string | null;
  replay: boolean;
  requestId: string | null;
}

export interface TokenPair {
  accountId: string;
  created?: boolean;
  deviceName?: string;
  sessionId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
  recentAuthToken?: string;
  recentAuthExpiresAt?: string;
  recentAuthPurpose?: string;
}

export type DatasetStatus = 'never_initialized' | 'active' | 'deleted';

export interface DatasetView {
  status: DatasetStatus;
  datasetId: string | null;
  epoch: number;
  revision?: number;
  snapshotHash?: string;
  schemaVersion?: number;
  ruleVersion?: number;
  updatedAt?: string;
  etag: string;
  snapshot?: unknown;
  deletionId?: string;
  deletedAt?: string;
}

export interface CloudSessionHooks {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  onTokens?: (tokens: TokenPair) => void;
  onUnauthorized?: () => void;
}

function normalizeBase(endpoint: string): string {
  return endpoint.replace(/\/$/, '');
}

function parseError(status: number, json: unknown, requestId: string | null): CloudClientError {
  const body = (json ?? {}) as CloudErrorBody & { error?: CloudErrorBody; retryAfterSeconds?: number };
  const inner = body.error ?? body;
  return new CloudClientError(
    status,
    inner.code ?? (status === 0 ? 'NETWORK' : 'UNKNOWN'),
    inner.message ?? (status === 0 ? '网络错误' : '未知错误'),
    inner.requestId ?? requestId ?? undefined,
    body.retryAfterSeconds,
  );
}

function safeJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createCloudClient(endpoint: string, hooks: CloudSessionHooks = {
  getAccessToken: () => null,
  getRefreshToken: () => null,
}) {
  const base = normalizeBase(endpoint);
  /** 并发 401 单飞刷新锁：避免多个并发请求重复提交同一刷新令牌触发服务端重放撤销。 */
  let refreshInFlight: Promise<TokenPair> | null = null;

  async function send<T>(path: string, init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    auth?: boolean;
  } = {}, allowRefresh = true): Promise<CloudResponse<T>> {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.body !== undefined) headers['content-type'] ??= 'application/json';
    if (init.auth !== false) {
      const token = hooks.getAccessToken();
      if (token) headers.authorization = `Bearer ${token}`;
    }
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, {
        method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      });
    } catch (error) {
      throw new CloudClientError(0, 'NETWORK', error instanceof Error ? error.message : '网络错误');
    }

    const text = await res.text();
    const json = safeJson(text);
    const requestId = res.headers.get('x-request-id');
    if (res.status === 401 && allowRefresh && init.auth !== false && hooks.getRefreshToken()) {
      await refresh();
      return send<T>(path, init, false);
    }
    if (!res.ok) {
      const err = parseError(res.status, json, requestId);
      if (err.status === 401) hooks.onUnauthorized?.();
      throw err;
    }
    return {
      status: res.status,
      body: json as T,
      etag: res.headers.get('etag'),
      replay: res.headers.get('idempotent-replay') === 'true',
      requestId,
    };
  }

  async function requestCode(email: string, purpose: 'login' | 'delete' = 'login'): Promise<void> {
    await send('/api/cloud/v1/auth/code', { body: { email, purpose }, auth: false });
  }

  async function verify(email: string, code: string, deviceName: string, purpose: 'login' | 'delete' = 'login'): Promise<TokenPair> {
    const res = await send<TokenPair>('/api/cloud/v1/auth/verify', {
      body: { email, code, deviceName, purpose },
      auth: false,
    });
    if (purpose === 'login') hooks.onTokens?.(res.body);
    return res.body;
  }

  async function refresh(): Promise<TokenPair> {
    if (refreshInFlight) return refreshInFlight;
    const refreshToken = hooks.getRefreshToken();
    if (!refreshToken) throw new CloudClientError(401, 'UNAUTHORIZED', '没有刷新令牌');
    refreshInFlight = (async () => {
      try {
        const res = await send<TokenPair>('/api/cloud/v1/auth/refresh', {
          body: { refreshToken },
          auth: false,
        }, false);
        hooks.onTokens?.(res.body);
        return res.body;
      } catch (error) {
        if (error instanceof CloudClientError && error.status === 401) hooks.onUnauthorized?.();
        throw error;
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  async function logout(): Promise<void> {
    try {
      await send('/api/cloud/v1/auth/logout', { method: 'POST' }, false);
    } catch (error) {
      if (!(error instanceof CloudClientError && error.status === 401)) throw error;
    } finally {
      hooks.onUnauthorized?.();
    }
  }

  async function health(): Promise<{ status: string; apiVersion: string }> {
    const res = await send<{ status: string; apiVersion: string }>('/api/cloud/v1/health', { auth: false }, false);
    return res.body;
  }

  async function getDataset(): Promise<CloudResponse<DatasetView>> {
    return send<DatasetView>('/api/cloud/v1/dataset');
  }

  async function putDataset(input: {
    snapshot: unknown;
    epoch?: number | null;
    idempotencyKey: string;
    ifMatch?: string;
    ifNoneMatch?: string;
  }): Promise<CloudResponse<DatasetView>> {
    const headers: Record<string, string> = { 'Idempotency-Key': input.idempotencyKey };
    if (input.ifMatch) headers['If-Match'] = input.ifMatch;
    if (input.ifNoneMatch) headers['If-None-Match'] = input.ifNoneMatch;
    const body: Record<string, unknown> = { snapshot: input.snapshot };
    if (input.epoch != null) body.epoch = input.epoch;
    return send<DatasetView>('/api/cloud/v1/dataset', { method: 'PUT', body, headers });
  }

  return { requestCode, verify, refresh, logout, health, getDataset, putDataset, send };
}

export type CloudClient = ReturnType<typeof createCloudClient>;
