import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState } from './seed';
import { buildExport, canonicalJson, stableHash } from '../domain/transfer';
import { snapshotHash } from '../domain/snapshot';
import { detectSnapshotConflict, snapshotFor } from '../domain/sync';
import type { AppState } from '../domain/types';

function fixture(populated: boolean): AppState {
  const state = emptyState();
  state.datasetId = 'ds_transfer_test';
  state.createdAt = '2026-10-01T00:00:00.000Z';
  state.onboarded = true;
  state.targetKcal = 2550; // 数值相同不代表来源相同
  if (populated) {
    state.tdeeAdoption = { kcal: 2550, previousKcal: 2300, adoptedAt: state.createdAt, spanDays: 27, weeklyChangeKg: 0 };
    state.water = [{ id: 'w1', date: '2026-10-01', ml: 250, createdAt: state.createdAt }];
    state.customFoods = [{ id: 'custom-f', name: '测试食物', group: 'carb', kcal: 100, protein: 5, fat: 4, carb: 11, portion: { label: '份', grams: 100 } }];
    state.customExercises = [{ id: 'custom-ex-test', name: '测试动作', group: 'legs', equipment: '杠铃', mode: 'load_reps', load: 'totalExternal' }];
  }
  return state;
}

function oldRecords(records: { water?: unknown; customFoods?: unknown; customExercises?: unknown; tdeeAdoption?: unknown }) {
  delete records.water;
  delete records.customFoods;
  delete records.customExercises;
  delete records.tdeeAdoption;
}

beforeEach(() => {
  vi.resetModules();
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  });
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('window', { setTimeout, clearTimeout });
});
afterEach(() => vi.unstubAllGlobals());

async function open(initial: AppState) {
  const { saveState, loadState } = await import('./repository');
  await saveState(initial);
  const { store } = await import('./appStore');
  await store.init();
  expect(store.ready.value).toBe(true);
  return { store, loadState };
}

describe.each(['file', 'snapshot'] as const)('%s · 完整替换', (route) => {
  it.each([false, true])('按来源覆盖并能恢复替换前备份（来源有数据=%s）', async (populated) => {
    const local = fixture(!populated), source = fixture(populated);
    const { store, loadState } = await open(local);
    const incoming = snapshotFor(source);
    const preview = store.previewImportJson(JSON.stringify(buildExport(source, source.datasetId)));
    expect(preview.issues).toEqual([]);
    const result = await store.commitTransfer(() => route === 'file'
      ? store.applyImportPreview(preview, 'replace') : store.applyExternalSnapshot(incoming));
    expect(result.ok).toBe(true);
    expect(await snapshotHash(snapshotFor((await loadState())!))).toBe(await snapshotHash(incoming));
    if (!populated) {
      expect(store.state.tdeeAdoption).toBeUndefined();
      expect(store.undoAdoptedAdaptiveTdee().ok).toBe(false);
      expect(store.state.targetKcal).toBe(2550);
    }
    expect((await store.commitTransfer(() => store.restoreBackup())).ok).toBe(true);
    expect(snapshotFor((await loadState())!)).toEqual(snapshotFor(local));
  });

  it('旧版本缺字段不等于明确清除', async () => {
    const local = fixture(true), source = fixture(false);
    const { store, loadState } = await open(local);
    const incoming = snapshotFor(source);
    oldRecords(incoming.records);
    const { checksum: _old, ...envelope } = buildExport(source, source.datasetId);
    oldRecords(envelope.records);
    const preview = store.previewImportJson(JSON.stringify({ ...envelope, checksum: stableHash(canonicalJson(envelope)) }));
    expect(preview.issues).toEqual([]);
    const result = await store.commitTransfer(() => route === 'file'
      ? store.applyImportPreview(preview, 'replace') : store.applyExternalSnapshot(incoming));
    expect(result.ok).toBe(true);
    expect(snapshotFor((await loadState())!)).toEqual(snapshotFor(local));
  });
});

it('合并不会把来源未采纳/空列表当作本机删除指令', async () => {
  const local = fixture(true), source = fixture(false);
  const { store, loadState } = await open(local);
  const preview = store.previewImportJson(JSON.stringify(buildExport(source, source.datasetId)));
  expect((await store.commitTransfer(() => store.applyImportPreview(preview, 'merge'))).ok).toBe(true);
  expect(snapshotFor((await loadState())!)).toEqual(snapshotFor(local));
});

it('兼容旧回执，不改变线上摘要，不将真实改动视作兼容差异', async () => {
  const local = snapshotFor(fixture(false)), old = snapshotFor(fixture(false));
  oldRecords(old.records);
  const localHash = await snapshotHash(local), baseHash = await snapshotHash(old);
  expect(localHash).not.toBe(baseHash);
  const compare = (remoteHash: string) => detectSnapshotConflict(local, { localHash, baseHash, remoteHash, localDirty: true });
  expect((await compare(baseHash)).kind).toBe('none');
  expect((await detectSnapshotConflict(local, { localHash, baseHash: null, remoteHash: baseHash, localDirty: true })).kind).toBe('none');
  const remoteHash = await snapshotHash(snapshotFor({ ...fixture(false), targetKcal: 2200 }));
  expect((await compare(remoteHash)).kind).toBe('fast_forward');
  expect(await snapshotHash(local)).toBe(localHash);
  // 即使三个字段是明确空值，剩余的一个非空字段也必须参加冲突检测。
  const changed = snapshotFor({ ...fixture(false), water: fixture(true).water });
  const args = { localHash: await snapshotHash(changed), baseHash, remoteHash, localDirty: true };
  expect((await detectSnapshotConflict(changed, args)).kind).toBe('diverged');
  expect((await detectSnapshotConflict(changed, { ...args, remoteHash: baseHash })).kind).toBe('local_ahead');
  const reordered = snapshotFor({ ...fixture(false), water: fixture(true).water });
  delete reordered.records.customFoods;
  delete reordered.records.customExercises;
  delete reordered.records.tdeeAdoption;
  expect((await detectSnapshotConflict(changed, { ...args, remoteHash: await snapshotHash(reordered) })).kind).toBe('none');
});
