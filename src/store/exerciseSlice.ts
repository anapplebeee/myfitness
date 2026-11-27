/** 自定义动作库：本机创建、编辑与删除。 */
import type { Exercise } from '../content/types';
import { EXERCISE_BY_ID, syncCustomExercises } from '../content/exercises';
import {
  isCustomExerciseId,
  normalizeCustomExercise,
  type CustomExerciseDraft,
  type CustomExerciseResult,
} from '../domain/custom-exercises';
import { state, schedulePersist } from './runtime';

function list(): Exercise[] {
  if (!state.customExercises) state.customExercises = [];
  return state.customExercises;
}

export const exerciseSlice = {
  addCustomExercise(draft: CustomExerciseDraft): CustomExerciseResult {
    const result = normalizeCustomExercise(draft);
    if (!result.ok) return result;
    const items = list();
    if (items.some((e) => e.id === result.exercise.id) || EXERCISE_BY_ID.has(result.exercise.id)) {
      return { ok: false, error: '不能使用内置动作的编号' };
    }
    items.push(result.exercise);
    syncCustomExercises(items);
    schedulePersist();
    return result;
  },

  updateCustomExercise(id: string, draft: CustomExerciseDraft): CustomExerciseResult {
    const items = list();
    const existing = items.find((e) => e.id === id);
    if (!existing) return { ok: false, error: '找不到这个动作' };
    const result = normalizeCustomExercise({ ...draft, id }, { existing });
    if (!result.ok) return result;
    const idx = items.findIndex((e) => e.id === id);
    if (idx >= 0) items.splice(idx, 1, result.exercise);
    syncCustomExercises(items);
    schedulePersist();
    return result;
  },

  removeCustomExercise(id: string): void {
    if (!isCustomExerciseId(id)) return;
    const next = (state.customExercises ?? []).filter((e) => e.id !== id);
    state.customExercises = next;
    syncCustomExercises(next);
    schedulePersist();
  },
};
