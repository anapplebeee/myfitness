/**
 * 周计划生成与命令：按 09/11 号规范。
 *
 * - 日程按已确认周安排产生唯一发生项，planVersionId + weekStart + slotId 去重（11:51）。
 * - 预建未来 4 周；不足时补建，命令幂等。
 * - 计划换版只影响生效日后未开始项目，记一次调整；历史保持。
 * - 历史空白不自动补造成未完成。
 */

import type { PlanDay, Template } from '../content/types';
import {
  canDispose,
  canSetMinimumTarget,
  creditedSessionForOccurrence,
  initialWeekGoal,
  inWeek,
  type PlannedOccurrence,
  type WeekGoal,
} from './week';
import { addDays, businessDate } from './units';
import type { Session } from './types';

/** 预建周数：当周 + 未来 3 周。 */
export const PREDEFINED_WEEKS = 4;

export function mondayOf(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  const offset = (d.getDay() + 6) % 7;
  return addDays(date, -offset);
}

export interface BuildOptions {
  template: Template;
  fromWeekStart: string;
  weeks: number;
  today: string;
  idFactory: (prefix: string) => string;
}

export function templateHorizonEnd(template: Template): string | null {
  return template.effectiveTo ?? null;
}

/** 全为一次性排期也不是常规模板；但用户明确顺延的日期不因这个推导被裁剪。 */
export function templateSwitchEnd(template: Template): string | null {
  const explicit = templateHorizonEnd(template);
  if (explicit) return explicit;
  return template.days.length && template.days.every((day) => day.date)
    ? (template.days.map((day) => day.date!).sort().at(-1) ?? null)
    : null;
}

/**
 * 某一训练日在指定周的计划日期。
 * 写了 date 的训练日只在它所在的那一周出现，不按 slot 每周重复。
 */
export function scheduledDateForDay(day: PlanDay, weekStart: string): string | null {
  if (day.date) {
    return mondayOf(day.date) === weekStart ? day.date : null;
  }
  return addDays(weekStart, day.slot);
}

function inTemplateWindow(template: Template, date: string, today: string): boolean {
  if (date < today) return false;
  if (template.effectiveFrom && date < template.effectiveFrom) return false;
  if (template.effectiveTo && date > template.effectiveTo) return false;
  return true;
}

/** 按模板生成若干周的发生项；同一 slot 每周唯一。超过 effectiveTo 的日期不会生成。 */
export function buildOccurrences(options: BuildOptions): PlannedOccurrence[] {
  const { template, fromWeekStart, weeks, today, idFactory } = options;
  const out: PlannedOccurrence[] = [];
  for (let w = 0; w < weeks; w += 1) {
    const weekStart = addDays(fromWeekStart, w * 7);
    if (template.effectiveTo && weekStart > template.effectiveTo) break;
    for (const day of template.days) {
      const date = scheduledDateForDay(day, weekStart);
      if (!date) continue;
      if (!inTemplateWindow(template, date, today)) continue;
      out.push({
        id: idFactory('occ'),
        planVersionId: `${template.id}@v${template.version}`,
        weekStart,
        originalDate: date,
        scheduledDate: date,
        slotId: `${template.id}-${day.id}`,
        title: day.title,
        exerciseIds: day.exercises.map((e) => e.exerciseId),
        disposition: 'scheduled',
      });
    }
  }
  return out;
}

/** 取消该模板在适用期之后仍为 scheduled 的发生项，避免旧逻辑预建的未来课留下来。 */
export function clipOccurrencesToHorizon(
  occurrences: PlannedOccurrence[],
  template: Template,
  recordedAt: string,
): PlannedOccurrence[] {
  const until = templateHorizonEnd(template);
  if (!until) return occurrences;
  const versionPrefix = `${template.id}@`;
  return occurrences.map((o) => {
    if (!o.planVersionId.startsWith(versionPrefix)) return o;
    if (o.disposition !== 'scheduled') return o;
    if (o.scheduledDate <= until) return o;
    return {
      ...o,
      disposition: 'cancelled' as const,
      dispositionReason: '超出计划适用期',
      disposedAt: recordedAt,
    };
  });
}

