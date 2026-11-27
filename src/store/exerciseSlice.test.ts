import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exerciseName, lookupExercise, syncCustomExercises } from '../content/exercises';
import { exerciseSlice } from './exerciseSlice';
import { sessionSlice } from './sessionSlice';
import { state } from './runtime';


beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
});

const originalExercises = state.customExercises;
const originalSessions = state.sessions;

afterEach(() => {
  state.customExercises = originalExercises ? [...originalExercises] : [];
  state.sessions = [...originalSessions];
  syncCustomExercises(state.customExercises);
  vi.unstubAllGlobals();
});

describe('自定义动作 store', () => {
  it('创建后可持久在本机状态，并能加入一场训练', () => {
    state.customExercises = [];
    state.sessions = [];
    syncCustomExercises([]);

    const created = exerciseSlice.addCustomExercise({
      name: '地雷杆深蹲',
      mode: 'load_reps',
      group: 'legs',
      equipment: '杠铃',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(state.customExercises?.some((e) => e.id === created.exercise.id)).toBe(true);
    expect(lookupExercise(created.exercise.id)?.mode).toBe('load_reps');
    expect(exerciseName(created.exercise.id)).toBe('地雷杆深蹲');

    const session = sessionSlice.createSession({
      id: 's_custom_ex_test',
      templateId: null,
      dayId: null,
      title: '空白训练',
      status: 'active',
      startedAt: '2026-11-27T10:00:00.000Z',
      endedAt: null,
      businessDate: '2026-11-27',
      restEndsAt: null,
      note: '',
      exercises: [],
    });
    expect(session).toBeTruthy();
    sessionSlice.addExerciseToSession(session.id, {
      id: 'se_test',
      exerciseId: created.exercise.id,
      order: 0,
      targetSets: 3,
      repMin: 8,
      repMax: 12,
      restSeconds: 90,
      incrementGrams: 2500,
      sets: [],
    });
    const stored = state.sessions.find((s) => s.id === session.id);
    expect(stored?.exercises[0]?.exerciseId).toBe(created.exercise.id);
    expect(exerciseName(stored!.exercises[0]!.exerciseId)).toBe('地雷杆深蹲');
  });

  it('拒绝用内置 ID 创建，避免把杠铃深蹲盖掉', () => {
    state.customExercises = [];
    const result = exerciseSlice.addCustomExercise({
      id: 'bb-squat',
      name: '假深蹲',
      mode: 'load_reps',
    });
    expect(result.ok).toBe(false);
    expect(state.customExercises).toEqual([]);
    expect(exerciseName('bb-squat')).toBe('杠铃深蹲');
  });
});
