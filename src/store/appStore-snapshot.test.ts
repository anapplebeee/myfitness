import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 远端快照应用的回归测试。
 *
 * 评审批次复现过：远端 900ml、本机 300ml，应用返回成功后仍是 300ml。
 * 原因是快照里有 water，applyExternalSnapshot 却漏了赋值。
 */

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage(),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout },
    configurable: true,
    writable: true,
  });
});

describe('applyExternalSnapshot', () => {
  it('远端快照里的饮水、饮水目标与提醒会写入本机', async () => {
    const { store } = await import('./appStore');
    const error = store.applyExternalSnapshot({
      schemaVersion: 1,
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_remote',
      createdAt: '2026-10-01T00:00:00.000Z',
      records: {
        water: [{ id: 'remote', date: '2026-10-27', ml: 900, createdAt: '2026-10-27T09:00:00.000Z' }],
        waterGoalMl: 2500,
        reminders: {
          workoutEnabled: false,
          workoutTime: '20:00',
          waterEnabled: true,
          waterIntervalMin: 60,
          waterStart: '08:00',
          waterEnd: '22:00',
        },
      },
    });
    expect(error).toBeNull();
    expect(store.state.water?.[0]?.ml).toBe(900);
    expect(store.state.waterGoalMl).toBe(2500);
    expect(store.state.reminders?.workoutTime).toBe('20:00');
  });

  it('版本较新或记录结构损坏的远端快照被拒绝且不改本机', async () => {
    const { store } = await import('./appStore');
    const before = {
      sessions: store.state.sessions,
      profile: store.state.profile,
      datasetId: store.state.datasetId,
    };
    const base = {
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_remote',
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    const cases: unknown[] = [
      { ...base, schemaVersion: 2, records: {} }, // 未来版本：需先升级应用
      { ...base, schemaVersion: 0, records: {} },
      { ...base, ruleVersion: 0, schemaVersion: 1, records: {} },
      { ...base, schemaVersion: 1, records: { water: {} } },
      { ...base, schemaVersion: 1, records: { profile: {} } },
      { ...base, schemaVersion: 1, records: { sessions: [null] } },
      { ...base, schemaVersion: 1, records: { sessions: [{ id: 7, exercises: [] }] } },
      { ...base, schemaVersion: 1, datasetId: '', records: {} },
      { schemaVersion: 1, ruleVersion: 1, datasetId: 'ds_r', records: {} }, // 缺 createdAt
      null,
      'not-a-snapshot',
      [],
    ];
    for (const snapshot of cases) {
      const error = store.applyExternalSnapshot(snapshot);
      expect(typeof error).toBe('string');
      expect(error).not.toHaveLength(0);
    }
    expect(store.state.sessions).toBe(before.sessions);
    expect(store.state.profile).toBe(before.profile);
    expect(store.state.datasetId).toBe(before.datasetId);
  });

  it('远端快照的记录 weeklyGoal 与档案 weeklyTarget 不一致时，以 weeklyGoal 为准对齐', async () => {
    const { store } = await import('./appStore');
    const epoch = store.dataEpoch.value;
    const error = store.applyExternalSnapshot({
      schemaVersion: 1,
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_remote',
      createdAt: '2026-10-01T00:00:00.000Z',
      records: {
        profile: { name: '远端档案', weeklyTarget: 2 },
        weeklyGoal: 5,
      },
    });
    expect(error).toBeNull();
    expect(store.state.weeklyGoal).toBe(5);
    expect(store.state.profile.weeklyTarget).toBe(5);
    expect(store.dataEpoch.value).toBe(epoch + 1);
  });

  it('未来版本给出升级提示', async () => {
    const { snapshotShapeIssue } = await import('../domain/snapshot');
    expect(snapshotShapeIssue({ schemaVersion: 2 })).toMatch(/升级应用/);
  });

  it('远端快照的每周目标越界或嵌套结构损坏时拒绝应用且不改本机', async () => {
    const { store } = await import('./appStore');
    const before = {
      sessions: store.state.sessions,
      customTemplates: store.state.customTemplates,
      weeklyGoal: store.state.weeklyGoal,
      datasetId: store.state.datasetId,
    };
    const base = {
      schemaVersion: 1,
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_remote',
      createdAt: '2026-10-01T00:00:00.000Z',
    };
    const badRecords: Record<string, unknown>[] = [
      { weeklyGoal: 8 },
      { weeklyGoal: 2.5 },
      { customTemplates: [{ id: 'bad', title: '坏模板', version: 1, daysPerWeek: 1, days: null }] },
      { occurrences: [{ id: 'o1', planVersionId: 't@v1', weekStart: '2026-12-14', originalDate: '2026-12-14', scheduledDate: '2026-12-14', slotId: 't-d0', title: 'x', exerciseIds: [], disposition: 'postponed' }] },
      { weekGoals: [{ id: 'g1', weekStart: '2026-12-14', originalPlannedCount: 1, minimumTarget: 1, adjustments: 'oops' }] },
      { goals: [{ kind: 'strength', exerciseId: '', targetGrams: 100000, targetDate: null, createdAt: 'x' }] },
      { sessions: [{ id: 's1', title: 'x', status: 'completed', businessDate: '2026-12-14', startedAt: '2026-12-14T10:00:00Z', exercises: [{ exerciseId: 'bb-squat', sets: [{ id: 'x1', kind: 'cardio' }] }] }] },
    ];
    for (const records of badRecords) {
      const error = store.applyExternalSnapshot({ ...base, records });
      expect(typeof error).toBe('string');
      expect(error).not.toHaveLength(0);
    }
    expect(store.state.sessions).toBe(before.sessions);
    expect(store.state.customTemplates).toBe(before.customTemplates);
    expect(store.state.weeklyGoal).toBe(before.weeklyGoal);
    expect(store.state.datasetId).toBe(before.datasetId);
  });
});

describe('恢复与导入后的当前排期推进', () => {
  async function recoverySetup() {
    const { addDays, businessDate } = await import('../domain/units');
    const { mondayOf, PREDEFINED_WEEKS } = await import('../domain/plan');
    const { weekdaySlotOf } = await import('../domain/template');
    const { emptyState } = await import('./seed');
    const today = businessDate();
    const template = {
      id: 'recover-tpl',
      title: '恢复模板',
      subtitle: '',
      version: 1,
      level: 'beginner' as const,
      equipment: 'gym' as const,
      progression: '',
      daysPerWeek: 1,
      days: [{
        id: 'd0',
        title: '恢复日',
        slot: weekdaySlotOf(today),
        exercises: [{ exerciseId: 'bb-squat', sets: 3, repMin: 5, repMax: 8, restSeconds: 120, incrementGrams: 2500 }],
      }],
    };
    const backup = {
      ...emptyState(),
      datasetId: 'ds_backup',
      activeTemplateId: 'recover-tpl',
      activeTemplateSince: addDays(today, -30),
      customTemplates: [template],
    };
    return { today, template, backup, week: mondayOf(today), PREDEFINED_WEEKS };
  }

  function expectRecoveredPlan(
    store: { state: { occurrences: Array<{ weekStart: string; disposition: string }>; weekGoals: Array<{ weekStart: string }> } },
    week: string,
    weeks: number,
  ) {
    expect(store.state.occurrences.filter((o) => o.weekStart === week && o.disposition === 'scheduled')).toHaveLength(1);
    expect(store.state.occurrences.filter((o) => o.disposition === 'scheduled')).toHaveLength(weeks);
    expect(store.state.weekGoals.map((g) => g.weekStart)).toContain(week);
  }

  it('应用旧远端快照后立即补齐当前周及未来排期', async () => {
    const { store } = await import('./appStore');
    const { template, backup, week, PREDEFINED_WEEKS } = await recoverySetup();
    const error = store.applyExternalSnapshot({
      schemaVersion: 1,
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_recover',
      createdAt: '2026-10-01T00:00:00.000Z',
      records: {
        customTemplates: [template],
        activeTemplateId: backup.activeTemplateId,
        activeTemplateSince: backup.activeTemplateSince,
        occurrences: [],
        weekGoals: [],
      },
    });
    expect(error).toBeNull();
    expectRecoveredPlan(store, week, PREDEFINED_WEEKS);
  });

  it('恢复旧自动备份后立即补齐当前周及未来排期', async () => {
    const { store } = await import('./appStore');
    const { state } = await import('./runtime');
    const { backup, week, PREDEFINED_WEEKS } = await recoverySetup();
    localStorage.setItem('backup_recover', JSON.stringify({ ...backup, lastBackupKey: 'backup_recover' }));
    state.lastBackupKey = 'backup_recover';
    expect(store.restoreBackup()).toBeNull();
    expectRecoveredPlan(store, week, PREDEFINED_WEEKS);
  });

  it('替换导入旧备份后立即补齐当前周及未来排期', async () => {
    const { store } = await import('./appStore');
    const { buildExport } = await import('../domain/transfer');
    const { backup, week, PREDEFINED_WEEKS } = await recoverySetup();
    const raw = JSON.stringify(buildExport(backup, 'ds_backup'));
    const preview = store.previewImportJson(raw);
    expect(preview.ok).toBe(true);
    expect(store.applyImportPreview(preview, 'replace')).toBeNull();
    expectRecoveredPlan(store, week, PREDEFINED_WEEKS);
  });
});

describe('周目标修复', () => {
  const occurrence = {
    id: 'remote-occ', planVersionId: 't@v1', weekStart: '2026-12-14',
    originalDate: '2026-12-14', scheduledDate: '2026-12-14', slotId: 't-d0',
    title: '第 1 天', exerciseIds: [], disposition: 'scheduled',
  };

  it('远端快照有排课但缺 weekGoals 时自动补齐周目标', async () => {
    const { store } = await import('./appStore');
    const error = store.applyExternalSnapshot({
      schemaVersion: 1,
      ruleVersion: 1,
      accountingTimezone: 'Asia/Shanghai',
      datasetId: 'ds_remote',
      createdAt: '2026-10-01T00:00:00.000Z',
      records: { occurrences: [occurrence] },
    });
    expect(error).toBeNull();
    expect(store.state.weekGoals).toHaveLength(1);
    expect(store.state.weekGoals[0]).toMatchObject({
      weekStart: '2026-12-14', originalPlannedCount: 1, minimumTarget: 1,
    });
  });

  it('没有活动模板但已有排课时，ensurePlanAheadImpl 也会补建周目标', async () => {
    const { state } = await import('./runtime');
    const { ensurePlanAheadImpl } = await import('./runtime');
    state.activeTemplateId = null;
    state.occurrences = [occurrence] as typeof state.occurrences;
    state.weekGoals = [];
    ensurePlanAheadImpl(state);
    expect(state.weekGoals).toHaveLength(1);
    expect(state.weekGoals[0]!.weekStart).toBe('2026-12-14');
  });
});
