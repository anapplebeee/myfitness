/** 训练现场个人纪录：纯函数，不依赖 DOM、存储与真实时钟。 */

import { EXERCISE_BY_ID } from '../content/exercises';
import { formatLoad } from './units';
import { e1rm, hasWorkingSets, isWorkingSet } from './metrics';
import { volumeEligible } from './tracking';
import type { Session, SetRecord } from './types';

export type PersonalRecordKind = 'load' | 'reps' | 'e1rm';

export interface PersonalRecord {
  kind: PersonalRecordKind;
  loadGrams: number;
  reps: number;
  e1rmGrams?: number;
}

/** 估算公式说明：提示与动作详情共用。 */
export const EPLEY_FORMULA_TEXT = 'Epley：重量 × (1 + 次数 / 30)，仅 1–10 次外部负荷';

/** 估算 1RM 至少提升 0.5% 或 250g，避免浮点噪声被当成 PR。 */
export const E1RM_IMPROVEMENT_MIN_RATIO = 0.005;
export const E1RM_IMPROVEMENT_MIN_GRAMS = 250;

export function isStrengthComparable(exerciseId: string): boolean {
  const def = EXERCISE_BY_ID.get(exerciseId);
  if (!def) return true;
  return def.mode === 'load_reps' && volumeEligible(def.load);
}

function setE1rm(set: SetRecord): number | null {
  if (set.loadGrams === null || set.reps === null) return null;
  return e1rm(set.loadGrams, set.reps);
}

/**
 * 可参与比较的历史工作组。
 *
 * 来源：
 * - 已完成且有工作组的场次（排除自报/旧补录、已删除）
 * - 当前场次里、刚完成这一组之外的其他工作组
 *   （hasWorkingSets 要求 status === 'completed'，进行中的场次必须单独计入）
 */
export function comparableWorkingSets(
  sessions: Session[],
  exerciseId: string,
  currentSessionId: string,
  completedSetId: string,
): SetRecord[] {
  const out: SetRecord[] = [];
  for (const session of sessions) {
    if (session.deletedAt) continue;
    if (session.completionBasis === 'selfReported' || session.completionBasis === 'legacyReported') {
      continue;
    }
    const isCurrent = session.id === currentSessionId;
    if (!isCurrent && !hasWorkingSets(session)) continue;
    for (const ex of session.exercises) {
      if (ex.exerciseId !== exerciseId) continue;
      for (const set of ex.sets) {
        if (isCurrent && set.id === completedSetId) continue;
        if (!isWorkingSet(set)) continue;
        out.push(set);
      }
    }
  }
  return out;
}

function findCompletedSet(
  sessions: Session[],
  currentSessionId: string,
  exerciseId: string,
  completedSetId: string,
): { session: Session; set: SetRecord } | null {
  const session = sessions.find((s) => s.id === currentSessionId) ?? null;
  if (!session) return null;
  for (const ex of session.exercises) {
    if (ex.exerciseId !== exerciseId) continue;
    const set = ex.sets.find((s) => s.id === completedSetId);
    if (set) return { session, set };
  }
  return null;
}

/**
 * 刚完成一组后，是否刷新了该动作的个人纪录。
 *
 * 优先级：最大负荷 > 同负荷次数 > 估算 1RM。
 * 没有可比历史（首次 / 单组波动）不出 PR。
 */
export function evaluatePersonalRecord(input: {
  sessions: Session[];
  currentSessionId: string;
  completedSetId: string;
  exerciseId: string;
}): PersonalRecord | null {
  if (!isStrengthComparable(input.exerciseId)) return null;

  const found = findCompletedSet(
    input.sessions,
    input.currentSessionId,
    input.exerciseId,
    input.completedSetId,
  );
  if (!found) return null;
  const { session, set } = found;
  if (session.deletedAt) return null;
  if (session.completionBasis === 'selfReported' || session.completionBasis === 'legacyReported') {
    return null;
  }
  if (!isWorkingSet(set) || set.loadGrams === null || set.reps === null) return null;

  const history = comparableWorkingSets(
    input.sessions,
    input.exerciseId,
    input.currentSessionId,
    input.completedSetId,
  );
  const comparable = history.filter((s) => s.loadGrams !== null && s.reps !== null);
  if (!comparable.length) return null;

  const loadGrams = set.loadGrams;
  const reps = set.reps;
  const histMaxLoad = Math.max(...comparable.map((s) => s.loadGrams as number));
  if (loadGrams > histMaxLoad) {
    return { kind: 'load', loadGrams, reps };
  }

  const sameLoadReps = comparable
    .filter((s) => s.loadGrams === loadGrams)
    .map((s) => s.reps as number);
  if (sameLoadReps.length && reps > Math.max(...sameLoadReps)) {
    return { kind: 'reps', loadGrams, reps };
  }

  const newE1rm = setE1rm(set);
  const histE1rms = comparable.map(setE1rm).filter((v): v is number => v !== null);
  if (newE1rm !== null && histE1rms.length) {
    const bestHist = Math.max(...histE1rms);
    const delta = newE1rm - bestHist;
    const threshold = Math.max(bestHist * E1RM_IMPROVEMENT_MIN_RATIO, E1RM_IMPROVEMENT_MIN_GRAMS);
    if (delta >= threshold) {
      return { kind: 'e1rm', loadGrams, reps, e1rmGrams: newE1rm };
    }
  }

  return null;
}

export function formatPersonalRecordToast(pr: PersonalRecord, unit: 'kg' | 'lb'): string {
  if (pr.kind === 'load') return `新的最大负荷：${formatLoad(pr.loadGrams, unit)}`;
  if (pr.kind === 'reps') return `同负荷新纪录：${formatLoad(pr.loadGrams, unit)} × ${pr.reps} 次`;
  const e1 = pr.e1rmGrams ?? 0;
  return `估算 1RM 新高：${formatLoad(e1, unit)} · ${EPLEY_FORMULA_TEXT}`;
}
