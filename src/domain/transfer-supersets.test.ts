import { describe, expect, it } from 'vitest';
import { applyImport, buildExport, previewImport } from './transfer';
import { buildSnapshot, snapshotCanonical, snapshotHash } from './snapshot';
import type { AppState, Session } from './types';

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

function session(withGroup: boolean): Session {
  return {
    id: 's1',
    templateId: null,
    dayId: null,
    title: '推',
    status: 'completed',
    startedAt: '2026-11-27T10:00:00.000Z',
    endedAt: '2026-11-27T11:00:00.000Z',
    businessDate: '2026-11-27',
    restEndsAt: null,
    note: '',
    exercises: [
      {
        id: 'se_a',
        exerciseId: 'bb-bench',
        order: 0,
        targetSets: 3,
        repMin: 8,
        repMax: 12,
        restSeconds: 90,
        incrementGrams: 2500,
        sets: [],
        ...(withGroup ? { supersetId: 'ss-ab' } : {}),
      },
      {
        id: 'se_b',
        exerciseId: 'db-bench',
        order: 1,
        targetSets: 3,
        repMin: 10,
        repMax: 12,
        restSeconds: 90,
        incrementGrams: 2500,
        sets: [],
        ...(withGroup ? { supersetId: 'ss-ab' } : {}),
      },
    ],
  };
}

describe('超级组进出备份与快照', () => {
  it('没有超级组字段的旧会话不改变快照哈希', async () => {
    const snap = buildSnapshot(baseState({ sessions: [session(false)] }), SNAPSHOT_OPTS);
    expect(snap.records.sessions[0]!.exercises.every((ex) => ex.supersetId === undefined)).toBe(true);
    const again = buildSnapshot(baseState({ sessions: [session(false)] }), SNAPSHOT_OPTS);
    expect(snapshotCanonical(again)).toBe(snapshotCanonical(snap));
    expect(await snapshotHash(again)).toBe(await snapshotHash(snap));
  });

  it('超级组标记随快照与导出往返', () => {
    const source = baseState({ sessions: [session(true)] });
    const snap = buildSnapshot(source, SNAPSHOT_OPTS);
    expect(snap.records.sessions[0]!.exercises.map((ex) => ex.supersetId)).toEqual(['ss-ab', 'ss-ab']);

    const env = buildExport(source, source.datasetId);
    const current = baseState({ datasetId: 'ds_local' });
    const preview = previewImport(JSON.stringify(env), {
      currentDatasetId: current.datasetId,
      currentState: current,
    });
    expect(preview.ok).toBe(true);
    const merged = applyImport(preview, current, 'replace');
    expect(merged.state.sessions[0]!.exercises.map((ex) => ex.supersetId)).toEqual(['ss-ab', 'ss-ab']);
  });
});
