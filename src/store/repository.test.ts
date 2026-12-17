import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { seedState } from './seed';
import { KEYS, LEGACY_DB_NAME } from './storageKeys';

const KEY = 'lianji.v2.state';
function storage() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null,
    setItem: vi.fn((k: string, v: string) => { map.set(k, v); }), removeItem: (k: string) => map.delete(k) };
}

/** 用structuredClone模拟浏览器IDB的克隆边界，不能让Vue代理悄悄通过。 */
function idb(initial: unknown = null) {
  let value = initial;
  const controls = { failWrites: false, captured: null as unknown };
  const db = {
    objectStoreNames: { contains: () => true }, close: vi.fn(),
    transaction: () => {
      const tx = {
        oncomplete: null as (() => void) | null, onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        objectStore: () => ({
          get: () => {
            const req = { result: value, onsuccess: null as (() => void) | null };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          put: (next: unknown) => {
            const clone: unknown = structuredClone(next);
            controls.captured = clone;
            queueMicrotask(() => {
              if (controls.failWrites) tx.onerror?.();
              else { value = clone; tx.oncomplete?.(); }
            });
          },
        }),
      };
      return tx;
    },
  };
  const factory = { open: () => {
    const req = { result: db, onsuccess: null as (() => void) | null };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  } };
  return { factory: factory as unknown as IDBFactory, controls, read: () => value };
}

let ls: ReturnType<typeof storage>;
beforeEach(() => { vi.resetModules(); ls = storage(); vi.stubGlobal('localStorage', ls); vi.stubGlobal('indexedDB', undefined); });
afterEach(() => vi.unstubAllGlobals());

describe('保存回归 · AC-D01/D02/D03', () => {
  it('Vue嵌套代理写入IDB前变为固定普通快照', async () => {
    const db = idb(); vi.stubGlobal('indexedDB', db.factory);
    const { saveState } = await import('./repository');
    const state = reactive(seedState()); state.profile.name = '提交时的名字';
    const saved = saveState(state); state.profile.name = '之后修改';
    await saved;
    expect((db.read() as ReturnType<typeof seedState>).profile.name).toBe('提交时的名字');
  });
  it('只有IDB可写仍保存成功', async () => {
    const db = idb(); vi.stubGlobal('indexedDB', db.factory);
    ls.setItem.mockImplementation(() => { throw new Error('quota'); });
    const { saveState } = await import('./repository');
    await expect(saveState(seedState())).resolves.toBeUndefined();
    expect(db.read()).not.toBeNull();
  });
  it('只有localStorage可写可回退，两个均失败必须拒绝', async () => {
    const { saveState } = await import('./repository');
    await expect(saveState(seedState())).resolves.toBeUndefined();
    ls.setItem.mockImplementation(() => { throw new Error('quota'); });
    await expect(saveState(seedState())).rejects.toThrow('保存失败');
  });
  it('IDB旧、回退副本新时读取新副本', async () => {
    const old = seedState(); old.profile.name = '旧IDB';
    const db = idb(old); db.controls.failWrites = true; vi.stubGlobal('indexedDB', db.factory);
    const { saveState, loadState } = await import('./repository');
    const next = seedState(); next.profile.name = '新回退数据'; await saveState(next);
    expect((await loadState())?.profile.name).toBe('新回退数据');
  });
  it('LS旧、IDB新时读取IDB，设备元数据不进入业务状态', async () => {
    const old = seedState(); old.profile.name = '旧LS'; ls.map.set(KEY, JSON.stringify(old));
    const db = idb(); vi.stubGlobal('indexedDB', db.factory);
    ls.setItem.mockImplementation(() => { throw new Error('quota'); });
    const { saveState, loadState } = await import('./repository');
    const next = seedState(); next.profile.name = '新IDB'; await saveState(next);
    const loaded = await loadState();
    expect(loaded?.profile.name).toBe('新IDB'); expect(loaded).not.toHaveProperty('__persistedAt');
  });
  it('损坏文件和读取失败不是空数据集', async () => {
    ls.map.set(KEY, '{broken');
    const { loadState } = await import('./repository');
    await expect(loadState()).rejects.toThrow('无法读取');
  });
  it('失败后队列可继续，连续提交最终保留后一版', async () => {
    const { saveState, loadState } = await import('./repository');
    ls.setItem.mockImplementationOnce(() => { throw new Error('quota'); });
    await expect(saveState(seedState())).rejects.toThrow();
    const first = seedState(); first.profile.name = 'first';
    const last = seedState(); last.profile.name = 'last';
    await Promise.all([saveState(first), saveState(last)]);
    expect((await loadState())?.profile.name).toBe('last');
  });
});


describe('主库单独写入后不能让过期镜像复活', () => {
  it.each(['limit', 'quota'])('镜像因 %s 未更新时，主库临时不可读或回退到更旧记录都应先提示重试', async kind => {
    const db = idb();
    vi.stubGlobal('indexedDB', db.factory);
    const { saveState } = await import('./repository');
    const state = seedState();
    state.profile.name = '旧镜像';
    await saveState(state);
    const before = db.read();
    const oldMirror = ls.map.get(KEY);
    state.profile.name = '新主库';
    if (kind === 'limit') {
      state.sessions[0]!.note = 'X'.repeat(2_500_000);
    } else {
      ls.setItem.mockImplementation((key, value) => {
        if (value.length > 100) throw new Error('quota');
        ls.map.set(key, value);
      });
    }
    await saveState(state);
    expect(ls.map.get(KEY)).toBe(oldMirror);
    expect(Number(ls.map.get(KEYS.stateIdbStamp))).toBeGreaterThan(Number(JSON.parse(oldMirror!).__persistedAt));
    const reload = async (nextDb: IDBFactory | undefined) => {
      vi.resetModules();
      vi.stubGlobal('indexedDB', nextDb);
      return (await import('./repository')).loadState();
    };
    await expect(reload(undefined)).rejects.toThrow('重试');
    await expect(reload(idb().factory)).rejects.toThrow('重试');
    await expect(reload(idb(before).factory)).rejects.toThrow('重试');
    expect((await reload(db.factory))?.profile.name).toBe('新主库');
    // 镜像可恢复后重回双写；仅 LS 可用时仍能读取。
    ls.setItem.mockImplementation((key, value) => { ls.map.set(key, value); });
    state.sessions[0]!.note = '';
    state.profile.name = '已恢复双写';
    await (await import('./repository')).saveState(state);
    expect((await reload(undefined))?.profile.name).toBe('已恢复双写');
  });

  it('双写都失败时保留上一份可读的镜像', async () => {
    const db = idb();
    vi.stubGlobal('indexedDB', db.factory);
    const { saveState } = await import('./repository');
    const state = seedState();
    await saveState(state);
    const mirror = ls.map.get(KEY);
    db.controls.failWrites = true;
    state.sessions[0]!.note = 'X'.repeat(2_500_000);
    await expect(saveState(state)).rejects.toThrow('保存失败');
    expect(ls.map.get(KEY)).toBe(mirror);
    expect(ls.map.has(KEYS.stateIdbStamp)).toBe(false);
  });
});

it('即使配额满到不能记录版本下界，主库读取异常时仍不得载入旧镜像', async () => {
  const db = idb();
  vi.stubGlobal('indexedDB', db.factory);
  const { saveState } = await import('./repository');
  const state = seedState();
  state.profile.name = '旧镜像';
  await saveState(state);
  const mirror = ls.map.get(KEY);
  ls.setItem.mockImplementation(() => { throw new Error('quota'); });
  state.profile.name = '新主库';
  await saveState(state);
  expect(ls.map.has(KEYS.stateIdbStamp)).toBe(false);
  const broken = { open: vi.fn(() => { throw new DOMException('temporarily unavailable', 'InvalidStateError'); }) };
  vi.stubGlobal('indexedDB', broken);
  vi.resetModules();
  const { loadState } = await import('./repository');
  await expect(loadState()).rejects.toThrow('重试');
  expect(ls.map.get(KEY)).toBe(mirror);
  expect(db.read()).toMatchObject({ profile: { name: '新主库' } });
  expect(broken.open.mock.calls).toEqual([[KEYS.db, 1]]);
});

function legacyDbPair(legacy: unknown, current = idb()) {
  const previous = idb(legacy);
  const factory = {
    databases: async () => [{ name: LEGACY_DB_NAME }, { name: KEYS.db }],
    open: vi.fn((name: string, version: number) => {
      const db = name === LEGACY_DB_NAME ? previous : current;
      return db.factory.open(name, version);
    }),
  };
  vi.stubGlobal('indexedDB', factory);
  return { factory, previous, current };
}

it('确认为空的新库会迁移旧品牌 IDB；随后新主库记录不会被旧库覆盖', async () => {
  const legacy = { ...seedState(), __persistedAt: 4000 };
  legacy.profile.name = '旧库';
  const { factory, previous, current } = legacyDbPair(legacy);
  const { loadState, saveState } = await import('./repository');
  expect((await loadState())?.profile.name).toBe('旧库');
  expect(current.read()).toEqual(legacy);
  await saveState({ ...legacy, profile: { ...legacy.profile, name: '新库' } });
  expect((await loadState())?.profile.name).toBe('新库');
  expect(previous.read()).toEqual(legacy);
  expect(factory.open.mock.calls).toEqual([[KEYS.db, 1], [LEGACY_DB_NAME, 1]]);
});

it('新库确认为空、旧品牌的 LS 镜像较旧时，保留更新的旧品牌 IDB', async () => {
  const mirror = { ...seedState(), __persistedAt: 1000 };
  const legacy = { ...mirror, profile: { ...mirror.profile, name: '更晚的旧库' }, __persistedAt: 2000 };
  legacyDbPair(legacy);
  ls.map.set(KEY, JSON.stringify(mirror));
  const { loadState } = await import('./repository');
  expect((await loadState())?.profile.name).toBe('更晚的旧库');
  expect(ls.map.get(KEY)).toBe(JSON.stringify(mirror));
});
