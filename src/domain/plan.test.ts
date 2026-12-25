import { describe, expect, it } from 'vitest';
import {
  buildOccurrences,
  changeMinimumTarget,
  ensureOccurrences,
  ensureWeekGoals,
  mondayOf,
  openOccurrencesForWeek,
  runOccurrenceCommand,
  switchTemplate,
} from './plan';
import type { PlannedOccurrence, WeekGoal } from './week';
import type { Template } from '../content/types';
import type { Session, SetRecord } from './types';

const TODAY = '2026-10-21'; // 周三
const WEEK = '2026-10-19';

let seq = 0;
const idFactory = (p: string) => `${p}_${(seq += 1)}`;

function template(id: string, days = 3, version = 1): Template {
  return {
    id,
    title: `模板 ${id}`,
    subtitle: '',
    daysPerWeek: days,
    level: 'beginner',
    equipment: 'gym',
    version,
    progression: '',
    days: Array.from({ length: days }, (_, i) => ({
      id: `${id}-d${i}`,
      title: `第 ${i + 1} 天`,
      slot: i * 2,
      exercises: [
        { exerciseId: 'bb-squat', sets: 3, repMin: 5, repMax: 8, restSeconds: 120, incrementGrams: 2500 },
      ],
    })),
  };
}

function workSet(id: string): SetRecord {
  return {
    id,
    kind: 'work',
    status: 'completed',
    loadGrams: 100000,
    reps: 5,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: '2026-10-19T10:00:00.000Z',
  };
}

function session(id: string, date: string, occurrenceId?: string): Session {
  return {
    id,
    templateId: null,
    dayId: null,
    title: '训练',
    status: 'completed',
    startedAt: `${date}T10:00:00.000Z`,
    endedAt: `${date}T11:00:00.000Z`,
    businessDate: date,
    restEndsAt: null,
    note: '',
    ...(occurrenceId ? { occurrenceId, goalCreditConfirmed: true } : {}),
    exercises: [
      {
        id: `se_${id}`,
        exerciseId: 'bb-squat',
        order: 0,
        targetSets: 3,
        repMin: 5,
        repMax: 8,
        restSeconds: 120,
        incrementGrams: 2500,
        sets: [workSet(`set_${id}`)],
      },
    ],
  };
}

describe('mondayOf', () => {
  it('任意日期归到周一', () => {
    expect(mondayOf('2026-10-21')).toBe('2026-10-19');
    expect(mondayOf('2026-10-19')).toBe('2026-10-19');
    expect(mondayOf('2026-10-25')).toBe('2026-10-19');
  });
});

