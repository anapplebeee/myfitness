import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../content/exercises';
import { seedState } from '../store/seed';
import {
  buildOccurrences,
  clipOccurrencesToHorizon,
  ensureOccurrences,
} from './plan';
import { startBlockReason, validateTemplate } from './template';
import {
  ASSISTED_PULLUP_ID,
  CONVENTIONAL_DEADLIFT_ID,
  HACK_SQUAT_ID,
  FIXTURE_EFFECTIVE_TO,
  FIXTURE_PLAN_ID,
  FIXTURE_PLAN_VERSION,
  FIXTURE_PROGRESSION,
  adoptTestCycle,
  buildTestCyclePlanTemplate,
  testCycleDay,
} from './fixtures/synthetic-cycle';

let n = 0;
const idFactory = (p: string) => `${p}_${++n}`;

describe('合成周期课表', () => {
  const tpl = buildTestCyclePlanTemplate();

  it('校验通过，含完整 A/B/C/D，不是占位课', () => {
    expect(validateTemplate(tpl)).toEqual([]);
    expect(tpl.id).toBe(FIXTURE_PLAN_ID);
    expect(tpl.version).toBe(FIXTURE_PLAN_VERSION);
    expect(tpl.effectiveTo).toBe(FIXTURE_EFFECTIVE_TO);
    expect(tpl.days.every((d) => !d.placeholder && d.exercises.length > 0)).toBe(true);
    expect(tpl.days.map((d) => [d.date, d.title])).toEqual([
      ['2030-01-03', '测试 A'],
      ['2030-01-05', '测试 D'],
      ['2030-01-06', '测试 C'],
      ['2030-01-08', '测试 B'],
    ]);
  });

  it('进阶备注区分当前负荷、辅助量和后续目标', () => {
    expect(FIXTURE_PROGRESSION).toContain('当前数值');
    expect(FIXTURE_PROGRESSION).toContain('不自动应用');
    expect(FIXTURE_PROGRESSION).toContain('未达上限');
    expect(FIXTURE_PROGRESSION).toContain('保持原值');
    expect(FIXTURE_PROGRESSION).toContain('连续两轮');
    expect(FIXTURE_PROGRESSION).toContain('达到上限');
    expect(FIXTURE_PROGRESSION).toContain('辅助量');
    expect(FIXTURE_PROGRESSION).toContain('计时');
    expect(tpl.progression).toBe(FIXTURE_PROGRESSION);
  });

  it('验证组次、单侧动作、哑铃和计时动作', () => {
    const day = testCycleDay('a')!;
    expect(day.exercises.map((e) => e.exerciseId)).toEqual([
      'goblet-squat',
      'db-rdl',
      'bulgarian-split-squat',
      'glute-bridge',
      'hip-abduction',
      'plank',
    ]);
    expect(day.exercises[0]).toMatchObject({ sets: 3, repMin: 8, restSeconds: 75, prescribedLoadGrams: 9000 });
    expect(day.exercises[1]).toMatchObject({ exerciseId: 'db-rdl', prescribedLoadGrams: 16000 });
    expect(day.exercises[2]).toMatchObject({ perSide: true, prescribedLoadGrams: 6000 });
    const plank = day.exercises[5]!;
    expect(plank.repMin).toBe(25);
    expect(plank.repMax).toBe(25);
    expect(plank.prescribedDurationSeconds).toBe(25);
    expect(plank.nextTargetDurationSeconds).toBe(35);
    expect(plank.repMax).not.toBe(plank.nextTargetDurationSeconds);
  });

  it('下一次目标与本次分开，跳过项不替换其他动作', () => {
    const b = testCycleDay('b')!;
    expect(b.exercises).toHaveLength(8);
    expect(b.exercises[0]).toMatchObject({ exerciseId: 'bb-bench', sets: 3, prescribedLoadGrams: 32000, nextTargetLoadGrams: 34000 });
    const c = testCycleDay('c')!;
    expect(c.exercises.map((e) => e.exerciseId)).toEqual([
      HACK_SQUAT_ID,
      CONVENTIONAL_DEADLIFT_ID,
      'leg-press',
      'calf-raise',
      'ab-wheel',
    ]);
    const press = c.exercises[2]!;
    expect(press.skip).toBe(true);
    expect(press.skipNote).toContain('无器械');
    expect(c.exercises.filter((e) => e.exerciseId !== 'leg-press').every((e) => !e.skip)).toBe(true);
    const deadlift = c.exercises[1]!;
    expect(deadlift.prescribedLoadGrams).toBe(55000);
    expect(deadlift.nextTargetNote).toContain('本轮参考值');
    const d = testCycleDay('d')!;
    expect(d.exercises).toHaveLength(7);
    expect(d.exercises[1]).toMatchObject({ exerciseId: ASSISTED_PULLUP_ID, prescribedLoadGrams: 22000, nextTargetLoadGrams: 20000 });
  });

  it('合成日期只生成一次，不按星期重复', () => {
    const occ = buildOccurrences({
      template: tpl,
      fromWeekStart: '2029-12-31',
      weeks: 4,
      today: '2029-12-31',
      idFactory,
    });
    expect(occ.map((o) => [o.scheduledDate, o.title])).toEqual([
      ['2030-01-03', '测试 A'],
      ['2030-01-05', '测试 D'],
      ['2030-01-06', '测试 C'],
      ['2030-01-08', '测试 B'],
    ]);
    expect(occ.every((o) => o.scheduledDate <= FIXTURE_EFFECTIVE_TO)).toBe(true);
    const later = buildOccurrences({
      template: tpl,
      fromWeekStart: '2030-01-07',
      weeks: 4,
      today: '2030-01-07',
      idFactory,
    });
    // 该周只有最后一个训练日。
    expect(later.map((o) => [o.scheduledDate, o.title])).toEqual([['2030-01-08', '测试 B']]);
    const beyond = buildOccurrences({
      template: tpl,
      fromWeekStart: '2030-01-14',
      weeks: 4,
      today: '2030-01-14',
      idFactory,
    });
    expect(beyond).toEqual([]);
  });

  it('已预建到适用期之后的发生项会被裁掉', () => {
    const leaked = [
      {
        id: 'occ_future',
        planVersionId: tpl.id + '@v' + String(tpl.version),
        weekStart: '2030-01-07',
        originalDate: '2030-01-10',
        scheduledDate: '2030-01-10',
        slotId: tpl.id + '-b',
        title: '测试 B',
        exerciseIds: ['bb-bench'],
        disposition: 'scheduled' as const,
      },
    ];
    const clipped = clipOccurrencesToHorizon(leaked, tpl, '2030-01-01T00:00:00.000Z');
    expect(clipped[0]).toMatchObject({
      disposition: 'cancelled',
      dispositionReason: '超出计划适用期',
    });
  });

  it('内置三套模板与种子演示数据不被改写', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(['full-2', 'full-3', 'upper-lower-4']);
    const seed = seedState();
    expect(seed.customTemplates).toEqual([]);
    expect(seed.activeTemplateId).not.toBe(FIXTURE_PLAN_ID);
    expect(seed.sessions.some((s) => s.id.startsWith('s_ref_'))).toBe(false);
  });
});

