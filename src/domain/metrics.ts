/** 判定与统计：纯函数，不依赖 DOM、存储与真实时钟。 */

import type { Session, SessionExercise, SetRecord } from './types';
import { lookupExercise } from '../content/exercises';
import { volumeEligible } from './tracking';

export const EPSILON = 1e-9;

export function isWorkingSet(set: SetRecord): boolean {
  return set.kind !== 'warmup' && set.status === 'completed';
}

/** 预先排除的工作组不是未完成的任务。手动跳过、没有来源的旧记录仍计入计划。 */
export function isPlanSkip(set: SetRecord): boolean {
  return set.kind !== 'warmup' && set.status === 'skipped' && set.skippedByPlan === true;
}

export function completedWorkingSets(session: Session): number {
  let count = 0;
  for (const ex of session.exercises) {
    for (const set of ex.sets) if (isWorkingSet(set)) count += 1;
  }
  return count;
}

export function isEmptySession(session: Session): boolean {
  return session.exercises.every((ex) => ex.sets.every((s) => s.status !== 'completed'));
}

/** 热身组和训练备注也是实录；只允许丢弃没有这些内容的开练草稿。 */
export function hasSessionRecords(session: Session): boolean {
  return !isEmptySession(session) || Boolean(session.note?.trim());
}

/** 只判断是否存在时，找到第一个工作组即可，不必统计整场。 */
function containsWorkingSet(session: Session): boolean {
  return session.exercises.some((ex) => ex.sets.some(isWorkingSet));
}

/**
 * 这场训练算不算"练过"。
 *
 * 全项目唯一口径。之前有两套：
 * - metrics 这套只认"至少完成一个工作组"；
 * - week 那套额外认"自报补录"（用户只勾了"练过"，没有逐组数据）。
 * 于是同一条补录：周统计算 1 场、周报算 0 次、历史列表里根本看不到。
 *
 * 自报补录确实"练过"，必须计入次数与天数；
 * 它没有工作组，所以容量与 PR 天然为 0（不需要另开分支）。
 */
export function isValidCompleted(session: Session): boolean {
  if (session.deletedAt) return false;
  if (session.status !== 'completed') return false;
  if (session.completionBasis === 'selfReported' || session.completionBasis === 'legacyReported') {
    return true;
  }
  return containsWorkingSet(session);
}

/**
 * 有逐组数据、可以参与容量与 PR 计算的场次。
 * 自报补录没有组，所以这里为 false —— 分享卡、PR、容量都该用它。
 */
export function hasWorkingSets(session: Session): boolean {
  return !session.deletedAt && session.status === 'completed' && containsWorkingSet(session);
}

/** 容量与力量 PR 共用负荷约定。缺少定义的历史动作沿用原有外部负荷口径。 */
export function tracksExternalLoad(exerciseId: string): boolean {
  const def = lookupExercise(exerciseId);
  return !def || (def.mode === 'load_reps' && volumeEligible(def.load));
}

/**
 * 总外部容量：只对"外部负荷可定义"的模式计算（11:55）。
 * 自重、纯次数、计时、距离类不并入，否则数值没有可比意义。
 */
export function sessionVolumeGrams(session: Session): number {
  let total = 0;
  for (const ex of session.exercises) {
    if (!tracksExternalLoad(ex.exerciseId)) continue;
    for (const set of ex.sets) {
      if (!isWorkingSet(set) || set.loadGrams === null || set.reps === null) continue;
      total += set.loadGrams * set.reps;
    }
  }
  return total;
}

export function totalReps(session: Session): number {
  let total = 0;
  for (const ex of session.exercises) {
    for (const set of ex.sets) {
      if (isWorkingSet(set) && set.reps !== null) total += set.reps;
    }
  }
  return total;
}

export function plannedSetCount(session: Session): number {
  return session.exercises.reduce(
    (sum, ex) => sum + Math.max(0, ex.targetSets - ex.sets.filter(isPlanSkip).length),
    0,
  );
}

export function completedSetCount(session: Session): number {
  return session.exercises.reduce(
    (sum, ex) => sum + ex.sets.filter((s) => s.status === 'completed').length,
    0,
  );
}

/** 训练次数、训练天数、周目标完成数：三者口径不同，不合并。 */
export function trainingCount(sessions: Session[]): number {
  return sessions.filter(isValidCompleted).length;
}

export function trainingDays(sessions: Session[]): number {
  const days = new Set<string>();
  for (const s of sessions) if (isValidCompleted(s)) days.add(s.businessDate);
  return days.size;
}

export function sessionsOn(sessions: Session[], date: string): Session[] {
  return sessions.filter((s) => s.businessDate === date);
}

