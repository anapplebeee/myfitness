import { describe, expect, it } from 'vitest';
import { applyImport, buildExport, previewImport } from './transfer';
import { buildSnapshot, snapshotCanonical, snapshotHash } from './snapshot';
import type { AppState } from './types';
import type { Exercise } from '../content/types';

const homemade: Exercise = {
  id: 'custom-ex-landmine',
  name: '地雷杆深蹲',
  group: 'legs',
  equipment: '杠铃',
  mode: 'load_reps',
  load: 'totalExternal',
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

describe('自定义动作进出备份与快照', () => {
  it('缺省和空 customExercises 都明确编码为 []，快照哈希一致', async () => {
    const withoutField = buildSnapshot(baseState(), SNAPSHOT_OPTS);
    const withEmpty = buildSnapshot(baseState({ customExercises: [] }), SNAPSHOT_OPTS);
    expect(snapshotCanonical(withEmpty)).toBe(snapshotCanonical(withoutField));
    expect(await snapshotHash(withEmpty)).toBe(await snapshotHash(withoutField));
    expect(withoutField.records.customExercises).toEqual([]);
  });

  it('有自定义动作时随快照与导出往返', () => {
    const source = baseState({ customExercises: [homemade] });
    const snap = buildSnapshot(source, SNAPSHOT_OPTS);
    expect(snap.records.customExercises).toEqual([homemade]);

    const env = buildExport(source, source.datasetId);
    expect(env.records.customExercises).toEqual([homemade]);

    const current = baseState({ datasetId: 'ds_local', customExercises: [] });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.ok).toBe(true);
    const merged = applyImport(preview, current, 'merge');
    expect(merged.state.customExercises).toEqual([homemade]);

    const replaced = applyImport(preview, current, 'replace');
    expect(replaced.state.customExercises).toEqual([homemade]);
  });

  it('引用自定义动作的会话不会被当成坏引用', () => {
    const session = {
      id: 's1',
      templateId: null,
      dayId: null,
      title: '空白训练',
      status: 'completed' as const,
      startedAt: '2026-11-27T10:00:00.000Z',
      endedAt: '2026-11-27T10:40:00.000Z',
      businessDate: '2026-11-27',
      restEndsAt: null,
      note: '',
      exercises: [
        {
          id: 'se1',
          exerciseId: homemade.id,
          order: 0,
          targetSets: 3,
          repMin: 8,
          repMax: 12,
          restSeconds: 90,
          incrementGrams: 2500,
          sets: [],
        },
      ],
    };
    const source = baseState({ customExercises: [homemade], sessions: [session] });
    const env = buildExport(source, source.datasetId);
    const current = baseState({ datasetId: 'ds_local' });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.issues.filter((i) => i.code === 'bad_reference')).toEqual([]);
    expect(preview.ok).toBe(true);
  });

  it('旧导出缺少 customExercises 时 replace 保留本地库', () => {
    const source = baseState();
    const env = buildExport(source, source.datasetId);
    delete env.records.customExercises;
    const current = baseState({ datasetId: 'ds_local', customExercises: [homemade] });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.ok).toBe(true);
    const replaced = applyImport(preview, current, 'replace');
    expect(replaced.state.customExercises).toEqual([homemade]);
  });
});
