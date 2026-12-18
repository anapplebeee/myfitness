import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEMPLATE_BY_ID } from '../content/exercises';
import type { Session, SessionExercise, SetRecord } from '../domain/types';
import { state } from './runtime';
import { sessionSlice } from './sessionSlice';

const originalSessions = state.sessions;
const originalTemplates = state.customTemplates;
const originalActive = state.activeTemplateId;

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
});

afterEach(() => {
  state.sessions = [...originalSessions];
  state.customTemplates = [...originalTemplates];
  state.activeTemplateId = originalActive;
  vi.unstubAllGlobals();
});

function set(partial: Partial<SetRecord> & { id: string }): SetRecord {
  return {
    kind: 'work',
    status: 'planned',
    loadGrams: null,
    reps: null,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: null,
    ...partial,
  };
}

function exercise(partial: Partial<SessionExercise> & { id: string; exerciseId: string }): SessionExercise {
  return {
    order: 0,
    targetSets: 3,
    repMin: 5,
    repMax: 8,
    restSeconds: 180,
    incrementGrams: 2500,
    sets: [],
    ...partial,
  };
}

function session(exercises: SessionExercise[]): Session {
  return {
    id: 's_swap',
    templateId: 'upper-lower-4',
    dayId: 'ul-lower-1',
    title: '下肢 A',
    status: 'active',
    startedAt: '2026-11-27T10:00:00.000Z',
    endedAt: null,
    businessDate: '2026-11-27',
    restEndsAt: null,
    note: '',
    exercises,
  };
}

describe('replaceExerciseInSession', () => {
  it('保留已完成组在原动作上，未录旧组标为跳过，等价新动作带原计划次数但不继承旧动作的负荷', () => {
    const current = session([
      exercise({
        id: 'se_squat',
        exerciseId: 'bb-squat',
        targetSets: 3,
        sets: [
          set({
            id: 'done',
            status: 'completed',
            loadGrams: 80000,
            reps: 5,
            completedAt: '2026-11-27T10:05:00.000Z',
          }),
          set({ id: 'planned', loadGrams: 80000, reps: 5 }),
          set({ id: 'skipped', status: 'skipped', loadGrams: 82500, reps: 5 }),
        ],
      }),
      exercise({
        id: 'se_rdl',
        exerciseId: 'rdl',
        order: 1,
        sets: [set({ id: 'rdl1' })],
      }),
    ]);
    state.sessions = [current];
    const templateBefore = JSON.stringify(TEMPLATE_BY_ID.get('upper-lower-4'));
    const customBefore = JSON.stringify(state.customTemplates);

    sessionSlice.replaceExerciseInSession('s_swap', 'bb-squat', 'goblet-squat');

    const stored = state.sessions.find((s) => s.id === 's_swap');
    expect(stored).toBeTruthy();
    expect(stored!.templateId).toBe('upper-lower-4');
    expect(stored!.exercises.map((ex) => ex.exerciseId)).toEqual(['bb-squat', 'goblet-squat', 'rdl']);
    expect(stored!.exercises.map((ex) => ex.order)).toEqual([0, 1, 2]);

    const oldSquat = stored!.exercises[0]!;
    expect(oldSquat.id).toBe('se_squat');
    expect(oldSquat.sets).toEqual([
      expect.objectContaining({
        id: 'done',
        status: 'completed',
        loadGrams: 80000,
        reps: 5,
      }),
      expect.objectContaining({ id: 'planned', status: 'skipped' }),
      expect.objectContaining({ id: 'skipped', status: 'skipped', loadGrams: 82500 }),
    ]);

    const next = stored!.exercises[1]!;
    expect(next.exerciseId).toBe('goblet-squat');
    expect(next.id).not.toBe('se_squat');
    expect(next.targetSets).toBe(3);
    expect(next.sets).toHaveLength(3);
    expect(next.sets.every((item) => item.status === 'planned')).toBe(true);
    expect(next.sets.map(({ loadGrams, reps, completedAt }) => ({ loadGrams, reps, completedAt })))
      .toEqual(Array.from({ length: 3 }, () => ({ loadGrams: null, reps: oldSquat.repMin, completedAt: null })));

    expect(stored!.exercises[2]!.id).toBe('se_rdl');
    expect(TEMPLATE_BY_ID.get('upper-lower-4') && JSON.stringify(TEMPLATE_BY_ID.get('upper-lower-4'))).toBe(
      templateBefore,
    );
    expect(JSON.stringify(state.customTemplates)).toBe(customBefore);
    expect(state.activeTemplateId).toBe(originalActive);
  });

  it('找不到场次或动作时不改状态', () => {
    const current = session([
      exercise({
        id: 'se_squat',
        exerciseId: 'bb-squat',
        sets: [set({ id: 'done', status: 'completed', loadGrams: 80000, reps: 5 })],
      }),
    ]);
    state.sessions = [current];
    const before = JSON.stringify(state.sessions);

    sessionSlice.replaceExerciseInSession('missing', 'bb-squat', 'goblet-squat');
    sessionSlice.replaceExerciseInSession('s_swap', 'missing-ex', 'goblet-squat');

    expect(JSON.stringify(state.sessions)).toBe(before);
  });
});
