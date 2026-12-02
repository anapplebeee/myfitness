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
  USER_CYCLE_EFFECTIVE_TO,
  USER_CYCLE_PLAN_ID,
  USER_CYCLE_PLAN_VERSION,
  USER_CYCLE_PROGRESSION,
  adoptUserCyclePlan,
  buildUserCyclePlanTemplate,
  userCyclePlanDay,
} from './user-cycle-plan';

let n = 0;
const idFactory = (p: string) => `${p}_${++n}`;

describe('力量循环课表', () => {
  const tpl = buildUserCyclePlanTemplate();

  it('校验通过，含完整 A/B/C/D，不是占位课', () => {
    expect(validateTemplate(tpl)).toEqual([]);
    expect(tpl.id).toBe(USER_CYCLE_PLAN_ID);
    expect(tpl.version).toBe(USER_CYCLE_PLAN_VERSION);
    expect(tpl.effectiveTo).toBe(USER_CYCLE_EFFECTIVE_TO);
    expect(tpl.days.every((d) => !d.placeholder && d.exercises.length > 0)).toBe(true);
    expect(tpl.days.map((d) => [d.date, d.title])).toEqual([
      ['2026-12-03', 'A 下肢'],
      ['2026-12-05', 'D 上肢 2'],
      ['2026-12-06', 'C 下肢 2'],
      ['2026-12-08', 'B 上肢'],
    ]);
  });

  it('加重量规则写在计划备注里，不会把下次目标说成今天必须加', () => {
    expect(USER_CYCLE_PROGRESSION).toContain('连续两次全组打满后再加');
    expect(USER_CYCLE_PROGRESSION).toContain('不会自动跳档');
    expect(USER_CYCLE_PROGRESSION).toContain('今天也不必加重量');
    expect(USER_CYCLE_PROGRESSION).toContain('大肌群 +2.5 kg');
    expect(USER_CYCLE_PROGRESSION).toContain('12-06 不要直接上 50');
    expect(USER_CYCLE_PROGRESSION).toContain('休息日安排：12-04 / 12-07 / 12-09');
    expect(USER_CYCLE_PROGRESSION).toContain('37.5');
    expect(USER_CYCLE_PROGRESSION).toContain('腿举无器械则跳过');
    expect(tpl.progression).toBe(USER_CYCLE_PROGRESSION);
  });

  it('A 下肢组次、重量与罗马尼亚硬拉用哑铃动作', () => {
    const day = userCyclePlanDay('a')!;
    expect(day.exercises.map((e) => e.exerciseId)).toEqual([
      'goblet-squat',
      'db-rdl',
      'bulgarian-split-squat',
      'leg-curl',
      'bw-calf-raise',
      'plank',
    ]);
    expect(day.exercises[0]).toMatchObject({ sets: 4, repMin: 10, restSeconds: 150, prescribedLoadGrams: 15000 });
    expect(day.exercises[1]).toMatchObject({ exerciseId: 'db-rdl', prescribedLoadGrams: 25000 });
    expect(day.exercises[2]).toMatchObject({ perSide: true, prescribedLoadGrams: 10000 });
    const plank = day.exercises[5]!;
    expect(plank.repMin).toBe(40);
    expect(plank.repMax).toBe(40);
    expect(plank.prescribedDurationSeconds).toBe(40);
    expect(plank.nextTargetDurationSeconds).toBe(45);
    expect(`${plank.repMin}–${plank.repMax}`).not.toContain('30');
  });

  it('B/C/D 含完整组次重量；腿举保留并标记跳过，没有替代动作', () => {
    const b = userCyclePlanDay('b')!;
    expect(b.exercises).toHaveLength(8);
    expect(b.exercises[0]).toMatchObject({ exerciseId: 'bb-bench', sets: 4, prescribedLoadGrams: 35000, nextTargetLoadGrams: 40000 });
    const c = userCyclePlanDay('c')!;
    expect(c.exercises.map((e) => e.exerciseId)).toEqual([
      HACK_SQUAT_ID,
      CONVENTIONAL_DEADLIFT_ID,
      'leg-press',
      'walking-lunge',
      'hanging-leg-raise',
    ]);
    const press = c.exercises[2]!;
    expect(press.skip).toBe(true);
    expect(press.skipNote).toContain('不另外加替代');
    expect(c.exercises.filter((e) => e.exerciseId !== 'leg-press').every((e) => !e.skip)).toBe(true);
    const deadlift = c.exercises[1]!;
    expect(deadlift.prescribedLoadGrams).toBe(45000);
    expect(deadlift.nextTargetNote).toContain('先守 45');
    const d = userCyclePlanDay('d')!;
    expect(d.exercises).toHaveLength(7);
    expect(d.exercises[1]).toMatchObject({ exerciseId: ASSISTED_PULLUP_ID, prescribedLoadGrams: 42000, nextTargetLoadGrams: 40000 });
  });

  it('只生成本周日期，不按星期循环到减载周', () => {
    const occ = buildOccurrences({
      template: tpl,
      fromWeekStart: '2026-11-30',
      weeks: 4,
      today: '2026-11-30',
      idFactory,
    });
    expect(occ.map((o) => [o.scheduledDate, o.title])).toEqual([
      ['2026-12-03', 'A 下肢'],
      ['2026-12-05', 'D 上肢 2'],
      ['2026-12-06', 'C 下肢 2'],
      ['2026-12-08', 'B 上肢'],
    ]);
    expect(occ.every((o) => o.scheduledDate <= USER_CYCLE_EFFECTIVE_TO)).toBe(true);
    const later = buildOccurrences({
      template: tpl,
      fromWeekStart: '2026-12-07',
      weeks: 4,
      today: '2026-12-07',
      idFactory,
    });
    // 新计划跨到第二周：12-08 的 B 属于适用期内，仍应生成
    expect(later.map((o) => [o.scheduledDate, o.title])).toEqual([['2026-12-08', 'B 上肢']]);
    const beyond = buildOccurrences({
      template: tpl,
      fromWeekStart: '2026-12-14',
      weeks: 4,
      today: '2026-12-14',
      idFactory,
    });
    expect(beyond).toEqual([]);
  });

  it('已预建到适用期之后的发生项会被裁掉', () => {
    const leaked = [
      {
        id: 'occ_future',
        planVersionId: tpl.id + '@v' + String(tpl.version),
        weekStart: '2026-12-07',
        originalDate: '2026-12-10',
        scheduledDate: '2026-12-10',
        slotId: tpl.id + '-b',
        title: 'B 上肢',
        exerciseIds: ['bb-bench'],
        disposition: 'scheduled' as const,
      },
    ];
    const clipped = clipOccurrencesToHorizon(leaked, tpl, '2026-12-01T00:00:00.000Z');
    expect(clipped[0]).toMatchObject({
      disposition: 'cancelled',
      dispositionReason: '超出计划适用期',
    });
  });

  it('内置三套模板与种子演示数据不被改写', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(['full-2', 'full-3', 'upper-lower-4']);
    const seed = seedState();
    expect(seed.customTemplates).toEqual([]);
    expect(seed.activeTemplateId).not.toBe(USER_CYCLE_PLAN_ID);
    expect(seed.sessions.some((s) => s.id.startsWith('s_ref_'))).toBe(false);
  });
});

