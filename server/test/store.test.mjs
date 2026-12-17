/**
 * 存储层测试：原子提交、事务回滚、台账篡改检测。
 *
 * 这些性质无法从 HTTP 层观察到，但它们决定"数据会不会莫名其妙少一条"，
 * 所以单独测，而且直接测文件。
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { appendLedger, verifyLedger } from '../store/ledger.mjs';
import { IntegrityError, createFileStore } from '../store/file.mjs';
import { createMemoryStore } from '../store/memory.mjs';
import { createState } from '../store/state.mjs';
import { createTestServer, getDataset, login, makeSnapshot, putDataset, request } from './helpers.mjs';

/** @type {string} */
let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'myfit-cloud-'));
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('文件存储', () => {
  it('HTTP 提交后重启：当前快照、上一版和幂等回执一致', async () => {
    const path = join(dir, 'http-restart');
    const open = async () => createTestServer({ store: await createFileStore({ dir: path }) });
    let running = await open();
    const close = async () => { await running.close(); await running.store.close(); };
    const email = 'restart@example.com';
    try {
      const auth = await login(running.url, running.mailer, email);
      const init = await putDataset(running.url, auth.accessToken, {
        snapshot: makeSnapshot('local'), etag: '*', idempotencyKey: 'restart-init',
      });
      const input = {
        snapshot: makeSnapshot(init.body.datasetId, { weeklyGoal: 6 }),
        etag: init.body.etag, idempotencyKey: 'restart-update',
      };
      const update = await putDataset(running.url, auth.accessToken, input);
      assert.equal(update.status, 200);
      await close();
      running = await open();
      const retry = await putDataset(running.url, auth.accessToken, input);
      assert.equal(retry.headers['idempotent-replay'], 'true');
      assert.equal(retry.body.etag, update.body.etag);
      const saved = await getDataset(running.url, auth.accessToken);
      assert.equal(saved.body.snapshot.records.weeklyGoal, 6);
      const list = await request(running.url, '/api/cloud/v1/dataset/versions', {
        headers: { Authorization: 'Bearer ' + auth.accessToken },
      });
      assert.deepEqual(list.body.versions.map((v) => v.revision), [1]);
    } finally {
      await close();
    }
  });

  it('提交后重新打开数据仍在', async () => {
    const path = join(dir, 'persist');
    const first = await createFileStore({ dir: path });
    await first.transaction(['k'], (state) => {
      state.accounts.acc1 = { accountId: 'acc1', status: 'active' };
      appendLedger(state, { at: '2026-10-29T02:00:00.000Z', kind: 'dataset_update' });
      return { result: null };
    });
    await first.close();

    const second = await createFileStore({ dir: path });
    const accounts = await second.read((state) => Object.keys(state.accounts));
    const ledger = await second.read((state) => state.ledger.length);
    await second.close();

    assert.deepEqual(accounts, ['acc1']);
    assert.equal(ledger, 1);
  });

  it('事务抛错不留半截状态', async () => {
    const path = join(dir, 'rollback');
    const store = await createFileStore({ dir: path });

    await assert.rejects(
      store.transaction(['k'], (state) => {
        state.accounts.leak = { accountId: 'leak' };
        throw new Error('boom');
      }),
      /boom/,
    );

    const accounts = await store.read((state) => Object.keys(state.accounts));
    assert.deepEqual(accounts, []);
    await store.close();
  });

  it('同一 key 的事务串行执行', async () => {
    const store = createMemoryStore();
    await store.transaction(['counter'], (state) => {
      state.accounts.counter = { value: 0 };
      return { result: null };
    });

    await Promise.all(
      Array.from({ length: 20 }, () =>
        store.transaction(['counter'], (state) => {
          state.accounts.counter.value += 1;
          return { result: null };
        }),
      ),
    );

    const value = await store.read((state) => state.accounts.counter.value);
    assert.equal(value, 20);
  });

  it('不同 key 的事务不会互相等待出死锁', async () => {
    const store = createMemoryStore();
    await store.transaction(['a', 'b'], (state) => {
      state.accounts.a = { value: 0 };
      state.accounts.b = { value: 0 };
      return { result: null };
    });

    await Promise.all([
      store.transaction(['a', 'b'], (state) => {
        state.accounts.a.value += 1;
        return { result: null };
      }),
      store.transaction(['b', 'a'], (state) => {
        state.accounts.b.value += 1;
        return { result: null };
      }),
    ]);

    const snapshot = await store.read((state) => ({ ...state.accounts }));
    assert.equal(snapshot.a.value, 1);
    assert.equal(snapshot.b.value, 1);
  });
});