/** 默认按输入顺序。恢复训练时优先今日，跨天则保留原业务日期，选最近未结束的场次。 */
export function activeSession(sessions: readonly Session[], today?: string): Session | null {
  let current: Session | null = null;
  let other: Session | null = null;
  for (const s of sessions) {
    if (s.deletedAt || (s.status !== 'active' && s.status !== 'paused')) continue;
    if (today === undefined) return s;
    if (s.businessDate === today) {
      if (!current || s.startedAt > current.startedAt) current = s;
    } else if (!other || s.startedAt > other.startedAt) other = s;
  }
  return current ?? other;
}

/** e1RM：Epley，仅适用于 1–10 次外部负荷工作组。 */
export function e1rm(loadGrams: number, reps: number): number | null {
  if (!Number.isFinite(reps) || reps < 1 || reps > 10) return null;
  if (!Number.isFinite(loadGrams) || loadGrams <= 0) return null;
  return loadGrams * (1 + reps / 30);
}

export interface ExerciseBest {
  loadGrams: number;
  reps: number;
  date: string;
}

/** 某动作的历史最佳工作组，比较键为动作 ID + 负荷约定。 */
export function bestSet(sessions: Session[], exerciseId: string): ExerciseBest | null {
  let best: ExerciseBest | null = null;
  // 力量 PR 只对负重类有意义；计时/距离/自重另走各自趋势
  if (!tracksExternalLoad(exerciseId)) return null;
  for (const session of sessions) {
    if (!isValidCompleted(session)) continue;
    for (const ex of session.exercises) {
      if (ex.exerciseId !== exerciseId) continue;
      for (const set of ex.sets) {
        if (!isWorkingSet(set) || set.loadGrams === null || set.reps === null) continue;
        if (!best || set.loadGrams > best.loadGrams) {
          best = { loadGrams: set.loadGrams, reps: set.reps, date: session.businessDate };
        }
      }
    }
  }
  return best;
}

/**
 * 一次扫完本次训练需要的动作。只为每个动作保留最近的一条记录，最后才取工作组。
 * 不假定历史按时间排序；同一时刻（含同场重复动作）保留首条，与单动作预填一致。
 */
export function lastExerciseSetsById(
  sessions: readonly Session[],
  exerciseIds: readonly string[],
  excludeSessionId: string | null,
): Map<string, SetRecord[]> {
  const wanted = new Set(exerciseIds);
  const latest = new Map<string, { startedAt: string; sets: SetRecord[] }>();
  for (const session of sessions) {
    if (session.id === excludeSessionId || !isValidCompleted(session)) continue;
    for (const ex of session.exercises) {
      const id = ex.exerciseId;
      if (!wanted.has(id)) continue;
      const previous = latest.get(id);
      if (!previous || session.startedAt > previous.startedAt) {
        latest.set(id, { startedAt: session.startedAt, sets: ex.sets });
      }
    }
  }
  const result = new Map<string, SetRecord[]>();
  for (const [id, entry] of latest) result.set(id, entry.sets.filter(isWorkingSet));
  return result;
}

/** 最近一次可比记录的该动作数据，用于训练现场预填。 */
export function lastExerciseSets(
  sessions: readonly Session[],
  exerciseId: string,
  excludeSessionId: string | null,
): SetRecord[] {
  return lastExerciseSetsById(sessions, [exerciseId], excludeSessionId).get(exerciseId) ?? [];
}

/**
 * 注意：周完成数只由 domain/week.ts 的 computeWeek 定义（被唯一满足的项目数）。
 * 这里曾有 weekCompletion 按会话计数，与 09 号口径冲突，已删除以免出现第二个数据源。
 */

export function streakWeeks(weekEnds: Array<{ start: string; achieved: boolean; hasGoal: boolean }>): number {
  let streak = 0;
  for (const week of weekEnds) {
    if (!week.hasGoal) continue;
    if (week.achieved) streak += 1;
    else streak = 0;
  }
  return streak;
}

export function estimatedRest(secondsLeft: number): boolean {
  return secondsLeft > 0;
}

export function createSet(
  id: string,
  kind: SetRecord['kind'],
  loadGrams: number | null,
  reps: number | null,
): SetRecord {
  return {
    id,
    kind,
    status: 'planned',
    loadGrams,
    reps,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: null,
  };
}

export function createSessionExercise(
  id: string,
  exerciseId: string,
  order: number,
  targetSets: number,
  repMin: number,
  repMax: number,
  restSeconds: number,
  incrementGrams: number,
): SessionExercise {
  return {
    id,
    exerciseId,
    order,
    targetSets,
    repMin,
    repMax,
    restSeconds,
    incrementGrams,
    sets: [],
  };
}