describe('计划命令状态守卫（已完成/已取消/已豁免不可再改）', () => {
  const baseOcc: PlannedOccurrence = {
    id: 'guard-occ', planVersionId: 'guard@v1', weekStart: WEEK,
    originalDate: '2026-10-19', scheduledDate: '2026-10-19', slotId: 'guard-guard-d0',
    title: '第 1 天', exerciseIds: ['bb-squat'], disposition: 'scheduled',
  };
  const goal: WeekGoal = {
    id: 'guard-goal', weekStart: WEEK, originalPlannedCount: 1, minimumTarget: 1, adjustments: [],
  };
  const run = (
    occurrence: PlannedOccurrence,
    command: Parameters<typeof runOccurrenceCommand>[0]['command'],
    sessions: Session[] = [],
  ) => runOccurrenceCommand({
    command, occurrences: [occurrence], goals: [goal], sessions,
    recordedAt: '2026-10-20T10:00:00.000Z', idFactory,
  });

  it('已由训练满足的安排不能再顺延、豁免或取消', () => {
    const sessions = [session('done', '2026-10-19', baseOcc.id)];
    for (const command of [
      { kind: 'postpone', id: baseOcc.id, date: '2026-10-21' },
      { kind: 'excuse', id: baseOcc.id, reason: '出差' },
      { kind: 'cancel', id: baseOcc.id, reason: '不练了' },
    ] as const) {
      const r = run(baseOcc, command, sessions);
      expect(r.error).toMatch(/已经由一场训练满足/);
      expect(r.occurrences).toEqual([baseOcc]);
      expect(r.goals).toEqual([goal]);
    }
  });

  it('已取消或已豁免的安排不能顺延/再次豁免/再次取消', () => {
    for (const disposition of ['cancelled', 'excused'] as const) {
      const occ: PlannedOccurrence = { ...baseOcc, disposition, dispositionReason: '原因' };
      for (const command of [
        { kind: 'postpone', id: occ.id, date: '2026-10-21' },
        { kind: 'excuse', id: occ.id, reason: '出差' },
        { kind: 'cancel', id: occ.id, reason: '不练了' },
      ] as const) {
        const r = run(occ, command);
        expect(r.error).toMatch(disposition === 'cancelled' ? /已取消/ : /已豁免/);
        expect(r.occurrences[0]).toEqual(occ);
      }
    }
  });

  it('系统换模板取消的旧安排仍允许用户明确取消/豁免，但不能顺延', () => {
    const occ: PlannedOccurrence = {
      ...baseOcc, disposition: 'cancelled', cancelledByTemplateSwitch: true, dispositionReason: '更换模板',
    };
    const postponed = run(occ, { kind: 'postpone', id: occ.id, date: '2026-10-21' });
    expect(postponed.error).toMatch(/已取消/);
    const excused = run(occ, { kind: 'excuse', id: occ.id, reason: '主动休息' });
    expect(excused.error).toBeUndefined();
    expect(excused.occurrences[0]).toMatchObject({
      disposition: 'excused', dispositionReason: '主动休息',
    });
    expect(excused.occurrences[0]!.cancelledByTemplateSwitch).toBeUndefined();
  });

  it('正常 scheduled 且未计入完成的安排仍可顺延到同周其他日期', () => {
    const r = run(baseOcc, { kind: 'postpone', id: baseOcc.id, date: '2026-10-21' });
    expect(r.error).toBeUndefined();
    expect(r.occurrences[0]!.scheduledDate).toBe('2026-10-21');
    expect(r.occurrences[0]!.originalDate).toBe('2026-10-19');
  });
});

describe('AC-T01 · 发生项生成', () => {
  it('每周每 slot 生成唯一项目，slotId 含模板与训练日', () => {
    const list = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 2,
      today: WEEK,
      idFactory,
    });
    expect(list).toHaveLength(6);
    const keys = list.map((o) => `${o.weekStart}|${o.slotId}`);
    expect(new Set(keys).size).toBe(6);
    expect(list[0]!.planVersionId).toBe('t1@v1');
  });

  it('不生成早于 today 的安排（历史空白不自动补）', () => {
    const list = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 1,
      today: '2026-10-22',
      idFactory,
    });
    // slot 0=周一、2=周三、4=周五；周四为 today，只有周五可生成
    expect(list).toHaveLength(1);
    expect(list[0]!.scheduledDate).toBe('2026-10-23');
  });
});

describe('AC-T01 · 发生项幂等补齐', () => {
  it('重复调用不新增项目', () => {
    const opts = { template: template('t1'), fromWeekStart: WEEK, weeks: 2, today: WEEK, idFactory };
    const first = ensureOccurrences([], opts);
    const second = ensureOccurrences(first, opts);
    expect(second).toHaveLength(first.length);
  });
});

