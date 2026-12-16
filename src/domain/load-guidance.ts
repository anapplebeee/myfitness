import { lookupExercise } from '../content/exercises';
import type { PlanExercise, Template } from '../content/types';
import { isLegacyReference } from './legacy-reference';
import { isWorkingSet, lastExerciseSetsById, tracksExternalLoad } from './metrics';
import { suggestNextLoad, type LoadSuggestion } from './next-load';
import type { Session, SetRecord } from './types';

type Target = Pick<PlanExercise, 'exerciseId' | 'repMin' | 'repMax' | 'incrementGrams'>;

/** 只对可比较的负荷给建议。未知目标、缺数据、辅助配重和自重动作不推测。 */
export function exerciseLoadGuidance(target: Target, sets: SetRecord[]): LoadSuggestion | null {
  const { exerciseId, repMin, repMax, incrementGrams } = target;
  if (!lookupExercise(exerciseId) || !tracksExternalLoad(exerciseId)
    || ![repMin, repMax, incrementGrams].every(n => Number.isSafeInteger(n) && n > 0)
    || repMin > repMax) return null;
  const work = sets.filter(isWorkingSet);
  if (work.some(s => !Number.isSafeInteger(s.loadGrams) || (s.loadGrams ?? 0) <= 0
    || !Number.isSafeInteger(s.reps) || (s.reps ?? 0) <= 0
    || (s.rpe != null && (!Number.isFinite(s.rpe) || s.rpe < 1 || s.rpe > 10)))) return null;
  const tip = suggestNextLoad({ sets: work, repMin, repMax, incrementGrams });
  if (!tip || !Number.isSafeInteger(tip.grams) || tip.grams <= 0) return null;
  // 多档工作重量不能用一条建议覆盖所有组；保留实际的逐组历史。
  if (work.some(s => s.loadGrams !== work[0]?.loadGrams)) return null;
  return tip;
}

export function guidanceHistory(sessions: readonly Session[]): Session[] {
  return sessions.filter(s => !isLegacyReference(s.id) &&
    s.completionBasis !== 'selfReported' && s.completionBasis !== 'legacyReported');
}

/** 教练页看不到用户下一次会选哪个训练日。若同动作的目标不唯一，留到现场再算。 */
export function coachLoadGuidance(
  template: Template | null, ids: string[], sessions: readonly Session[],
): Array<LoadSuggestion & { exerciseId: string }> {
  if (!template) return [];
  const planned = template.days.filter(day => !day.placeholder && !day.date)
    .flatMap(day => day.exercises).filter(ex => !ex.skip);
  const recent = lastExerciseSetsById(guidanceHistory(sessions), ids, null);
  return ids.flatMap(exerciseId => {
    const matches = planned.filter(ex => ex.exerciseId === exerciseId);
    const target = matches[0];
    if (!target || matches.some(ex => ex.repMin !== target.repMin || ex.repMax !== target.repMax
      || ex.incrementGrams !== target.incrementGrams)) return [];
    const tip = exerciseLoadGuidance(target, recent.get(exerciseId) ?? []);
    return tip ? [{ exerciseId, ...tip }] : [];
  });
}
