/**
 * 导入路径的数据安全测试。
 *
 * 覆盖三个 CRITICAL：
 * - C1  replace 模式自动备份指针被覆盖丢失（在 store 层验证）
 * - C2  merge（默认模式）不处理 goals，导入后目标静默消失
 * - C2b replace 导入旧版导出（无 goals 字段）会清空本地 goals
 * 以及 H1（merge 不去重文件内部重复项）。
 *
 * 注意：applyImport 要求 preview.ok。构造合法信封必须用 buildExport
 * 生成真实 checksum，否则会被 checksum_mismatch 拦下。
 */

import { describe, expect, it } from 'vitest';
import { applyImport, buildExport, previewImport } from './transfer';
import type { AppState, FoodEntry, Session, WeightEntry } from './types';
import type { Goal } from './goals';
import type { PlannedOccurrence, WeekGoal } from './week';

function state(overrides: Partial<AppState> = {}): AppState {
  return {
    version: 2, createdAt: '2026-01-01T00:00:00.000Z', onboarded: true, datasetId: 'ds_local',
    lastBackupKey: null,
    profile: {
      name: '', experience: 'beginner', equipment: 'gym', weeklyTarget: 3,
      heightCm: 175, sex: 'male', birthYear: 1995, activity: 1.4,
      restrictions: [], allergies: [], restrictionsConfirmed: false,
    },
    activeTemplateId: null, activeTemplateSince: null,
    sessions: [], weights: [], foods: [], bodyGoalGrams: null, goals: [],
    targetKcal: null, targetProtein: null, weeklyGoal: 3,
    occurrences: [], weekGoals: [], customTemplates: [],
    ...overrides,
  };
}

