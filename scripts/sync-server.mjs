/**
 * 同步服务端：apiVersion=1，契约见 docs/sync-contract.md。
 *
 * 当前仍是单实例 v1，非文档中的 v2 代次协议。写入顺序：
 * 1. 认证 → 2. 幂等键 → 3. 幂等查找（必须在条件校验之前）
 * → 4. JSON → 5. schema → 6. 大小 → 7. datasetId 绑定
 * → 8. 条件头 → 9. 单事务提交
 */

import { createServer } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { open, readFile, mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const API_VERSION = 1;
const DEFAULT_MAX_SNAPSHOT = 32 * 1024 * 1024;
const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 规范化序列化：键排序、数组保序，与服务端客户端必须一致。 */
function canonicalize(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const out = {};
  for (const k of Object.keys(value).sort()) {
    if (value[k] === undefined) continue;
    out[k] = canonicalize(value[k]);
  }
  return out;
}

function canonicalJson(v) {
  return JSON.stringify(canonicalize(v));
}

function sha256(s) {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

export function createSyncServer(options = {}) {
  const dataDir = options.dataDir ?? join(process.cwd(), 'data');
  const token = options.token ?? null;
  const maxSnapshotBytes = options.maxSnapshotBytes ?? DEFAULT_MAX_SNAPSHOT;
  if (!Number.isSafeInteger(maxSnapshotBytes) || maxSnapshotBytes < 1) throw new Error('无效的快照大小上限');
  const now = options.now ?? (() => Date.now());

  /** 单数据集状态。 */
  const store = {
    datasetId: null,
    revision: 0,
    snapshot: null,
    snapshotHash: null,
    updatedAt: null,
  };
  /** 幂等表：key → 记录。 */
  let idempotency = new Map();
  const stateFile = join(dataDir, 'dataset.json');
  const backupFile = join(dataDir, 'backup.json');

  async function load() {
    let raw;
    try {
      raw = await readFile(stateFile, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      try {
        await stat(backupFile);
      } catch (backupError) {
        if (backupError.code === 'ENOENT') return;
        throw backupError;
      }
      throw new Error('仅找到旧备份，当前同步状态缺失，请手动核对后恢复');
    }
    // 仅文件不存在代表首次启动。解析失败、摘要不符或头部残缺都不是空库。
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error('同步状态文件无法解析，请检查备份');
    }
    const saved = data?.store;
    const empty = saved?.revision === 0;
    if (!saved || !Number.isSafeInteger(saved.revision) || saved.revision < 0
      || !Array.isArray(data.idempotency)
      || data.idempotency.some((r) => !r || typeof r.key !== 'string' || !Number.isFinite(r.createdAt))
      || (empty
        ? saved.snapshot !== null || saved.datasetId !== null || saved.snapshotHash !== null
        : validateSnapshot(saved.snapshot) || saved.snapshot.datasetId !== saved.datasetId
          || sha256(canonicalJson(saved.snapshot)) !== saved.snapshotHash)) {
      throw new Error('同步状态或快照摘要不一致，请检查备份');
    }
    Object.assign(store, saved);
    idempotency = new Map(data.idempotency.map((rec) => [rec.key, rec]));
  }

  // 单实例服务，所有条件判断和发布都经同一队列。读请求只看到已提交的状态。
  let writes = Promise.resolve();
  function enqueueWrite(operation) {
    const pending = writes.then(operation);
    writes = pending.catch(() => {}); // 一次 I/O 失败不应阻断随后重试。
    return pending;
  }

  async function atomicWrite(path, data) {
    const temp = path + '.tmp-' + randomUUID();
    const handle = await open(temp, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(data), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, path);
    } catch (cause) {
      await unlink(temp).catch(() => {});
      throw cause;
    }
  }

  async function commit(next, receipt) {
    const receipts = new Map();
    // v1 允许清空后显式重新初始化。旧键仍须保留至到期，但不再代表成功。
    const reset = !store.snapshot || !next.snapshot;
    for (const [key, entry] of idempotency) {
      if (receipt.createdAt - entry.createdAt >= IDEMPOTENCY_TTL_MS) continue;
      receipts.set(key, reset ? { ...entry, retired: true } : entry);
    }
    receipts.set(receipt.key, receipt);
    await mkdir(dataDir, { recursive: true });
    if (store.snapshot) {
      await atomicWrite(backupFile, { revision: store.revision, snapshot: store.snapshot, at: next.updatedAt });
    }
    await atomicWrite(stateFile, { store: next, idempotency: [...receipts.values()] });
    Object.assign(store, next);
    idempotency = receipts;
  }

  function send(res, status, body, headers = {}) {
    const payload = body === undefined ? '' : JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-api-version': String(API_VERSION),
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'ETag, X-Api-Version',
      ...headers,
    });
    res.end(payload);
  }

  function error(res, status, code, message, headers = {}) {
    send(res, status, { error: { code, message } }, headers);
  }

  function authorized(req) {
    if (!token) return true; // 未配置口令时开放（仅限本机/局域网自用）
    const header = req.headers.authorization ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(header);
    if (!m) return false;
    const given = Buffer.from(m[1]);
    const expected = Buffer.from(token);
    if (given.length !== expected.length) return false;
    return timingSafeEqual(given, expected);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > maxSnapshotBytes * 2) {
        throw Object.assign(new Error('too large'), { code: 'too_large' });
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  /** 引用完整性：只做结构级检查，不重建业务。 */
  function validateSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return 'snapshot 必须是对象';
    if (snap.schemaVersion !== 1) return '不支持的 schemaVersion';
    if (typeof snap.datasetId !== 'string' || !snap.datasetId) return '缺少 datasetId';
    if (!snap.records || typeof snap.records !== 'object') return '缺少 records';
    const r = snap.records;
    for (const key of ['sessions', 'weights', 'foods', 'occurrences', 'weekGoals', 'customTemplates']) {
      if (!Array.isArray(r[key])) return `records.${key} 必须是数组`;
    }
    for (const key of ['water', 'goals', 'customExercises', 'customFoods']) {
      if (r[key] !== undefined && !Array.isArray(r[key])) return `records.${key} 必须是数组`;
    }
    const seen = new Set();
    for (const s of r.sessions) {
      if (!s?.id) return '会话缺少 id';
      if (seen.has(s.id)) return `会话 id 重复：${s.id}`;
      seen.add(s.id);
      if (!Array.isArray(s.exercises)) return `会话 ${s.id} 的 exercises 必须是数组`;
      for (const ex of s.exercises) {
        if (!Array.isArray(ex?.sets)) return '训练动作缺少组列表';
        for (const st of ex.sets ?? []) {
          if (!st || typeof st !== 'object') return '训练组格式无效';
          if (st.loadGrams != null && st.loadGrams < 0) return `会话 ${s.id} 出现负重量`;
          if (st.reps != null && st.reps < 0) return `会话 ${s.id} 出现负次数`;
        }
      }
    }
    return null;
  }

  async function writeDataset(req, res, key, rawBody) {
    const method = req.method;
    const removing = method === 'DELETE';
    const path = '/api/dataset';
    const ifMatch = req.headers['if-match'];
    const ifNone = req.headers['if-none-match'];
    const hashInput = removing ? { method, path } : { method, path, body: rawBody };
    const requestHash = sha256(canonicalJson(hashInput));
    // 保持旧数据文件的请求哈希可读；新回执还必须匹配原条件。
    const condition = JSON.stringify([ifMatch ?? null, ifNone ?? null]);
    const prior = idempotency.get(key);
    if (prior && now() - prior.createdAt < IDEMPOTENCY_TTL_MS) {
      if (prior.retired || prior.requestHash !== requestHash || (prior.condition && prior.condition !== condition)
        || (removing ? store.snapshot !== null : !store.snapshot)) {
        return error(res, 409, 'IDEMPOTENCY_CONFLICT', '幂等键与当前数据集或请求不一致');
      }
      if (removing) return send(res, 204);
      return send(res, 200, {
        revision: prior.responseRevision, snapshotHash: prior.snapshotHash, idempotent: true,
      }, { etag: '"' + prior.responseRevision + '"' });
    }

    let snapshot = null;
    if (!removing) {
      try {
        snapshot = JSON.parse(rawBody);
      } catch {
        return error(res, 400, 'INVALID_JSON', '请求体不是合法 JSON');
      }
      const issue = validateSnapshot(snapshot);
      if (issue) return error(res, 422, 'SCHEMA_INVALID', issue);
      const bytes = Buffer.byteLength(rawBody, 'utf8');
      if (bytes > maxSnapshotBytes) {
        return error(res, 413, 'PAYLOAD_TOO_LARGE', '快照超出服务端上限');
      }
      if (store.datasetId && snapshot.datasetId !== store.datasetId) {
        return error(res, 409, 'DATASET_MISMATCH', 'datasetId 与服务端已绑定值不一致');
      }
    }

    const creating = !removing && ifMatch === undefined && ifNone === '*';
    const matching = Boolean(ifMatch) && ifNone === undefined;
    if (!creating && !matching) {
      return error(res, 428, 'PRECONDITION_REQUIRED', '仅允许初始化条件或当前版本条件');
    }
    const currentTag = '"' + store.revision + '"';
    if (creating ? store.snapshot !== null : !store.snapshot || ifMatch !== currentTag) {
      return error(res, 412, 'PRECONDITION_FAILED', '服务端版本已变化', { etag: currentTag });
    }

    const createdAt = now();
    const next = {
      datasetId: snapshot?.datasetId ?? null,
      revision: removing ? 0 : store.revision + 1,
      snapshot,
      snapshotHash: removing ? null : sha256(canonicalJson(snapshot)),
      updatedAt: new Date(createdAt).toISOString(),
    };
    await commit(next, {
      key, requestHash, condition, responseStatus: removing ? 204 : 200,
      responseRevision: next.revision, snapshotHash: next.snapshotHash, createdAt,
    });
    if (removing) return send(res, 204);
    return send(res, 200, { revision: next.revision, snapshotHash: next.snapshotHash },
      { etag: '"' + next.revision + '"' });
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'Authorization, If-Match, If-None-Match, Idempotency-Key, Content-Type',
        'access-control-max-age': '600',
        'access-control-expose-headers': 'ETag, X-Api-Version',
      });
      res.end();
      return;
    }

    try {
      // ---- health：不泄露任何状态细节 ----
      if (path === '/api/health' && method === 'GET') {
        send(res, 200, {
          ok: true,
          apiVersion: API_VERSION,
          maxSnapshotBytes,
        });
        return;
      }

      if (!authorized(req)) {
        error(res, 401, 'UNAUTHORIZED', '需要有效的 Bearer token');
        return;
      }

      // ---- GET ----
      if (path === '/api/dataset' && method === 'GET') {
        if (!store.snapshot) {
          error(res, 404, 'DATASET_EMPTY', '服务端还没有数据');
          return;
        }
        const etag = `"${store.revision}"`;
        const inm = req.headers['if-none-match'];
        if (inm && inm === etag) {
          res.writeHead(304, {
            etag,
            'cache-control': 'no-store',
            'x-api-version': String(API_VERSION),
            'access-control-allow-origin': '*',
            'access-control-expose-headers': 'ETag, X-Api-Version',
          });
          res.end();
          return;
        }
        send(res, 200, store.snapshot, { etag });
        return;
      }

      if (path === '/api/dataset' && (method === 'PUT' || method === 'DELETE')) {
        const key = req.headers['idempotency-key'];
        if (!key) return error(res, 428, 'IDEMPOTENCY_KEY_REQUIRED', '缺少 Idempotency-Key');
        // 先独立读完正文再排队，不让一个慢连接阻塞其他设备。
        let body;
        if (method === 'PUT') {
          try {
            body = await readBody(req);
          } catch {
            return error(res, 413, 'PAYLOAD_TOO_LARGE', '请求体过大');
          }
        }
        await enqueueWrite(() => writeDataset(req, res, key, body));
        return;
      }

      error(res, 404, 'NOT_FOUND', '未知路径');
    } catch {
      error(res, 500, 'INTERNAL', '服务暂时不可用，请检查存储后重试');
    }
  });

  return {
    server,
    load,
    state: store,
    listen(port, host = '127.0.0.1') {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address()));
      });
    },
    close() {
      return new Promise((resolve) => server.close(resolve));
    },
    /** 测试用：清空内存状态。 */
    reset() {
      store.datasetId = null;
      store.revision = 0;
      store.snapshot = null;
      store.snapshotHash = null;
      store.updatedAt = null;
      idempotency.clear();
    },
  };
}

const isMain = process.argv[1] && process.argv[1].endsWith('sync-server.mjs');
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? '127.0.0.1';
  const srv = createSyncServer({
    dataDir: process.env.DATA_DIR ?? './data',
    token: process.env.SYNC_TOKEN ?? null,
    maxSnapshotBytes: process.env.MAX_SNAPSHOT_BYTES ? Number(process.env.MAX_SNAPSHOT_BYTES) : undefined,
  });
  await srv.load();
  const addr = await srv.listen(port, host);
  console.log(`sync server on http://${host}:${addr.port}  apiVersion=${API_VERSION}`);
  console.log(`dataset bound: ${srv.state.datasetId ?? '(none)'}  revision=${srv.state.revision}`);
}