/** 幂等补齐：已存在的 (planVersionId, weekStart, slotId) 不重复创建。 */
export function ensureOccurrences(
  existing: PlannedOccurrence[],
  options: BuildOptions,
): PlannedOccurrence[] {
  const keys = new Set(existing.map((o) => `${o.planVersionId}|${o.weekStart}|${o.slotId}`));
  const generated = buildOccurrences(options);
  const fresh = generated.filter(
    (o) => !keys.has(`${o.planVersionId}|${o.weekStart}|${o.slotId}`),
  );
  return [...existing, ...fresh];
}

/** 为每个有项目的周确保存在唯一 WeekGoal。 */
export function ensureWeekGoals(
  existing: WeekGoal[],
  occurrences: PlannedOccurrence[],
): WeekGoal[] {
  const byWeek = new Map<string, PlannedOccurrence[]>();
  for (const o of occurrences) {
    const list = byWeek.get(o.weekStart) ?? [];
    list.push(o);
    byWeek.set(o.weekStart, list);
  }
  const known = new Map(existing.map((g) => [g.weekStart, g]));
  const out = [...existing];
  for (const [weekStart, list] of byWeek) {
    if (known.has(weekStart)) continue;
    out.push(initialWeekGoal(weekStart, list));
  }
  return out.sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1));
}

export interface PlanChangeResult {
  occurrences: PlannedOccurrence[];
  goals: WeekGoal[];
  affectedWeeks: string[];
}

export function templateActivationIssue(template: Template, today: string): string | null {
  const until = templateSwitchEnd(template);
  if (until && until < today) return '这套限期模板已结束，现有训练计划未改动';
  const from = template.effectiveFrom && template.effectiveFrom > today ? template.effectiveFrom : today;
  const weekStart = mondayOf(from);
  for (let w = 0; w < PREDEFINED_WEEKS; w++) {
    const week = addDays(weekStart, w * 7);
    if (template.days.some((day) => {
      const date = scheduledDateForDay(day, week);
      return date && inTemplateWindow(template, date, from) && !day.placeholder && day.exercises.some((ex) => !ex.skip);
    })) return null;
  }
  return '这套模板近期没有可开练的安排，现有训练计划未改动';
}

/**
 * 换模板：只改生效日及以后、且未开始的项目（09:25）。
 * 限期模板只改变有效区间，不吞掉区间外的安排。保留已开始/完成项目，
 * 不自动在已关联训练的日期叠加另一项。原 N 不变，A 按新集合重算。
 */