describe('adoptUserCyclePlan', () => {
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
      startedAt: '2026-11-10T12:00:00.000Z',
      endedAt: '2026-11-10T13:00:00.000Z',
      businessDate: '2026-11-10',
      restEndsAt: null,
      note: '',
      exercises: [],
    }];
    const first = adoptUserCyclePlan(state, {
      today: '2026-12-01',
      recordedAt: '2026-12-01T08:00:00.000Z',
      idFactory,
    });
    expect(first.changed).toBe(true);
    expect(first.switched).toBe(true);
    expect(state.activeTemplateId).toBe(USER_CYCLE_PLAN_ID);
    expect(state.customTemplates).toHaveLength(1);
    expect(state.customTemplates[0]!.days.every((d) => d.exercises.length > 0)).toBe(true);
    expect(state.foods).toHaveLength(foodCount);
    expect(state.weights).toHaveLength(weightCount);
    const dates = state.occurrences.filter((o) => o.disposition === 'scheduled').map((o) => o.scheduledDate).sort();
    expect(dates).toEqual(['2026-12-03', '2026-12-05', '2026-12-06', '2026-12-08']);
    expect(state.sessions.some((s) => s.id === 's_ref_2026-11-19_a-lower')).toBe(true);
    expect(state.sessions.some((s) => s.id === 's_ref_2026-11-29_c-lower')).toBe(true);

    const again = adoptUserCyclePlan(state, {
      today: '2026-12-01',
      recordedAt: '2026-12-01T09:00:00.000Z',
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
    const result = adoptUserCyclePlan(state, {
      today: '2026-12-01',
      recordedAt: '2026-12-01T08:00:00.000Z',
      idFactory,
    });
    expect(result.changed).toBe(true);
    expect(state.sessions).toEqual([]);
  });

  it('占位或不完整的旧课表会升级到最新版完整清单', () => {
    const state = freshState();
    state.customTemplates = [
      {
        ...buildUserCyclePlanTemplate(),
        version: 1,
        days: [
          { id: `${USER_CYCLE_PLAN_ID}-b`, title: 'B 上肢', slot: 1, date: '2026-12-01', placeholder: true, exercises: [] },
          { id: `${USER_CYCLE_PLAN_ID}-a`, title: 'A 下肢', slot: 3, date: '2026-12-03', exercises: [] },
        ],
      },
    ];
    state.activeTemplateId = USER_CYCLE_PLAN_ID;
    const result = adoptUserCyclePlan(state, {
      today: '2026-12-01',
      recordedAt: '2026-12-01T08:00:00.000Z',
      idFactory,
    });
    expect(result.changed).toBe(true);
    const next = state.customTemplates[0]!;
    expect(next.version).toBe(USER_CYCLE_PLAN_VERSION);
    expect(next.days).toHaveLength(4);
    expect(next.days.every((d) => !d.placeholder && d.exercises.length > 0)).toBe(true);
  });

  it('用户后来换了别的模板，不会被抢回去', () => {
    const state = freshState();
    adoptUserCyclePlan(state, { today: '2026-12-01', recordedAt: '2026-12-01T08:00:00.000Z', idFactory });
    state.activeTemplateId = 'full-3';
    const later = adoptUserCyclePlan(state, { today: '2026-12-01', recordedAt: '2026-12-01T10:00:00.000Z', idFactory });
    expect(later.switched).toBe(false);
    expect(state.activeTemplateId).toBe('full-3');
  });

  it('ensureOccurrences 不会在适用期后再补课', () => {
    const state = freshState();
    adoptUserCyclePlan(state, { today: '2026-12-01', recordedAt: '2026-12-01T08:00:00.000Z', idFactory });
    const more = ensureOccurrences(state.occurrences, {
      template: buildUserCyclePlanTemplate(),
      fromWeekStart: '2026-11-30',
      weeks: 4,
      today: '2026-12-08',
      idFactory,
    });
    expect(more.filter((o) => o.scheduledDate > USER_CYCLE_EFFECTIVE_TO && o.disposition === 'scheduled')).toHaveLength(0);
  });
});

describe('占位课仍不能开训', () => {
  it('空训练日或占位日给出不能开空课的原因', () => {
    expect(startBlockReason({ id: 'x', title: 'B 上肢', slot: 1, placeholder: true, exercises: [] }) ?? '').toContain('不能开一场空课');
    expect(startBlockReason({ id: 'y', title: '空', slot: 2, exercises: [] }) ?? '').toContain('不能开一场空课');
  });
});
