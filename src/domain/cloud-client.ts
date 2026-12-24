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
  return endpoint.trim().replace(/\/+$/, '');
}

/**
 * 校验云服务地址；返回错误文案或 null。
 *
 * HTTPS 页面（PWA）与 Android 壳（https scheme、关闭混合内容）都会拦截对
 * 明文 http 的跨域请求；桌面端若放行 http，令牌与整份快照还会明文上网。
 * 因此只允许 https://，本机调试保留 localhost / 127.0.0.1 / ::1 的 http。
 */
export function cloudEndpointIssue(input: string): string | null {
  const raw = input.trim();
  if (!raw) return '请填写云服务地址';
  if (raw.length > 512) return '服务地址过长';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return '服务地址格式不正确，请填写完整的 https:// 地址';
  }
  if (url.username || url.password) return '服务地址不能包含账号或密码';
  if (url.search || url.hash) return '服务地址不能包含查询参数或片段';
  const host = url.hostname.toLowerCase();
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (url.protocol === 'http:') {
    return loopback ? null : '服务地址必须使用 https://（仅本机 localhost / 127.0.0.1 可用 http）';
  }
  if (url.protocol !== 'https:') return '服务地址必须使用 https://';
  return null;
}

export type OtpPurpose = 'login' | 'delete_dataset' | 'delete_account';

function parseError(
  status: number,
  json: unknown,
  requestId: string | null,
  retryAfterHeader?: string | null,
): CloudClientError {
  const body = (json ?? {}) as CloudErrorBody & {
    error?: CloudErrorBody & { retryAfterSeconds?: number };
    retryAfterSeconds?: number;
  };
  const inner = body.error ?? body;
  const headerRetry = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfter =
    typeof inner.retryAfterSeconds === 'number'
      ? inner.retryAfterSeconds
      : typeof body.retryAfterSeconds === 'number'
        ? body.retryAfterSeconds
        : Number.isFinite(headerRetry) && headerRetry > 0
          ? headerRetry
          : undefined;
  return new CloudClientError(
    status,
    inner.code ?? (status === 0 ? 'NETWORK' : 'UNKNOWN'),
    inner.message ?? (status === 0 ? '网络错误' : '未知错误'),
    inner.requestId ?? requestId ?? undefined,
    retryAfter,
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

const REQUEST_TIMEOUT_MS = 30_000;

export function createCloudClient(endpoint: string, hooks: CloudSessionHooks = {
  getAccessToken: () => null,
  getRefreshToken: () => null,
}) {
  const endpointIssue = cloudEndpointIssue(endpoint);
  if (endpointIssue) throw new Error(endpointIssue);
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
    let usedToken: string | null = null;
    if (init.auth !== false) {
      usedToken = hooks.getAccessToken();
      if (usedToken) headers.authorization = `Bearer ${usedToken}`;
    }
    let res: Response;
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        : undefined;
    try {
      res = await fetch(`${base}${path}`, {
        method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      const isTimeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new CloudClientError(
        0,
        isTimeout ? 'TIMEOUT' : 'NETWORK',
        isTimeout ? '请求超时，请检查网络连接' : error instanceof Error ? error.message : '网络错误',
      );
    }

    const text = await res.text();
    const json = safeJson(text);
    const requestId = res.headers.get('x-request-id');
    if (res.status === 401 && allowRefresh && init.auth !== false && hooks.getRefreshToken()) {
      // 若其他并发请求已完成刷新且换上了新令牌，直接用新令牌重试，避免重复轮换
      const latestToken = hooks.getAccessToken();
      if (!latestToken || latestToken === usedToken) {
        await refresh();
      }
      return send<T>(path, init, false);
    }
    if (!res.ok) {
      const err = parseError(res.status, json, requestId, res.headers.get('retry-after'));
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

  async function requestCode(email: string, purpose: OtpPurpose = 'login'): Promise<void> {
    await send('/api/cloud/v1/auth/code', { body: { email, purpose }, auth: false });
  }

  async function verify(
    email: string,
    code: string,
    deviceName: string,
    purpose: OtpPurpose = 'login',
  ): Promise<TokenPair> {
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
      /*
       * 允许刷新：access token 只有 15 分钟。过期后若直接发注销请求会得到 401，
       * 旧实现只清本地，服务端会话与 30 天 refresh token 仍然有效。
       * 先单飞刷新换新令牌，再调用服务端注销，确保会话真正撤销。
       */
      await send('/api/cloud/v1/auth/logout', { method: 'POST' }, true);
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

  async function replaceDataset(input: {
    snapshot: unknown;
    epoch?: number | null;
    idempotencyKey: string;
    ifMatch: string;
  }): Promise<CloudResponse<DatasetView>> {
    const headers: Record<string, string> = {
      'Idempotency-Key': input.idempotencyKey,
      'If-Match': input.ifMatch,
    };
    const body: Record<string, unknown> = { snapshot: input.snapshot };
    if (input.epoch != null) body.epoch = input.epoch;
    return send<DatasetView>('/api/cloud/v1/dataset/replace', { method: 'POST', body, headers });
  }

  return { requestCode, verify, refresh, logout, health, getDataset, putDataset, replaceDataset, send };
}

export type CloudClient = ReturnType<typeof createCloudClient>;