export function switchTemplate(options: {
  occurrences: PlannedOccurrence[];
  goals: WeekGoal[];
  next: Template;
  effectiveFrom: string;
  sessions: Session[];
  idFactory: (prefix: string) => string;
  recordedAt: string;
}): PlanChangeResult {
  const { occurrences, goals, next, effectiveFrom, sessions, idFactory, recordedAt } = options;
  const unchanged = { occurrences, goals, affectedWeeks: [] };
  if (templateActivationIssue(next, effectiveFrom)) return unchanged;
  const from = next.effectiveFrom && next.effectiveFrom > effectiveFrom ? next.effectiveFrom : effectiveFrom;
  const until = templateSwitchEnd(next);
  const firstWeek = mondayOf(from);
  const projectedThrough = addDays(firstWeek, PREDEFINED_WEEKS * 7 - 1);
  const inScope = (date: string) => date >= from && (until === null || (date <= until && date <= projectedThrough));
  const started = new Set<string>();
  for (const s of sessions) {
    if (!s.deletedAt && s.occurrenceId && (s.status === 'active' || s.status === 'paused' || s.status === 'completed')) {
      started.add(s.occurrenceId);
    }
  }
  const occupiedDates = new Set(occurrences
    .filter((o) => o.disposition === 'scheduled' && started.has(o.id))
    .map((o) => o.scheduledDate));
  const version = `${next.id}@v${next.version}`;
  const slots = new Set(next.days.map((day) => `${next.id}-${day.id}`));
  const kept = occurrences.map((o): PlannedOccurrence => {
    if (!inScope(o.scheduledDate) || started.has(o.id)) return o;
    const sameSlot = o.planVersionId === version && slots.has(o.slotId);
    if (sameSlot && inTemplateWindow(next, o.scheduledDate, from)) {
      // 同版本重选不重复建课。A→B→A 只恢复曾由切换取消的项目，保留原 ID 与顺延日期。
      if (o.disposition !== 'cancelled' || o.cancelledByTemplateSwitch !== true || occupiedDates.has(o.scheduledDate)) return o;
      const revived: PlannedOccurrence = { ...o, disposition: 'scheduled', disposedAt: recordedAt };
      delete revived.cancelledByTemplateSwitch;
      delete revived.dispositionReason;
      return revived;
    }
    if (o.disposition !== 'scheduled') return o;
    return {
      ...o,
      disposition: 'cancelled',
      cancelledByTemplateSwitch: true,
      dispositionReason: '换模板',
      disposedAt: recordedAt,
    };
  });

  const merged = ensureOccurrences(kept, {
    template: next,
    fromWeekStart: firstWeek,
    weeks: PREDEFINED_WEEKS,
    today: from,
    idFactory,
  }).map((o, i): PlannedOccurrence =>
    i >= kept.length && occupiedDates.has(o.scheduledDate)
      ? { ...o, disposition: 'cancelled', dispositionReason: '当日已有开始或完成的计划训练', disposedAt: recordedAt }
      : o,
  );

  // ensureOccurrences 保持旧项目顺序，只在末尾追加新项目。仅变动的周需要重算和审计。
  const changed = new Set<string>();
  merged.forEach((o, i) => { if (o !== occurrences[i]) changed.add(o.weekStart); });
  if (!changed.size) return unchanged;
  const relevant = merged.filter((o) => changed.has(o.weekStart));
  const before = scheduledIdsByWeek(occurrences, changed);
  const after = scheduledIdsByWeek(relevant, changed);
  const nextGoals = ensureWeekGoals(goals, relevant).map((goal) => {
    if (!changed.has(goal.weekStart)) return goal;
    const ids = after.get(goal.weekStart) ?? [];
    const last = goal.adjustments.at(-1);
    // 若上次切换造成整周无排课，此次恢复到当时的最低目标，不覆盖已有非零目标。
    const prior = goal.minimumTarget === 0 && last?.reason === '换模板' && last.afterMinimum === 0 &&
      last.beforeOccurrenceIds.length > 0 && last.afterOccurrenceIds.length === 0
      ? last.beforeMinimum : goal.minimumTarget;
    const target = Math.min(prior, ids.length);
    return {
      ...goal,
      minimumTarget: target,
      adjustments: [
        ...goal.adjustments,
        {
          id: idFactory('adj'),
          beforeOccurrenceIds: before.get(goal.weekStart) ?? [],
          afterOccurrenceIds: ids,
          beforeMinimum: goal.minimumTarget,
          afterMinimum: target,
          reason: '换模板',
          recordedAt,
        },
      ],
    };
  });
  return { occurrences: merged, goals: nextGoals, affectedWeeks: [...changed].sort() };
}

/**
 * 找到用户/模板明确设定的最低目标：
 * 系统因可执行数不足自动压缩记录的 reason 以「计划调整」开头，
 * 恢复时只能回弹到最近一次非系统调整后的目标，不能越过它回到原始计划数。
 */
function intendedMinimumTarget(goal: WeekGoal): number {
  for (let i = goal.adjustments.length - 1; i >= 0; i -= 1) {
    const adjustment = goal.adjustments[i]!;
    if (!/^计划调整/.test(adjustment.reason)) return adjustment.afterMinimum;
  }
  return goal.originalPlannedCount;
}

function scheduledIdsByWeek(items: PlannedOccurrence[], weeks: Set<string>): Map<string, string[]> {
  const byWeek = new Map<string, string[]>();
  for (const o of items) {
    if (!weeks.has(o.weekStart) || o.disposition !== 'scheduled') continue;
    const ids = byWeek.get(o.weekStart) ?? [];
    ids.push(o.id);
    byWeek.set(o.weekStart, ids);
  }
  return byWeek;
}

export type OccurrenceCommand =
  | { kind: 'excuse'; id: string; reason: string }
  | { kind: 'cancel'; id: string; reason: string }
  | { kind: 'restore'; id: string }
  | { kind: 'postpone'; id: string; date: string };

export interface CommandResult {
  occurrences: PlannedOccurrence[];
  goals: WeekGoal[];
  error?: string;
}

