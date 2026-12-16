import { describe, expect, it } from 'vitest';
import { applyImport, buildExport, previewImport } from './transfer';
import { buildSnapshot, snapshotCanonical, snapshotHash } from './snapshot';
import type { AppState } from './types';

function baseState(overrides: Partial<AppState> = {}): AppState {
  return {
    version: 2,
    createdAt: '2026-11-27T00:00:00.000Z',
    profile: { name: '', sex: 'male', heightCm: 175 } as AppState['profile'],
    activeTemplateId: null,
    sessions: [],
    weights: [],
    foods: [],
    bodyGoalGrams: null,
    goals: [],
    targetKcal: null,
    targetProtein: null,
    weeklyGoal: 3,
    onboarded: true,
    occurrences: [],
    weekGoals: [],
    activeTemplateSince: null,
    customTemplates: [],
    datasetId: 'ds_test',
    lastBackupKey: null,
    ...overrides,
  };
}

const SNAPSHOT_OPTS = { ruleVersion: 1, accountingTimezone: 'Asia/Shanghai' };

const adoption = {
  kcal: 2550,
  previousKcal: 2300,
  adoptedAt: '2026-10-28T12:00:00.000Z',
  spanDays: 27,
  weeklyChangeKg: -0.5,
};

describe('TDEE 采纳记录进出备份与快照', () => {
  it('未采纳时明确编码为 null，缺省与 undefined 的快照哈希一致', async () => {
    const without = buildSnapshot(baseState(), SNAPSHOT_OPTS);
    const withUndefined = buildSnapshot(baseState({ tdeeAdoption: undefined }), SNAPSHOT_OPTS);
    expect(without.records.tdeeAdoption).toBeNull();
    expect(snapshotCanonical(withUndefined)).toBe(snapshotCanonical(without));
    expect(await snapshotHash(withUndefined)).toBe(await snapshotHash(without));
  });

  it('采纳记录随快照与导出往返；旧文件缺字段时保留本地', () => {
    const source = baseState({ targetKcal: 2550, tdeeAdoption: adoption });
    const snap = buildSnapshot(source, SNAPSHOT_OPTS);
    expect(snap.records.tdeeAdoption).toEqual(adoption);

    const env = buildExport(source, source.datasetId);
    expect(env.records.tdeeAdoption).toEqual(adoption);

    const current = baseState({ datasetId: 'ds_local' });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.ok).toBe(true);
    const replaced = applyImport(preview, current, 'replace');
    expect(replaced.state.tdeeAdoption).toEqual(adoption);
    expect(replaced.state.targetKcal).toBe(2550);

    const old = buildExport(baseState({ targetKcal: 2000 }), 'ds_test');
    delete old.records.tdeeAdoption;
    const local = baseState({ datasetId: 'ds_local', tdeeAdoption: adoption, targetKcal: 2550 });
    const oldPreview = previewImport(JSON.stringify(old), {
      currentDatasetId: local.datasetId,
      currentState: local,
    });
    expect(oldPreview.ok).toBe(true);
    const merged = applyImport(oldPreview, local, 'replace');
    expect(merged.state.tdeeAdoption).toEqual(adoption);
  });
});