describe('台账完整性', () => {
  it('状态 JSON 可解析但台账尾丢失时，拒绝以有效前缀启动', async () => {
    const path = join(dir, 'short-ledger');
    const store = await createFileStore({ dir: path });
    await store.close();
    const state = createState();
    appendLedger(state, { at: '2026-10-29T02:00:00.000Z', kind: 'dataset_update' });
    appendLedger(state, { at: '2026-10-29T02:01:00.000Z', kind: 'dataset_delete' });
    state.ledger.pop();
    await writeFile(join(path, 'db.json'), JSON.stringify(state));
    await assert.rejects(createFileStore({ dir: path }), IntegrityError);
  });

  it('不能把错误的状态容器、未知 schema 或缺失核心集合当作合法空库', async () => {
    const path = join(dir, 'shape');
    const store = await createFileStore({ dir: path });
    await store.close();
    const state = createState();
    for (const invalid of [
      null, [], {}, { ...state, schema: 2 }, { ...state, datasets: undefined },
      { ...state, accounts: [] }, { ...state, ledger: undefined }, { ...state, ledger: [null], seq: 1 },
    ]) {
      const raw = JSON.stringify(invalid);
      await writeFile(join(path, 'db.json'), raw);
      await assert.rejects(createFileStore({ dir: path }), IntegrityError);
      assert.equal(await readFile(join(path, 'db.json'), 'utf8'), raw);
    }
  });

  it('哈希链连续时校验通过', async () => {
    const store = createMemoryStore();
    await store.transaction(['k'], (state) => {
      appendLedger(state, { at: '2026-10-29T02:00:00.000Z', kind: 'dataset_delete', deletionId: 'del1' });
      appendLedger(state, { at: '2026-10-29T02:01:00.000Z', kind: 'account_delete', ref: 'job1' });
      return { result: null };
    });
    const result = await store.read((state) => verifyLedger(state));
    assert.equal(result.ok, true);
  });

  it('篡改任意一条台账后拒绝启动', async () => {
    const path = join(dir, 'tamper');
    const store = await createFileStore({ dir: path });
    await store.transaction(['k'], (state) => {
      appendLedger(state, { at: '2026-10-29T02:00:00.000Z', kind: 'dataset_delete', deletionId: 'del1' });
      return { result: null };
    });
    await store.close();

    const dbPath = join(path, 'db.json');
    const parsed = JSON.parse(await readFile(dbPath, 'utf8'));
    parsed.ledger[0].ref = 'forged';
    await writeFile(dbPath, JSON.stringify(parsed), 'utf8');

    await assert.rejects(createFileStore({ dir: path }), (error) => {
      assert.ok(error instanceof IntegrityError);
      assert.equal(error.code, 'LEDGER_UNVERIFIED');
      return true;
    });
  });

  it('状态文件损坏时拒绝启动，不静默当空库', async () => {
    const path = join(dir, 'corrupt');
    const store = await createFileStore({ dir: path });
    await store.close();
    await writeFile(join(path, 'db.json'), '{"accounts": {', 'utf8');

    await assert.rejects(createFileStore({ dir: path }), (error) => {
      assert.ok(error instanceof IntegrityError);
      return true;
    });
  });
});

it('内存存储：不同账号并发写不会互相覆盖，关闭等待在途提交完成', async () => {
  const store = createMemoryStore();
  const updates = ['a', 'b', 'c'].map((id) =>
    store.transaction(['account:' + id], async (state) => {
      await Promise.resolve();
      state.accounts[id] = { accountId: id };
      appendLedger(state, { at: '2026-10-29T02:00:00.000Z', kind: 'dataset_update', ref: id });
      return { result: id };
    }),
  );
  await store.close();
  assert.deepEqual(Object.keys(store.debugState().accounts).sort(), ['a', 'b', 'c']);
  assert.equal(store.debugState().seq, 3);
  assert.equal(verifyLedger(store.debugState()).ok, true);
  assert.deepEqual(await Promise.all(updates), ['a', 'b', 'c']);
  await assert.rejects(store.transaction([], () => ({ result: null })), /关闭/);
});

it('文件存储：不共享 key 的并发写事务不发生跨账号丢失更新', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'myfit-store-disjoint-'));
  try {
    const store = await createFileStore({ dir });
    await Promise.all([
      store.transaction(['account:a'], async (state) => {
        await new Promise((r) => setTimeout(r, 15));
        state.accounts['a'] = { accountId: 'a', status: 'active' };
        return { result: 'a' };
      }),
      store.transaction(['account:b'], async (state) => {
        await new Promise((r) => setTimeout(r, 5));
        state.accounts['b'] = { accountId: 'b', status: 'active' };
        return { result: 'b' };
      }),
    ]);
    await store.close();

    const reopened = await createFileStore({ dir });
    const ids = await reopened.read((state) => Object.keys(state.accounts).sort());
    assert.deepEqual(ids, ['a', 'b']);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
