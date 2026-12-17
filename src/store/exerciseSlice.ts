/** 自定义动作库：本机创建、编辑与删除。 */
import type { Exercise } from '../content/types';
import { EXERCISE_BY_ID } from '../content/exercises';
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
    schedulePersist();
    return result;
  },

  updateCustomExercise(id: string, draft: CustomExerciseDraft): CustomExerciseResult {
    const items = list();
    const existing = items.find((e) => e.id === id);
    if (!existing || existing.historyOnly) return { ok: false, error: '找不到这个动作' };
    const result = normalizeCustomExercise({ ...draft, id }, { existing });
    if (!result.ok) return result;
    const idx = items.findIndex((e) => e.id === id);
    if (idx >= 0) items.splice(idx, 1, result.exercise);
    schedulePersist();
    return result;
  },

  removeCustomExercise(id: string): string | null {
    const items = state.customExercises ?? [];
    const existing = items.find(e => e.id === id && !e.historyOnly);
    if (!existing || !isCustomExerciseId(id)) return '找不到这个自定义动作';
    if (state.customTemplates.some(t => t.days.some(day => day.exercises.some(ex => ex.exerciseId === id)))) {
      return '训练模板仍在使用这个动作，请先在模板里替换或移除它';
    }
    if (state.goals.some(g => g.kind === 'strength' && g.exerciseId === id)) {
      return '力量目标仍在使用这个动作，请先调整目标';
    }
    let used = false;
    for (const session of state.sessions) {
      if (!session.exercises.some(ex => ex.exerciseId === id)) continue;
      if (!session.deletedAt && (session.status === 'active' || session.status === 'paused')) {
        return '正在进行的训练还在使用这个动作，请先结束训练';
      }
      used = true;
    }

    // 已结束或可恢复的历史依赖计量定义。不要复制原名称、器械名、要领等自由文本。
    if (used) {
      const { group, mode, load, secondaryGroups, implementCount } = existing;
      const archived: Exercise = {
        id, group, mode, load, name: '自定义动作', equipment: '自定义', historyOnly: true,
        ...(secondaryGroups && { secondaryGroups }), ...(implementCount && { implementCount }),
      };
      state.customExercises = items.map(e => e.id === id ? archived : e);
    } else {
      state.customExercises = items.filter(e => e.id !== id);
    }
    // runtime 的同步 watch 同时更新查询索引，避免切片内重复维护第二条同步路径。
    schedulePersist();
    return null;
  },
};