/**
 * 执行单条计划命令。
 * - 有 active/paused 关联会话时禁止改动。
 * - 顺延限同周，保留 originalDate。
 * - 豁免/取消从 A 排除，K 随之重算。
 */
export function runOccurrenceCommand(options: {
  command: OccurrenceCommand;
  occurrences: PlannedOccurrence[];
  goals: WeekGoal[];
  sessions: Session[];
  recordedAt: string;
  idFactory: (prefix: string) => string;
  /**
   * 当前活动模板的 planVersionId（如 `full-2@v1`），传 null 表示当前没有活动模板。
   * 传入时恢复只允许当前版本的安排，避免把旧模板的取消项重新排进当前计划；
   * 不传则保持旧调用方的纯领域语义。
   */
  currentPlanVersionId?: string | null;
}): CommandResult {
  const { command, occurrences, goals, sessions, recordedAt } = options;
  const target = occurrences.find((o) => o.id === command.id);
  if (!target) return { occurrences, goals, error: '找不到这项安排' };

  const allowed = canDispose(target, sessions);
  if (!allowed.ok) return { occurrences, goals, error: allowed.reason };

  // 已经满足、已取消或已豁免的安排不能再次顺延/豁免/取消；
  // 但系统换模板取消的项目允许用户再次明确取消/豁免，用来覆盖“系统取消”标记。
  if (command.kind === 'excuse' || command.kind === 'cancel' || command.kind === 'postpone') {
    const systemCancelled = target.disposition === 'cancelled' && target.cancelledByTemplateSwitch === true;
    const canReprocess = command.kind !== 'postpone' && systemCancelled;
    if (target.disposition !== 'scheduled' && !canReprocess) {
      const stateLabel = target.disposition === 'excused' ? '豁免' : '取消';
      return { occurrences, goals, error: `这项安排已${stateLabel}，如需修改请先恢复` };
    }
    if (creditedSessionForOccurrence(sessions, target.id)) {
      return { occurrences, goals, error: '这项安排已经由一场训练满足，不能修改计划；如需更正请到训练记录里修改' };
    }
  }

  let updated: PlannedOccurrence;
  switch (command.kind) {
    case 'excuse':
      updated = {
        ...target,
        disposition: 'excused',
        dispositionReason: command.reason,
        disposedAt: recordedAt,
      };
      break;
    case 'cancel':
      updated = {
        ...target,
        disposition: 'cancelled',
        dispositionReason: command.reason,
        disposedAt: recordedAt,
      };
      break;
    case 'restore': {
      if (target.cancelledByTemplateSwitch) {
        return { occurrences, goals, error: '换模板取消的旧安排不能直接恢复；请切换回原模板或重新安排' };
      }
      if (options.currentPlanVersionId !== undefined && target.planVersionId !== options.currentPlanVersionId) {
        return { occurrences, goals, error: '这项安排属于旧模板，不能直接恢复；请切换回原模板或重新安排' };
      }
      const startedIds = new Set(
        sessions
          .filter((s) => !s.deletedAt && s.occurrenceId &&
            (s.status === 'active' || s.status === 'paused' || s.status === 'completed'))
          .map((s) => s.occurrenceId),
      );
      const conflict = occurrences.some((o) =>
        o.id !== target.id &&
        o.disposition === 'scheduled' &&
        o.scheduledDate === target.scheduledDate &&
        startedIds.has(o.id),
      );
      if (conflict) {
        return { occurrences, goals, error: '这一天已有开始或完成的安排，不能再恢复这一项' };
      }
      updated = {
        ...target,
        disposition: 'scheduled',
        dispositionReason: undefined,
        disposedAt: recordedAt,
      };
      break;
    }
    case 'postpone': {
      if (!inWeek(command.date, target.weekStart)) {
        return { occurrences, goals, error: '只能顺延到同一周内；跨周请用豁免或保留未完成' };
      }
      updated = { ...target, scheduledDate: command.date };
      break;
    }
    default:
      return { occurrences, goals, error: '未知操作' };
  }

  // 已经由用户明确操作的项目不再归自动切换恢复。
  delete updated.cancelledByTemplateSwitch;
  const nextOcc = occurrences.map((o) => (o.id === target.id ? updated : o));

  const nextGoals = goals.map((g) => {
    if (g.weekStart !== target.weekStart) return g;
    const A = nextOcc.filter((o) => o.weekStart === g.weekStart && o.disposition === 'scheduled').length;

    /*
     * 重算存储的 minimumTarget。
     *
     * 要区分两种"K 小于 N"的原因，处理方式不同：
     *
     *  a) 用户主动调低（经 changeMinimumTarget，最近一次调整的 reason 不是"计划调整"）
     *     —— 这是用户的明确意愿，恢复项目不应把它推回去。
     *
     *  b) 系统因 A 变小而压缩（豁免/取消触发，reason 以"计划调整"开头）
     *     —— 这只是可执行项变少后的临时收缩，恢复后应当回升。
     *
     * 原实现一律用 Math.min，只能降不能升：用户豁免一次后目标永久卡在低值，
     * 违反 09 号规范 L50"恢复 → A/K 重算"。
     */
    const lastAdj = g.adjustments[g.adjustments.length - 1];
    const loweredBySystem = lastAdj ? /^计划调整/.test(lastAdj.reason) : false;
    const ceiling = Math.min(g.originalPlannedCount, A);
    const target2 = loweredBySystem
      ? Math.max(g.minimumTarget, Math.min(intendedMinimumTarget(g), ceiling))
      : g.minimumTarget;
    const clamped = Math.min(target2, A);

    if (clamped === g.minimumTarget) return g;
    return {
      ...g,
      minimumTarget: clamped,
      adjustments: [
        ...g.adjustments,
        {
          id: options.idFactory('adj'),
          beforeOccurrenceIds: occurrences
            .filter((o) => o.weekStart === g.weekStart && o.disposition === 'scheduled')
            .map((o) => o.id),
          afterOccurrenceIds: nextOcc
            .filter((o) => o.weekStart === g.weekStart && o.disposition === 'scheduled')
            .map((o) => o.id),
          beforeMinimum: g.minimumTarget,
          afterMinimum: clamped,
          reason: `计划调整：${command.kind}`,
          recordedAt,
        },
      ],
    };
  });

  return { occurrences: nextOcc, goals: nextGoals };
}

