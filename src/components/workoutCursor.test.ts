import { describe, expect, it } from 'vitest';
import type { Session, SessionExercise, SetRecord, SetStatus } from '../domain/types';
import { workoutCursor } from './workoutCursor';

const set = (status: SetStatus, completedAt: string | null = null, warm = false): SetRecord => ({
  id: 'set', status, completedAt, kind: warm ? 'warmup' : 'work',
  loadGrams: null, reps: null, durationSeconds: null, distanceMeters: null, rpe: null,
});
const ex = (id: string, sets: SetRecord[], supersetId?: string): SessionExercise => ({
  id, exerciseId: id, sets, supersetId, order: 0, targetSets: sets.length,
  repMin: 8, repMax: 10, restSeconds: 60, incrementGrams: 1000,
});
const session = (...exercises: SessionExercise[]): Session => ({
  id: 's', dayId: null, templateId: null, title: '练习', startedAt: '', status: 'active',
  businessDate: '2026-12-16', endedAt: null, restEndsAt: null, note: '', exercises,
});
const ready = set('planned');
const done = set('completed', '2026-12-16T01:00:00.000Z');

describe('恢复训练位置', () => {
  it('空白、所有工作组都已处理时不虚构下一组', () => {
    expect(workoutCursor(session())).toBeNull();
    expect(workoutCursor(session(ex('a', [set('planned', null, true), done, set('skipped')])))).toBeNull();
  });
  it('越过全跳过的动作；热身不占工作组号，也不把人带回去', () => {
    const s = session(ex('a', [set('skipped')]), ex('b', [set('planned', null, true), done, ready]));
    expect(workoutCursor(s)).toEqual({ index: 1, exerciseId: 'b', number: 2 });
  });
  it('接着刚才练到的动作，做完后一圈内仍能找到前面没练的', () => {
    const s = session(ex('a', [ready]), ex('b', [done, ready]));
    expect(workoutCursor(s)?.exerciseId).toBe('b');
    s.exercises[1]!.sets[1] = done;
    expect(workoutCursor(s)?.exerciseId).toBe('a');
  });
  it('超级组先补同轮缺的动作，再开始新一轮', () => {
    const s = session(ex('a', [done, ready], 'pair'), ex('b', [ready, ready], 'pair'));
    expect(workoutCursor(s)).toEqual({ index: 1, exerciseId: 'b', number: 1 });
    s.exercises[1]!.sets[0] = done;
    expect(workoutCursor(s)).toEqual({ index: 0, exerciseId: 'a', number: 2 });
  });
});