const strengthGoal: Goal = {
  kind: 'strength', exerciseId: 'bb-squat', targetGrams: 100000, targetDate: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

/** 用 buildExport 生成带合法 checksum 的信封。 */
function legalEnvelope(source: AppState, datasetId = 'ds_local'): string {
  return JSON.stringify(buildExport(source, datasetId));
}

/** 手工构造带合法 checksum 的信封（用于构造 buildExport 无法表达的形态）。 */
function legalEnvelopeRaw(records: Record<string, unknown>, datasetId = 'ds_local'): string {
  // 用同一份 records 生成探测状态，保证 checksum 与实际内容匹配
  const probe = state({ ...(records as Partial<AppState>) });
  const built = JSON.parse(JSON.stringify(buildExport(probe, datasetId))) as Record<string, unknown>;
  // 只替换 records 与 datasetId，其余信封字段沿用探测值，checksum 保持有效
  return JSON.stringify({
    ...built,
    datasetId,
    records,
  });
}

function previewOf(raw: string, current: AppState) {
  return previewImport(raw, { currentDatasetId: current.datasetId, currentState: current });
}

describe('CRITICAL · merge 模式必须保留 goals', () => {
  it('本地 goals 在 merge 后不丢失', () => {
    const current = state({ goals: [strengthGoal] });
    const raw = legalEnvelope(state());
    const r = applyImport(previewOf(raw, current), current, 'merge');
    expect(r.state.goals).toEqual([strengthGoal]);
  });

  it('文件带来的新 goals 应追加', () => {
    const current = state({ goals: [] });
    const raw = legalEnvelope(state({ goals: [strengthGoal] }));
    const r = applyImport(previewOf(raw, current), current, 'merge');
    expect(r.state.goals).toContainEqual(strengthGoal);
  });
});

describe('CRITICAL · replace 模式的 goals 处理', () => {
  const occurrence: PlannedOccurrence = {
    id: 'remote-occ', planVersionId: 't@v1', weekStart: '2026-12-14',
    originalDate: '2026-12-14', scheduledDate: '2026-12-14', slotId: 't-d0',
    title: '第 1 天', exerciseIds: [], disposition: 'scheduled',
  };

  it('有排课但 weekGoals 为空时，导入（replace 与 merge）自动补齐周目标', () => {
    const current = state();
    const raw = legalEnvelope(state({ occurrences: [occurrence], weekGoals: [] }));
    const preview = previewOf(raw, current);
    expect(preview.ok).toBe(true);
    for (const mode of ['replace', 'merge'] as const) {
      const r = applyImport(preview, current, mode);
      expect(r.state.weekGoals).toHaveLength(1);
      expect(r.state.weekGoals[0]).toMatchObject({
        weekStart: '2026-12-14', originalPlannedCount: 1, minimumTarget: 1,
      });
    }
  });

  it('文件带 goals 时应采用', () => {
    const current = state({ goals: [] });
    const raw = legalEnvelope(state({ goals: [strengthGoal] }));
    const r = applyImport(previewOf(raw, current), current, 'replace');
    expect(r.state.goals).toContainEqual(strengthGoal);
  });

  it('旧版导出无 goals 时不应清空本地 goals', () => {
    const current = state({ goals: [strengthGoal] });
    // 构造一个 records 里没有 goals 的信封
    const raw = legalEnvelopeRaw({
      sessions: [], weights: [], foods: [], occurrences: [], weekGoals: [], customTemplates: [],
    });
    const r = applyImport(previewOf(raw, current), current, 'replace');
    expect(r.state.goals).toEqual([strengthGoal]);
  });

  it('replace 必须返回 backup', () => {
    const current = state({ goals: [strengthGoal] });
    const raw = legalEnvelope(state());
    const r = applyImport(previewOf(raw, current), current, 'replace');
    expect(r.backup).not.toBeNull();
    expect(r.backup!.goals).toEqual([strengthGoal]);
  });

  it('replace 保留本机 datasetId / version / createdAt / onboarded', () => {
    const current = state({ datasetId: 'ds_local', version: 2, createdAt: '2026-01-01T00:00:00.000Z' });
    const raw = legalEnvelope(state({ datasetId: 'ds_other' }), 'ds_other');
    const r = applyImport(previewOf(raw, current), current, 'replace');
    expect(r.state.datasetId).toBe('ds_local');
    expect(r.state.version).toBe(2);
    expect(r.state.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(r.state.onboarded).toBe(true);
  });

  it('replace 忽略非正 weeklyGoal', () => {
    const current = state({ weeklyGoal: 3 });
    const raw = legalEnvelopeRaw({
      sessions: [], weights: [], foods: [], occurrences: [], weekGoals: [], customTemplates: [], weeklyGoal: 0,
    });
    const r = applyImport(previewOf(raw, current), current, 'replace');
    expect(r.state.weeklyGoal).toBe(3);
  });
});

describe('HIGH · merge 不去重文件内部重复项', () => {
  const w: WeightEntry = { id: 'w1', date: '2026-10-01', grams: 80000, note: '' };
  const s: Session = {
    id: 's1', templateId: null, dayId: null, title: 't', status: 'completed',
    startedAt: '2026-10-01T10:00:00.000Z', endedAt: '2026-10-01T11:00:00.000Z',
    businessDate: '2026-10-01', restEndsAt: null, note: '', exercises: [],
  };
  const f: FoodEntry = {
    id: 'f1', date: '2026-10-01', slot: 'lunch', label: '米饭',
    kcal: 300, protein: 8, createdAt: '2026-10-01T12:00:00.000Z',
  };
  const o: PlannedOccurrence = {
    id: 'o1', planVersionId: 'v1', weekStart: '2026-10-19', originalDate: '2026-10-19',
    scheduledDate: '2026-10-19', slotId: 'sl', title: 't', exerciseIds: [], disposition: 'scheduled',
  };
  const g: WeekGoal = { id: 'g1', weekStart: '2026-10-19', originalPlannedCount: 1, minimumTarget: 1, adjustments: [] };

  const cases: Array<[string, Record<string, unknown>, (r: ReturnType<typeof applyImport>) => number]> = [
    ['同日体重', { weights: [w, { ...w, id: 'w2' }] }, (r) => r.state.weights.filter((x) => x.date === '2026-10-01').length],
    ['同 id 会话', { sessions: [s, { ...s }] }, (r) => r.state.sessions.filter((x) => x.id === 's1').length],
    ['同 id 食物', { foods: [f, { ...f }] }, (r) => r.state.foods.filter((x) => x.id === 'f1').length],
    ['同 id 安排', { occurrences: [o, { ...o }] }, (r) => r.state.occurrences.filter((x) => x.id === 'o1').length],
    ['同周目标', { weekGoals: [g, { ...g }] }, (r) => r.state.weekGoals.filter((x) => x.weekStart === '2026-10-19').length],
  ];

  for (const [name, records, count] of cases) {
    it(`文件内重复的${name}不产生重复记录`, () => {
      const current = state();
      const raw = legalEnvelopeRaw({ sessions: [], weights: [], foods: [], occurrences: [], weekGoals: [], customTemplates: [], ...records });
      const r = applyImport(previewOf(raw, current), current, 'merge');
      expect(count(r)).toBe(1);
    });
  }
});

describe('MEDIUM · merge 其余实体类型', () => {
  it('occurrences / weekGoals 合并追加', () => {
    const current = state();
    const raw = legalEnvelopeRaw({
      sessions: [], weights: [], foods: [],
      occurrences: [{
        id: 'o1', planVersionId: 'v1', weekStart: '2026-10-19', originalDate: '2026-10-19',
        scheduledDate: '2026-10-19', slotId: 'sl', title: 't', exerciseIds: [], disposition: 'scheduled',
      }],
      weekGoals: [{ id: 'g1', weekStart: '2026-10-19', originalPlannedCount: 1, minimumTarget: 1, adjustments: [] }],
      customTemplates: [],
    });
    const r = applyImport(previewOf(raw, current), current, 'merge');
    expect(r.state.occurrences).toHaveLength(1);
    expect(r.state.weekGoals).toHaveLength(1);
  });
});

describe('MEDIUM · 信封形态与 schema 版本', () => {
  it('schemaVersion 0 被拒为 schema_unknown', () => {
    const current = state();
    const built = JSON.parse(legalEnvelope(current)) as Record<string, unknown>;
    const raw = JSON.stringify({ ...built, schemaVersion: 0 });
    const p = previewOf(raw, current);
    expect(p.ok).toBe(false);
    expect(p.issues.some((i) => i.code === 'schema_unknown')).toBe(true);
  });

  it('非对象 JSON 被拒', () => {
    const current = state();
    for (const raw of ['null', '[]', '42', '"str"']) {
      const p = previewOf(raw, current);
      expect(p.ok).toBe(false);
      expect(p.envelope).toBeNull();
    }
  });

  it('缺失 checksum 字段应报告 checksum_mismatch（非致命，不阻断）', () => {
    const current = state();
    const built = JSON.parse(legalEnvelope(current)) as Record<string, unknown>;
    delete built.checksum;
    const p = previewOf(JSON.stringify(built), current);
    // 设计口径：checksum 问题是提示而非阻断（transfer.ts:267-274 注释）
    expect(p.issues.some((i) => i.code === 'checksum_mismatch')).toBe(true);
    expect(p.issues.find((i) => i.code === 'checksum_mismatch')!.fatal).toBe(false);
  });

  it('被篡改的 records 应报告 checksum_mismatch', () => {
    const current = state();
    const built = JSON.parse(legalEnvelope(state({ weeklyGoal: 3 }))) as Record<string, unknown>;
    // 改内容但不改 checksum
    (built.records as Record<string, unknown>).weeklyGoal = 9;
    const p = previewOf(JSON.stringify(built), current);
    expect(p.issues.some((i) => i.code === 'checksum_mismatch')).toBe(true);
  });

  it('畸形 records（非数组）不抛错，返回 ok:false', () => {
    const current = state();
    for (const records of [{ sessions: {} }, { sessions: 5 }, { weights: {} }, { foods: null }, { occurrences: 'x' }, { weekGoals: {} }, { customTemplates: 7 }]) {
      const raw = JSON.stringify({
        format: 'tieguan.export', schemaVersion: 1, exportedAt: '2026-10-01T00:00:00.000Z',
        datasetId: 'ds_local',
        dataset: { createdAt: '2026-01-01T00:00:00.000Z', appStateVersion: 2, accountingTimezone: 'Asia/Shanghai' },
        records, contentRefs: {}, checksum: '',
      });
      let p;
      expect(() => { p = previewOf(raw, current); }).not.toThrow();
      expect(p!.ok).toBe(false);
    }
  });
});

describe('备份与本机偏好边界', () => {
  it('自定不排课和显式空目标往返，不继承旧设备目标', () => {
    const current = state({ bodyGoalGrams: 68000, targetKcal: 2400, targetProtein: 90 });
    const source = state({ profile: { ...current.profile, weeklyTarget: 0 }, weeklyGoal: 0 });
    const preview = previewOf(legalEnvelope(source), current);
    expect(preview.ok).toBe(true);
    expect(applyImport(preview, current, 'replace').state).toMatchObject({
      weeklyGoal: 0, activeTemplateId: null, bodyGoalGrams: null, targetKcal: null, targetProtein: null,
    });
  });

  it('合并饮水记录不替用户开启提醒；明确选择替换才采用备份的偏好', () => {
    const reminders = {
      workoutEnabled: false, workoutTime: '06:00', waterEnabled: false,
      waterIntervalMin: 60, waterStart: '09:00', waterEnd: '18:00',
    };
    const current = state({ waterGoalMl: 1500, reminders });
    const source = state({
      waterGoalMl: 2400, reminders: { ...reminders, workoutEnabled: true },
      water: [{ id: 'drink', date: '2026-12-16', ml: 200, createdAt: '2026-12-16T02:00:00Z' }],
    });
    const preview = previewOf(legalEnvelope(source), current);
    expect(applyImport(preview, current, 'merge').state).toMatchObject({
      waterGoalMl: 1500, reminders, water: source.water,
    });
    expect(applyImport(preview, current, 'replace').state).toMatchObject({
      waterGoalMl: 2400, reminders: source.reminders, water: source.water,
    });
  });

  it('饮水、组次和缺损记录进入可恢复的校验提示而非抛错', () => {
    for (const records of [{ water: {} }, { goals: [null] }, { sessions: [null] },
      { sessions: [{ exercises: [{}] }] }, { sessions: [{ exercises: [{ sets: [null] }] }] }]) {
      const raw = JSON.stringify({ format: 'myfit-export', schemaVersion: 1, records });
      expect(previewOf(raw, state())).toMatchObject({ ok: false, envelope: null });
    }
  });

  it('按 UTF-8 字节而非字符数判断中文备份是否达到上限', () => {
    expect(previewOf('饭'.repeat(6_000_000), state()).issues[0]?.code).toBe('too_large');
  });
});

describe('HIGH · 档案与记录结构校验（防止损坏备份让应用白屏）', () => {
  it('records.profile 缺字段/类型错误被拦为 not_envelope', () => {
    const current = state();
    const badProfiles: unknown[] = [
      {},
      { ...current.profile, name: 42 },
      { ...current.profile, experience: 'pro' },
      { ...current.profile, equipment: 'none' },
      { ...current.profile, weeklyTarget: 99 },
      { ...current.profile, weeklyTarget: 2.5 },
      { ...current.profile, heightCm: '175' },
      { ...current.profile, sex: 'x' },
      { ...current.profile, birthYear: 1800 },
      { ...current.profile, activity: 0 },
      { ...current.profile, restrictions: 'none' },
      { ...current.profile, allergies: [1] },
      { ...current.profile, restrictionsConfirmed: 'yes' },
      null,
    ];
    for (const profile of badProfiles) {
      const raw = legalEnvelopeRaw({ ...state(), profile });
      const p = previewOf(raw, current);
      expect(p.ok).toBe(false);
      expect(p.envelope).toBeNull();
      expect(p.issues[0]?.code).toBe('not_envelope');
      expect(p.issues[0]?.message).toMatch(/档案/);
    }
  });

  it('合法档案（含旧版缺省字段）仍可导入', () => {
    const current = state();
    const raw = legalEnvelope(state({ profile: { ...current.profile, name: '张三' } }));
    const p = previewOf(raw, current);
    expect(p.ok).toBe(true);
    expect(applyImport(p, current, 'replace').state.profile.name).toBe('张三');
  });

  it('早期部分档案只填了姓名等字段时仍可导入，并补齐缺省值', () => {
    const current = state();
    const partial = { name: '旧档案', sex: 'male', heightCm: 175 };
    const p = previewOf(legalEnvelopeRaw({ ...state(), profile: partial }), current);
    expect(p.ok).toBe(true);
    const applied = applyImport(p, current, 'replace').state.profile;
    // 旧档案没写 weeklyTarget 时，用 records.weeklyGoal（state() 默认 3）对齐，两个模块不读两个答案。
    expect(applied).toMatchObject({
      name: '旧档案', sex: 'male', heightCm: 175,
      experience: 'beginner', equipment: 'gym', weeklyTarget: current.weeklyGoal,
      restrictions: [], allergies: [], restrictionsConfirmed: false,
    });
  });

  it('replace 后 profile.weeklyTarget 对齐 records.weeklyGoal，不保留文件里的旧镜像', () => {
    const current = state({ weeklyGoal: 3 });
    const source = state({ profile: { ...state().profile, weeklyTarget: 2 }, weeklyGoal: 5 });
    const r = applyImport(previewOf(legalEnvelope(source), current), current, 'replace');
    expect(r.state.weeklyGoal).toBe(5);
    expect(r.state.profile.weeklyTarget).toBe(5);
  });

  it('训练记录缺编号、exercises/sets 结构损坏被拒', () => {
    const current = state();
    for (const sessions of [
      [{ id: 7, exercises: [] }],
      [{ id: 's1', exercises: {} }],
      [{ id: 's1', exercises: [{ sets: [{}, null] }] }],
    ]) {
      const raw = legalEnvelopeRaw({ ...state(), sessions });
      const p = previewOf(raw, current);
      expect(p.ok).toBe(false);
      expect(p.issues[0]?.code).toBe('not_envelope');
      expect(p.issues[0]?.message).toMatch(/训练记录/);
    }
  });

  it('畸形标量字段被拒而不是写入后崩溃', () => {
    const current = state();
    for (const patch of [
      { targetKcal: '2000' },
      { bodyGoalGrams: -1 },
      { waterGoalMl: -5 },
      { waterGoalMl: '4000' },
      { weeklyGoal: -3 },
      { activeTemplateId: 5 },
      { reminders: 'every-day' },
      { tdeeAdoption: { kcal: 'many' } },
    ]) {
      const raw = legalEnvelopeRaw({ ...state(), ...patch });
      const p = previewOf(raw, current);
      expect(p.ok).toBe(false);
      expect(p.issues[0]?.code).toBe('not_envelope');
    }
  });
});