describe('ensureWeekGoals', () => {
  it('每个有项目的周生成唯一目标，重复调用不重复', () => {
    const occ = buildOccurrences({
      template: template('t1'),
      fromWeekStart: WEEK,
      weeks: 2,
      today: WEEK,
      idFactory,
    });
    const g1 = ensureWeekGoals([], occ);
    expect(g1).toHaveLength(2);
    const g2 = ensureWeekGoals(g1, occ);
    expect(g2).toHaveLength(2);
  });

  it('原始计划数等于该周项目数', () => {
    const occ = buildOccurrences({
      template: template('t1', 4),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const goals = ensureWeekGoals([], occ);
    expect(goals[0]!.originalPlannedCount).toBe(4);
    expect(goals[0]!.minimumTarget).toBe(4);
  });
});

describe('AC-W05 · 计划命令与约束', () => {
  function setup(): { occ: PlannedOccurrence[]; goals: WeekGoal[] } {
    const occ = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    return { occ, goals: ensureWeekGoals([], occ) };
  }

  it('豁免从 A 排除并重算 K，原 N 不变', () => {
    const { occ, goals } = setup();
    const target = occ.find((o) => o.scheduledDate === '2026-10-19')!;
    const r = runOccurrenceCommand({
      command: { kind: 'excuse', id: target.id, reason: '生病' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    expect(r.error).toBeUndefined();
    const updated = r.goals.find((g) => g.weekStart === WEEK)!;
    expect(updated.originalPlannedCount).toBe(3);
    expect(updated.minimumTarget).toBe(2);
    expect(r.occurrences.find((o) => o.id === target.id)!.disposition).toBe('excused');
  });

  it('取消记原因', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const r = runOccurrenceCommand({
      command: { kind: 'cancel', id: target.id, reason: '主动取消' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    const upd = r.occurrences.find((o) => o.id === target.id)!;
    expect(upd.disposition).toBe('cancelled');
    expect(upd.dispositionReason).toBe('主动取消');
  });

  it('恢复后重新计入', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const excused = runOccurrenceCommand({
      command: { kind: 'excuse', id: target.id, reason: '出差' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    const restored = runOccurrenceCommand({
      command: { kind: 'restore', id: target.id },
      occurrences: excused.occurrences,
      goals: excused.goals,
      sessions: [],
      recordedAt: '2026-10-21T11:00:00Z',
      idFactory,
    });
    expect(restored.occurrences.find((o) => o.id === target.id)!.disposition).toBe('scheduled');
  });

  it('手动调低最低目标后因可执行数不足被系统压缩，恢复项目只回弹到手动目标', () => {
    const occ = buildOccurrences({
      template: template('t1', 4),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const lowered = changeMinimumTarget({
      goals: ensureWeekGoals([], occ),
      occurrences: occ,
      weekStart: WEEK,
      next: 2,
      reason: '这周出差',
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    expect(lowered.error).toBeUndefined();
    let plan = { occurrences: occ, goals: lowered.goals };
    const targets = occ.slice(0, 3);
    for (const target of targets) {
      const r = runOccurrenceCommand({
        ...plan, sessions: [], idFactory, recordedAt: '2026-10-21T10:01:00Z',
        command: { kind: 'excuse', id: target.id, reason: '外出' },
      });
      expect(r.error).toBeUndefined();
      plan = { occurrences: r.occurrences, goals: r.goals };
    }
    expect(plan.goals[0]!.minimumTarget).toBe(1);
    for (const target of targets) {
      const r = runOccurrenceCommand({
        ...plan, sessions: [], idFactory, recordedAt: '2026-10-21T10:02:00Z',
        command: { kind: 'restore', id: target.id },
      });
      expect(r.error).toBeUndefined();
      plan = { occurrences: r.occurrences, goals: r.goals };
    }
    expect(plan.goals[0]!.minimumTarget).toBe(2);
    expect(plan.goals[0]!.originalPlannedCount).toBe(4);
  });

  it('当前模板版本可恢复，旧模板版本或没有活动模板时拒绝恢复', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const canceled = runOccurrenceCommand({
      command: { kind: 'cancel', id: target.id, reason: '主动取消' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    const base = {
      command: { kind: 'restore' as const, id: target.id },
      occurrences: canceled.occurrences,
      goals: canceled.goals,
      sessions: [],
      recordedAt: '2026-10-21T11:00:00Z',
      idFactory,
    };
    expect(runOccurrenceCommand({ ...base, currentPlanVersionId: 't1@v1' }).error).toBeUndefined();
    expect(runOccurrenceCommand({ ...base, currentPlanVersionId: 'other@v1' }).error).toContain('旧模板');
    expect(runOccurrenceCommand({ ...base, currentPlanVersionId: null }).error).toContain('旧模板');
  });

  it('恢复不能和当天已开始或已完成的另一安排撞车', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const canceled = runOccurrenceCommand({
      command: { kind: 'cancel', id: target.id, reason: '主动取消' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    const other = {
      ...occ[1]!,
      id: 'other_same_day',
      scheduledDate: target.scheduledDate,
      disposition: 'scheduled' as const,
    };
    for (const status of ['active', 'paused', 'completed'] as const) {
      const started = { ...session('live', target.scheduledDate, other.id), status };
      const r = runOccurrenceCommand({
        command: { kind: 'restore', id: target.id },
        occurrences: [...canceled.occurrences, other],
        goals: canceled.goals,
        sessions: [started],
        recordedAt: '2026-10-21T11:00:00Z',
        idFactory,
        currentPlanVersionId: 't1@v1',
      });
      expect(r.error).toContain('开始或完成');
    }
    const deleted = { ...session('gone', target.scheduledDate, other.id), deletedAt: '2026-10-21T11:30:00Z' };
    const allowed = runOccurrenceCommand({
      command: { kind: 'restore', id: target.id },
      occurrences: [...canceled.occurrences, other],
      goals: canceled.goals,
      sessions: [deleted],
      recordedAt: '2026-10-21T12:00:00Z',
      idFactory,
      currentPlanVersionId: 't1@v1',
    });
    expect(allowed.error).toBeUndefined();
  });

  it('顺延跨周被拒绝', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const r = runOccurrenceCommand({
      command: { kind: 'postpone', id: target.id, date: '2026-10-27' },
      occurrences: occ,
      goals,
      sessions: [],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    expect(r.error).toContain('同一周');
  });

  it('有未结束会话时禁止改动', () => {
    const { occ, goals } = setup();
    const target = occ[0]!;
    const live: Session = { ...session('s1', '2026-10-19', target.id), status: 'active' };
    const r = runOccurrenceCommand({
      command: { kind: 'excuse', id: target.id, reason: '生病' },
      occurrences: occ,
      goals,
      sessions: [live],
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    expect(r.error).toContain('还没结束');
  });
});

describe('AC-T02 · 换模板只影响未来', () => {
  const previous = '2026-10-12';
  const a = template('a', 2);
  const b = template('b', 3);
  const switchOnMonday = (
    plan: { occurrences: PlannedOccurrence[]; goals: WeekGoal[] },
    next: Template,
    sessions: Session[] = [],
  ) => switchTemplate({
    ...plan, next, sessions, idFactory, effectiveFrom: WEEK, recordedAt: WEEK + 'T10:00:00Z',
  });
  function startingPlan() {
    const occurrences = buildOccurrences({ template: a, fromWeekStart: previous, weeks: 5, today: previous, idFactory });
    return { occurrences, goals: ensureWeekGoals([], occurrences) };
  }

  it('重选同版本不取消安排或追加审计；切回后恢复原 ID 与顺延日期，历史周零写入', () => {
    const plan = startingPlan();
    const current = plan.occurrences.filter((o) => o.weekStart === WEEK);
    current[0]!.scheduledDate = TODAY;
    const again = switchOnMonday(plan, a);
    expect(again.affectedWeeks).toEqual([]);
    expect(again.occurrences).toBe(plan.occurrences);
    expect(again.goals).toBe(plan.goals);
    const next = switchOnMonday(plan, b);
    const back = switchOnMonday(next, a);
    expect(back.affectedWeeks).not.toContain(previous);
    expect(back.goals.find((g) => g.weekStart === previous)).toBe(plan.goals[0]);
    const restored = back.occurrences.filter((o) => o.weekStart === WEEK && o.disposition === 'scheduled');
    expect(restored.map((o) => o.id)).toEqual(current.map((o) => o.id));
    expect(restored[0]!.scheduledDate).toBe(TODAY);
    expect(restored[0]!.cancelledByTemplateSwitch).toBeUndefined();
    const goal = back.goals.find((g) => g.weekStart === WEEK)!;
    expect(goal.minimumTarget).toBe(2);
    expect(goal.adjustments).toHaveLength(2);
    expect(goal.adjustments[1]!.afterOccurrenceIds).toEqual(current.map((o) => o.id));
    expect(switchOnMonday(back, a).affectedWeeks).toEqual([]);
  });

  it('不按自由文本猜测来源：手动取消和豁免均不随模板复活', () => {
    const plan = startingPlan();
    const current = plan.occurrences.filter((o) => o.weekStart === WEEK);
    current[0]!.disposition = 'cancelled';
    current[0]!.dispositionReason = '换模板';
    current[1]!.disposition = 'excused';
    const back = switchOnMonday(switchOnMonday(plan, b), a);
    expect(back.occurrences.filter((o) => o.weekStart === WEEK && o.disposition === 'scheduled')).toEqual([]);
    expect(back.occurrences.find((o) => o.id === current[0]!.id)).toBe(current[0]);
    expect(back.occurrences.find((o) => o.id === current[1]!.id)).toBe(current[1]);
  });

  it('用户再处理系统取消的项目后不自动恢复，已开始的项目与已删除会话分别处理', () => {
    const plan = startingPlan();
    const current = plan.occurrences.filter((o) => o.weekStart === WEEK);
    const next = switchOnMonday(plan, b, [
      { ...session('live', WEEK, current[0]!.id), status: 'paused' },
      { ...session('deleted', WEEK, current[1]!.id), deletedAt: WEEK + 'T10:00:00Z' },
    ]);
    expect(next.occurrences.find((o) => o.id === current[0]!.id)).toBe(current[0]);
    expect(next.occurrences.find((o) => o.id === current[1]!.id)?.cancelledByTemplateSwitch).toBe(true);
    const manual = runOccurrenceCommand({
      ...next, sessions: [], idFactory, recordedAt: WEEK + 'T11:00:00Z',
      command: { kind: 'cancel', id: current[1]!.id, reason: '主动休息' },
    });
    expect(manual.error).toBeUndefined();
    const back = switchOnMonday(manual, a);
    expect(back.occurrences.find((o) => o.id === current[1]!.id)).toMatchObject({
      disposition: 'cancelled', dispositionReason: '主动休息',
    });
  });

  it('切换模板后系统取消的旧安排不能通过恢复命令复活', () => {
    const plan = startingPlan();
    const next = switchOnMonday(plan, b);
    const old = next.occurrences.find(
      (o) => o.weekStart === WEEK && o.planVersionId === 'a@v1' && o.cancelledByTemplateSwitch === true,
    );
    expect(old).toBeTruthy();
    const r = runOccurrenceCommand({
      command: { kind: 'restore', id: old!.id },
      occurrences: next.occurrences,
      goals: next.goals,
      sessions: [],
      recordedAt: WEEK + 'T11:00:00Z',
      idFactory,
      currentPlanVersionId: 'b@v1',
    });
    expect(r.error).toContain('换模板');
    expect(r.occurrences).toBe(next.occurrences);
    expect(r.goals).toBe(next.goals);
  });

  it('切换导致零排课后再启用，恢复先前明确选择的最低目标，而非原始计划上限', () => {
    const plan = startingPlan();
    const current = plan.occurrences.filter((o) => o.weekStart === WEEK);
    current[0]!.disposition = 'excused';
    current[1]!.scheduledDate = '2026-10-23';
    plan.goals.find((g) => g.weekStart === WEEK)!.minimumTarget = 1;
    const reschedule = (state: { occurrences: PlannedOccurrence[]; goals: WeekGoal[] }, next: Template) =>
      switchTemplate({ ...state, next, sessions: [], idFactory, effectiveFrom: '2026-10-22', recordedAt: '2026-10-22T10:00:00Z' });
    const pause = reschedule(plan, { ...b, days: [b.days[0]!] });
    expect(pause.goals.find((g) => g.weekStart === WEEK)?.minimumTarget).toBe(0);
    const back = reschedule(pause, a);
    expect(back.goals.find((g) => g.weekStart === WEEK)?.minimumTarget).toBe(1);
  });

  it('限期窗口之外不取消、不写调整，已开始同日不出现两项可执行安排', () => {
    const plan = startingPlan();
    const locked = plan.occurrences.find((o) => o.scheduledDate === TODAY)!;
    const bounded = { ...b, effectiveFrom: TODAY, effectiveTo: TODAY, days: [{ ...b.days[1]!, date: TODAY }] };
    const changed = switchOnMonday(plan, bounded, [{ ...session('began', TODAY, locked.id), status: 'paused' }]);
    expect(changed.occurrences.slice(0, plan.occurrences.length)).toEqual(plan.occurrences);
    expect(changed.affectedWeeks).toEqual([WEEK]);
    expect(changed.occurrences.filter((o) => o.scheduledDate === TODAY).map((o) => o.disposition))
      .toEqual(['scheduled', 'cancelled']);
    expect(changed.occurrences.at(-1)?.dispositionReason).toContain('已有');
    expect(changed.goals.filter((g) => g.weekStart !== WEEK)).toEqual(plan.goals.filter((g) => g.weekStart !== WEEK));
    const currentWeek = changed.goals.find((g) => g.weekStart === WEEK)!;
    expect(currentWeek.minimumTarget).toBe(2);
    expect(currentWeek.adjustments[0]?.afterOccurrenceIds).toEqual(currentWeek.adjustments[0]?.beforeOccurrenceIds);
  });

  it('不把逾期或只有过去一次性课程的模板当成空模板批量取消', () => {
    const plan = startingPlan();
    const expired = { ...b, effectiveTo: previous };
    const oneOff = { ...b, days: [{ ...b.days[0]!, date: previous }] };
    for (const next of [expired, oneOff]) {
      const result = switchOnMonday(plan, next);
      expect(result.occurrences).toBe(plan.occurrences);
      expect(result.goals).toBe(plan.goals);
      expect(result.affectedWeeks).toEqual([]);
    }
  });

  it('取消未来项目并建立新项目，原 N 不变，记调整', () => {
    const occ = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const goals = ensureWeekGoals([], occ);
    const r = switchTemplate({
      occurrences: occ,
      goals,
      next: template('t2', 2),
      effectiveFrom: TODAY,
      sessions: [],
      idFactory,
      recordedAt: '2026-10-21T10:00:00Z',
    });
    const wGoal = r.goals.find((g) => g.weekStart === WEEK)!;
    expect(wGoal.originalPlannedCount).toBe(3);
    expect(wGoal.adjustments.length).toBeGreaterThan(0);
    expect(wGoal.adjustments.at(-1)!.reason).toBe('换模板');
  });

  it('已完成的项不被取消', () => {
    const occ = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const goals = ensureWeekGoals([], occ);
    const done = occ[0]!;
    const r = switchTemplate({
      occurrences: occ,
      goals,
      next: template('t2', 2),
      effectiveFrom: TODAY,
      sessions: [session('s1', '2026-10-19', done.id)],
      idFactory,
      recordedAt: '2026-10-21T10:00:00Z',
    });
    expect(r.occurrences.find((o) => o.id === done.id)!.disposition).toBe('scheduled');
  });
});

describe('changeMinimumTarget', () => {
  it('记录前后值与原因', () => {
    const occ = buildOccurrences({
      template: template('t1', 4),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const goals = ensureWeekGoals([], occ);
    const r = changeMinimumTarget({
      goals,
      occurrences: occ,
      weekStart: WEEK,
      next: 2,
      reason: '这周出差',
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    const g = r.goals[0]!;
    expect(g.minimumTarget).toBe(2);
    expect(g.adjustments.at(-1)!.beforeMinimum).toBe(4);
    expect(g.adjustments.at(-1)!.afterMinimum).toBe(2);
    expect(g.adjustments.at(-1)!.reason).toBe('这周出差');
  });

  it('超过可执行数被拒绝', () => {
    const occ = buildOccurrences({
      template: template('t1', 2),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    const goals = ensureWeekGoals([], occ);
    const r = changeMinimumTarget({
      goals,
      occurrences: occ,
      weekStart: WEEK,
      next: 5,
      reason: '试试',
      recordedAt: '2026-10-21T10:00:00Z',
      idFactory,
    });
    expect(r.error).toBeTruthy();
  });
});

describe('openOccurrencesForWeek', () => {
  it('排除已满足与已豁免取消的项目', () => {
    const occ = buildOccurrences({
      template: template('t1', 3),
      fromWeekStart: WEEK,
      weeks: 1,
      today: WEEK,
      idFactory,
    });
    occ[1]!.disposition = 'excused';
    const open = openOccurrencesForWeek(occ, WEEK, [occ[0]!.id]);
    expect(open).toHaveLength(1);
    expect(open[0]!.id).toBe(occ[2]!.id);
  });
});
