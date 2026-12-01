/**
 * 自定义动作：稳定 ID、可选记录方式、不得与内置库撞号。
 *
 * 基线（docs/00-v1-baseline.md）：记录方式创建后不可直接改；
 * 已有历史时若要换模式，应新建一个动作，而不是改旧条目。
 */
import { EXERCISE_BY_ID } from '../content/exercises';
import type { Exercise } from '../content/types';
import type { LoadConvention, MuscleGroup, TrackingMode } from './types';
import { applyCueFields } from './exercise-cues';

export const CUSTOM_EXERCISE_PREFIX = 'custom-ex-';

export const TRACKING_MODE_OPTIONS: Array<{ id: TrackingMode; label: string; hint: string }> = [
  { id: 'load_reps', label: '重量 × 次数', hint: '杠铃、哑铃、器械' },
  { id: 'reps', label: '自重次数', hint: '引体、俯卧撑' },
  { id: 'duration', label: '计时', hint: '平板支撑' },
  { id: 'distance_duration', label: '距离 + 时长', hint: '跑步机、划船机' },
];

const MODES = new Set<TrackingMode>(TRACKING_MODE_OPTIONS.map((o) => o.id));
const GROUPS = new Set<MuscleGroup>([
  'chest', 'back', 'legs', 'glutes', 'shoulders', 'arms', 'core', 'cardio',
]);

export function isCustomExerciseId(id: string): boolean {
  return id.startsWith(CUSTOM_EXERCISE_PREFIX);
}

export function isTrackingMode(value: string): value is TrackingMode {
  return MODES.has(value as TrackingMode);
}

export function isMuscleGroup(value: string): value is MuscleGroup {
  return GROUPS.has(value as MuscleGroup);
}

export function defaultLoadForMode(mode: TrackingMode): LoadConvention {
  return mode === 'reps' ? 'bodyweight' : 'totalExternal';
}

export function allocateCustomExerciseId(now = Date.now(), rand = Math.random): string {
  return `${CUSTOM_EXERCISE_PREFIX}${now.toString(36)}${rand().toString(36).slice(2, 8)}`;
}

export interface CustomExerciseDraft {
  id?: string;
  name: string;
  mode: TrackingMode;
  group?: MuscleGroup;
  equipment?: string;
  cues?: string[];
  mistakes?: string[];
  breathing?: string;
}

export type CustomExerciseResult =
  | { ok: true; exercise: Exercise }
  | { ok: false; error: string };

/**
 * 规范化一条自定义动作。
 *
 * - 新建：分配 custom-ex- 前缀 ID，拒绝与内置库撞号
 * - 编辑：必须带着已有条目；记录方式保持不变
 */
export function normalizeCustomExercise(
  draft: CustomExerciseDraft,
  options: { existing?: Exercise } = {},
): CustomExerciseResult {
  const name = draft.name.trim();
  if (!name) return { ok: false, error: '请填写动作名称' };
  if (name.length > 40) return { ok: false, error: '名称不要超过 40 个字' };
  if (!isTrackingMode(draft.mode)) return { ok: false, error: '请选择记录方式' };
  const group = draft.group ?? 'core';
  if (!isMuscleGroup(group)) return { ok: false, error: '请选择肌群' };
  const equipment = (draft.equipment ?? '').trim() || '自定义';

  if (options.existing) {
    if (!isCustomExerciseId(options.existing.id) || EXERCISE_BY_ID.has(options.existing.id)) {
      return { ok: false, error: '只能编辑自己创建的动作' };
    }
    if (draft.mode !== options.existing.mode) {
      return { ok: false, error: '记录方式创建后不能改，需要新建动作' };
    }
    return {
      ok: true,
      exercise: applyCueFields<Exercise>(
        {
          ...options.existing,
          name,
          group,
          equipment,
          mode: options.existing.mode,
          load: options.existing.load,
        },
        draft,
      ),
    };
  }

  if (draft.id) {
    if (!isCustomExerciseId(draft.id) || EXERCISE_BY_ID.has(draft.id)) {
      return { ok: false, error: '不能使用内置动作的编号' };
    }
  }

  const id = draft.id ?? allocateCustomExerciseId();
  if (EXERCISE_BY_ID.has(id)) return { ok: false, error: '不能使用内置动作的编号' };

  return {
    ok: true,
    exercise: applyCueFields<Exercise>(
      {
        id,
        name,
        group,
        equipment,
        mode: draft.mode,
        load: defaultLoadForMode(draft.mode),
      },
      draft,
    ),
  };
}
