import { afterEach, describe, expect, it } from 'vitest';
import {
  exerciseName,
  lookupExercise,
  mergeExercises,
  syncCustomExercises,
} from '../content/exercises';
import type { Exercise } from '../content/types';
import {
  allocateCustomExerciseId,
  defaultLoadForMode,
  isCustomExerciseId,
  normalizeCustomExercise,
} from './custom-exercises';

const squatLike: Exercise = {
  id: 'custom-ex-landmine',
  name: '地雷杆深蹲',
  group: 'legs',
  equipment: '杆铃',
  mode: 'load_reps',
  load: 'totalExternal',
};

afterEach(() => {
  syncCustomExercises([]);
});

describe('normalizeCustomExercise', () => {
  it('新建时分配 custom-ex- 前缀，并带上所选记录方式', () => {
    const result = normalizeCustomExercise({ name: '  地雷杆深蹲  ', mode: 'load_reps', group: 'legs' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(isCustomExerciseId(result.exercise.id)).toBe(true);
    expect(result.exercise.name).toBe('地雷杆深蹲');
    expect(result.exercise.mode).toBe('load_reps');
    expect(result.exercise.load).toBe('totalExternal');
    expect(result.exercise.equipment).toBe('自定义');
  });

  it('自重次数默认负荷约定是 bodyweight，与引体/俯卧撑一致', () => {
    const result = normalizeCustomExercise({ name: '反向划船', mode: 'reps', group: 'back' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exercise.mode).toBe('reps');
    expect(result.exercise.load).toBe(defaultLoadForMode('reps'));
    expect(result.exercise.load).toBe('bodyweight');
  });

  it('计时和距离使用应用已有的模式，不另造一套', () => {
    const hold = normalizeCustomExercise({ name: '侧平板', mode: 'duration', group: 'core' });
    const run = normalizeCustomExercise({ name: '户外跑步', mode: 'distance_duration', group: 'cardio' });
    expect(hold.ok && hold.exercise.mode).toBe('duration');
    expect(run.ok && run.exercise.mode).toBe('distance_duration');
  });

  it('名称为空时拒绝', () => {
    const result = normalizeCustomExercise({ name: '   ', mode: 'load_reps' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('名称');
  });

  it('不能用内置动作 ID 创建', () => {
    const result = normalizeCustomExercise({ id: 'bb-squat', name: '假深蹲', mode: 'load_reps' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('内置');
  });

  it('编辑时不能改记录方式，只能改名称和肌群', () => {
    const created = normalizeCustomExercise({ name: '侧平板', mode: 'duration', group: 'core' });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const changed = normalizeCustomExercise(
      { id: created.exercise.id, name: '侧平板支撑', mode: 'load_reps', group: 'core' },
      { existing: created.exercise },
    );
    expect(changed.ok).toBe(false);
    if (changed.ok) return;
    expect(changed.error).toContain('记录方式');

    const renamed = normalizeCustomExercise(
      { id: created.exercise.id, name: '侧平板支撑', mode: 'duration', group: 'core' },
      { existing: created.exercise },
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.exercise.mode).toBe('duration');
    expect(renamed.exercise.name).toBe('侧平板支撑');
    expect(renamed.exercise.id).toBe(created.exercise.id);
  });
});

describe('lookup 与名称', () => {
  it('同步后能按名字找到自定义动作，而不再显示占位「自定义动作」', () => {
    syncCustomExercises([squatLike]);
    expect(lookupExercise('custom-ex-landmine')?.name).toBe('地雷杆深蹲');
    expect(exerciseName('custom-ex-landmine')).toBe('地雷杆深蹲');
    expect(exerciseName('unknown-id')).toBe('自定义动作');
  });

  it('与内置 ID 冲突时以内置为准，自定义条目不会进入合并列表', () => {
    const collision: Exercise = { ...squatLike, id: 'bb-squat', name: '假深蹲' };
    syncCustomExercises([collision, squatLike]);
    expect(lookupExercise('bb-squat')?.name).toBe('杠铃深蹲');
    expect(mergeExercises().some((e) => e.name === '假深蹲')).toBe(false);
    expect(mergeExercises().some((e) => e.id === 'custom-ex-landmine')).toBe(true);
    expect(mergeExercises()[0]?.id).toBe('custom-ex-landmine');
  });

  it('分配的 ID 带稳定前缀且互不相同', () => {
    const a = allocateCustomExerciseId(1, () => 0.1);
    const b = allocateCustomExerciseId(2, () => 0.2);
    expect(isCustomExerciseId(a)).toBe(true);
    expect(a).not.toBe(b);
  });
});

describe('要领字段', () => {
  it('姿势要点、常见错误和呼吸会写入自定义动作', () => {
    const result = normalizeCustomExercise({
      name: '高脚杯深蹲练习',
      mode: 'load_reps',
      group: 'legs',
      cues: ['  背保持中立  ', '', '膝与脚尖同向'],
      mistakes: ['膝内扣'],
      breathing: '  下蹲吸气、起来呼气  ',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exercise.cues).toEqual(['背保持中立', '膝与脚尖同向']);
    expect(result.exercise.mistakes).toEqual(['膝内扣']);
    expect(result.exercise.breathing).toBe('下蹲吸气、起来呼气');
  });
});