describe('adoptTestCycle', () => {
  function freshState() {
    const state = seedState();
    state.onboarded = true;
    state.demoMode = false;
    state.sessions = [];
    state.occurrences = [];
    state.weekGoals = [];
    return state;
  }

  it('首次写入完整课表并切换，不删除饮食体重', () => {
    const state = freshState();
    const foodCount = state.foods.length;
    const weightCount = state.weights.length;
    expect(foodCount).toBeGreaterThan(0);
    expect(weightCount).toBeGreaterThan(0);
    state.sessions = [{
      id: 's_existing',
      templateId: null,
      dayId: null,
      title: '已有训练',
      status: 'completed',
      startedAt: '2029-12-11T12:00:00.000Z',
      endedAt: '2029-12-11T13:00:00.000Z',
      businessDate: '2029-12-11',
      restEndsAt: null,
      note: '',
      exercises: [],
    }];
    const first = adoptTestCycle(state, {
      today: '2030-01-01',
      recordedAt: '2030-01-01T08:00:00.000Z',
      idFactory,
    });
    expect(first.changed).toBe(true);
    expect(first.switched).toBe(true);
    expect(state.activeTemplateId).toBe(FIXTURE_PLAN_ID);
    expect(state.customTemplates).toHaveLength(1);
    expect(state.customTemplates[0]!.days.every((d) => d.exercises.length > 0)).toBe(true);
    expect(state.foods).toHaveLength(foodCount);
    expect(state.weights).toHaveLength(weightCount);
    const dates = state.occurrences.filter((o) => o.disposition === 'scheduled').map((o) => o.scheduledDate).sort();
    expect(dates).toEqual(['2030-01-03', '2030-01-05', '2030-01-06', '2030-01-08']);
    expect(state.sessions.some((s) => s.id === 's_ref_fixture_a')).toBe(true);
    expect(state.sessions.some((s) => s.id === 's_ref_fixture_c')).toBe(true);

    const again = adoptTestCycle(state, {
      today: '2030-01-01',
      recordedAt: '2030-01-01T09:00:00.000Z',
      idFactory,
    });
    expect(again.changed).toBe(false);
    expect(again.switched).toBe(false);
    expect(state.customTemplates).toHaveLength(1);
    expect(state.sessions.filter((s) => s.id.startsWith('s_ref_'))).toHaveLength(2);
    expect(state.sessions.some((s) => s.id === 's_existing')).toBe(true);
  });

  it('从空白开始不写入补录场次', () => {
    const state = freshState();
    const result = adoptTestCycle(state, {
      today: '2030-01-01',
      recordedAt: '2030-01-01T08:00:00.000Z',
      idFactory,
    });
    expect(result.changed).toBe(true);
    expect(state.sessions).toEqual([]);
  });

  it('占位或不完整的旧课表会升级到最新版完整清单', () => {
    const state = freshState();
    state.customTemplates = [
      {
        ...buildTestCyclePlanTemplate(),
        version: 1,
        days: [
          { id: `${FIXTURE_PLAN_ID}-b`, title: '测试 B', slot: 1, date: '2030-01-08', placeholder: true, exercises: [] },
          { id: `${FIXTURE_PLAN_ID}-a`, title: '测试 A', slot: 3, date: '2030-01-03', exercises: [] },
        ],
      },
    ];
    state.activeTemplateId = FIXTURE_PLAN_ID;
    const result = adoptTestCycle(state, {
      today: '2030-01-01',
      recordedAt: '2030-01-01T08:00:00.000Z',
      idFactory,
    });
    expect(result.changed).toBe(true);
    const next = state.customTemplates[0]!;
    expect(next.version).toBe(FIXTURE_PLAN_VERSION);
    expect(next.days).toHaveLength(4);
    expect(next.days.every((d) => !d.placeholder && d.exercises.length > 0)).toBe(true);
  });

  it('用户后来换了别的模板，不会被抢回去', () => {
    const state = freshState();
    adoptTestCycle(state, { today: '2030-01-01', recordedAt: '2030-01-01T08:00:00.000Z', idFactory });
    state.activeTemplateId = 'full-3';
    const later = adoptTestCycle(state, { today: '2030-01-01', recordedAt: '2030-01-01T10:00:00.000Z', idFactory });
    expect(later.switched).toBe(false);
    expect(state.activeTemplateId).toBe('full-3');
  });

  it('ensureOccurrences 不会在适用期后再补课', () => {
    const state = freshState();
    adoptTestCycle(state, { today: '2030-01-01', recordedAt: '2030-01-01T08:00:00.000Z', idFactory });
    const more = ensureOccurrences(state.occurrences, {
      template: buildTestCyclePlanTemplate(),
      fromWeekStart: '2029-12-31',
      weeks: 4,
      today: '2030-01-08',
      idFactory,
    });
    expect(more.filter((o) => o.scheduledDate > FIXTURE_EFFECTIVE_TO && o.disposition === 'scheduled')).toHaveLength(0);
  });
});

describe('占位课仍不能开训', () => {
  it('空训练日或占位日给出不能开空课的原因', () => {
    expect(startBlockReason({ id: 'x', title: 'B 上肢', slot: 1, placeholder: true, exercises: [] }) ?? '').toContain('不能开一场空课');
    expect(startBlockReason({ id: 'y', title: '空', slot: 2, exercises: [] }) ?? '').toContain('不能开一场空课');
  });
});