export interface TargetChangeResult {
  goals: WeekGoal[];
  error?: string;
}

/** 用户主动调整最低目标，必须记原因。 */
export function changeMinimumTarget(options: {
  goals: WeekGoal[];
  occurrences: PlannedOccurrence[];
  weekStart: string;
  next: number;
  reason: string;
  recordedAt: string;
  idFactory: (prefix: string) => string;
}): TargetChangeResult {
  const { goals, occurrences, weekStart, next, reason, recordedAt, idFactory } = options;
  const idx = goals.findIndex((g) => g.weekStart === weekStart);
  if (idx < 0) return { goals, error: '这一周还没有目标' };
  const goal = goals[idx]!;
  const check = canSetMinimumTarget(goal, occurrences, next);
  if (!check.ok) return { goals, error: check.reason };

  const weekOcc = occurrences.filter((o) => o.weekStart === weekStart);
  const updated: WeekGoal = {
    ...goal,
    minimumTarget: next,
    adjustments: [
      ...goal.adjustments,
      {
        id: idFactory('adj'),
        beforeOccurrenceIds: weekOcc.filter((o) => o.disposition === 'scheduled').map((o) => o.id),
        afterOccurrenceIds: weekOcc.filter((o) => o.disposition === 'scheduled').map((o) => o.id),
        beforeMinimum: goal.minimumTarget,
        afterMinimum: next,
        reason,
        recordedAt,
      },
    ],
  };
  return { goals: goals.map((g, i) => (i === idx ? updated : g)) };
}

/** 找到某周仍未满足的项目，用于训练结束时手动匹配。 */
export function openOccurrencesForWeek(
  occurrences: PlannedOccurrence[],
  weekStart: string,
  satisfiedIds: string[],
): PlannedOccurrence[] {
  const done = new Set(satisfiedIds);
  return occurrences.filter(
    (o) => o.weekStart === weekStart && o.disposition === 'scheduled' && !done.has(o.id),
  );
}

export function todayString(now: Date = new Date()): string {
  return businessDate(now);
}
