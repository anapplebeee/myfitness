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

it('恢复备份时把 profile.weeklyTarget 对齐备份的 weeklyGoal', async () => {
  const local = fixture(false), source = fixture(true);
  source.weeklyGoal = 5;
  source.profile.weeklyTarget = 5;
  const { store } = await open(local);
  const result = await store.commitTransfer(() => store.applyExternalSnapshot(snapshotFor(source)));
  expect(result.ok).toBe(true);
  const key = store.state.lastBackupKey!;
  expect(key).toBeTruthy();
  // 旧备份可能存着两个不一致的字段：恢复时以 weeklyGoal 为准归一化。
  const backup = JSON.parse(localStorage.getItem(key)!) as AppState;
  backup.weeklyGoal = 6;
  backup.profile.weeklyTarget = 1;
  localStorage.setItem(key, JSON.stringify(backup));
  expect((await store.commitTransfer(store.restoreBackup)).ok).toBe(true);
  expect(store.state.weeklyGoal).toBe(6);
  expect(store.state.profile.weeklyTarget).toBe(6);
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

describe.each(['file', 'snapshot'] as const)('%s · 示例与个人数据隔离', (route) => {
  it.each([true, false])('替换与恢复均保留来源标记，重启后不反转（来源示例=%s）', async (demoMode) => {
    const local = { ...fixture(false), demoMode: !demoMode };
    const source = { ...fixture(false), demoMode };
    const { store } = await open(local);
    const preview = store.previewImportJson(JSON.stringify(buildExport(source, source.datasetId)));
    const result = await store.commitTransfer(() => route === 'file'
      ? store.applyImportPreview(preview, 'replace')
      : store.applyExternalSnapshot(snapshotFor(source)));
    expect(result.ok).toBe(true);
    await store.init();
    expect(store.state.demoMode).toBe(demoMode);
    expect((await store.commitTransfer(store.restoreBackup)).ok).toBe(true);
    await store.init();
    expect(store.state.demoMode).toBe(!demoMode);
  });
});

it('示例和个人日记不允许交叉合并；旧文件没有标记时不切换本机模式', async () => {
  const local = fixture(false), source = { ...fixture(true), demoMode: true };
  const { store } = await open(local);
  const backup = buildExport(source, source.datasetId);
  const preview = store.previewImportJson(JSON.stringify(backup));
  expect(store.applyImportPreview(preview, 'merge')).toMatch(/示例/);
  expect(store.state.water).toEqual([]);
  const legacy = JSON.parse(JSON.stringify(backup)) as Record<string, unknown>;
  const legacyRecords = legacy.records as Record<string, unknown>;
  delete legacyRecords.demoMode;
  // 模拟旧版本导出的文件：内容变了，checksum 是旧文件内容对应的合法摘要。
  const { checksum: _legacyChecksum, ...legacyBody } = legacy;
  legacy.checksum = stableHash(canonicalJson(legacyBody));
  expect((await store.commitTransfer(() => store.applyImportPreview(
    store.previewImportJson(JSON.stringify(legacy)), 'replace',
  ))).ok).toBe(true);
  expect(store.state.demoMode).toBe(false);
});

it('合并体重目标后，教练、体重卡与目标面板使用同一个值；本机目标优先', async () => {
  const local = fixture(false), source = fixture(false);
  const { store, loadState } = await open(local);
  for (const targetGrams of [72000, 75000]) {
    source.bodyGoalGrams = targetGrams;
    source.goals = [{ kind: 'bodyweight', targetGrams, startGrams: 78000, targetDate: null, createdAt: source.createdAt }];
    const preview = store.previewImportJson(JSON.stringify(buildExport(source, source.datasetId)));
    expect((await store.commitTransfer(() => store.applyImportPreview(preview, 'merge'))).ok).toBe(true);
    expect(await loadState()).toMatchObject({ bodyGoalGrams: 72000, goals: [{ targetGrams: 72000 }] });
  }
});

it('兼容未携带模式的旧个人快照，不能把示例快照误判为个人数据', async () => {
  const local = snapshotFor(fixture(false));
  const old = snapshotFor(fixture(false));
  Reflect.deleteProperty(old.records, 'demoMode');
  const remoteHash = await snapshotHash(old);
  const compare = async (snap: typeof local) => detectSnapshotConflict(snap, {
    localHash: await snapshotHash(snap), baseHash: null, remoteHash, localDirty: true,
  });
  expect((await compare(local)).kind).toBe('none');
  expect((await compare(snapshotFor({ ...fixture(false), demoMode: true }))).kind).toBe('diverged');
  oldRecords(old.records);
  const oldestHash = await snapshotHash(old);
  expect((await detectSnapshotConflict(local, {
    localHash: await snapshotHash(local), baseHash: oldestHash, remoteHash: oldestHash, localDirty: true,
  })).kind).toBe('none');
});

describe('饮水目标的清除和旧档缺省不是同一件事', () => {
  it('手动清除后重启、导出和同步均明确为 null；合并不能恢复旧值', async () => {
    const local = { ...fixture(true), waterGoalMl: 2500 };
    const { store } = await open(local);
    store.setWaterGoal(null);
    expect(await store.flush()).toBe(true);
    await store.init();
    expect(store.state.waterGoalMl).toBeNull();
    expect(JSON.parse(store.buildExportJson()).records.waterGoalMl).toBeNull();
    expect(snapshotFor(store.state).records.waterGoalMl).toBeNull();
    const preview = store.previewImportJson(JSON.stringify(buildExport(local, local.datasetId)));
    expect((await store.commitTransfer(() => store.applyImportPreview(preview, 'merge'))).ok).toBe(true);
    expect(store.state.waterGoalMl).toBeNull();
  });

  it.each(['file', 'snapshot'] as const)('%s 完整替换区分明确清除和旧档省略，恢复可回到原值', async route => {
    const local = { ...fixture(false), waterGoalMl: 2600 };
    const { store, loadState } = await open(local);
    const source = fixture(false);
    const replace = async () => {
      const preview = store.previewImportJson(JSON.stringify(buildExport(source, source.datasetId)));
      const incoming = snapshotFor(source);
      expect(preview.issues).toEqual([]);
      expect((await store.commitTransfer(() => route === 'file'
        ? store.applyImportPreview(preview, 'replace') : store.applyExternalSnapshot(incoming))).ok).toBe(true);
    };
    delete source.waterGoalMl;
    await replace();
    expect((await loadState())?.waterGoalMl).toBe(2600);
    source.waterGoalMl = null;
    await replace();
    expect((await loadState())?.waterGoalMl).toBeNull();
    expect((await store.commitTransfer(() => store.restoreBackup())).ok).toBe(true);
    expect((await loadState())?.waterGoalMl).toBe(2600);
  });
});
