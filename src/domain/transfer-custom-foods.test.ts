import { describe, expect, it } from 'vitest';
import { applyImport, buildExport, previewImport } from './transfer';
import { buildSnapshot, snapshotCanonical, snapshotHash } from './snapshot';
import type { AppState } from './types';
import type { Food } from '../content/types';

const homemade: Food = {
  id: 'custom-tomato-egg',
  name: '番茄炒蛋',
  group: 'carb',
  kcal: 110,
  protein: 6,
  carb: 8,
  fat: 6,
  portion: { label: '一盘', grams: 250 },
};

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

describe('自定义食物进出备份与快照', () => {
  it('缺省和空 customFoods 都明确编码为 []，快照哈希一致', async () => {
    const withoutField = buildSnapshot(baseState(), SNAPSHOT_OPTS);
    const withEmpty = buildSnapshot(baseState({ customFoods: [] }), SNAPSHOT_OPTS);
    expect(snapshotCanonical(withEmpty)).toBe(snapshotCanonical(withoutField));
    expect(await snapshotHash(withEmpty)).toBe(await snapshotHash(withoutField));
    expect(withoutField.records.customFoods).toEqual([]);
  });

  it('有自定义食物时随快照与导出往返', () => {
    const source = baseState({ customFoods: [homemade] });
    const snap = buildSnapshot(source, SNAPSHOT_OPTS);
    expect(snap.records.customFoods).toEqual([homemade]);

    const env = buildExport(source, source.datasetId);
    expect(env.records.customFoods).toEqual([homemade]);

    const current = baseState({ datasetId: 'ds_local', customFoods: [] });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.ok).toBe(true);
    const merged = applyImport(preview, current, 'merge');
    expect(merged.state.customFoods).toEqual([homemade]);

    const replaced = applyImport(preview, current, 'replace');
    expect(replaced.state.customFoods).toEqual([homemade]);
  });

  it('旧导出缺少 customFoods 时 replace 保留本地库', () => {
    const source = baseState();
    const env = buildExport(source, source.datasetId);
    delete env.records.customFoods;
    env.checksum = buildExport(source, source.datasetId).checksum;
    // 删字段后校验和必然对不上，但不阻断合并；这里直接改 preview 输入并允许非致命问题
    const raw = JSON.stringify({ ...env, checksum: env.checksum });
    const current = baseState({ datasetId: 'ds_local', customFoods: [homemade] });
    const preview = previewImport(raw, { currentDatasetId: current.datasetId, currentState: current });
    // checksum 可能告警，但不应该是致命错误
    expect(preview.ok).toBe(true);
    const replaced = applyImport(preview, current, 'replace');
    expect(replaced.state.customFoods).toEqual([homemade]);
  });
});
