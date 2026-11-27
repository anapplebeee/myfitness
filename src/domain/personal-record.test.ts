import { describe, expect, it } from 'vitest';
import { e1rm } from './metrics';
import {
  EPLEY_FORMULA_TEXT,
  evaluatePersonalRecord,
  formatPersonalRecordToast,
} from './personal-record';
import type { Session, SessionExercise, SetRecord } from './types';

function set(partial: Partial<SetRecord> & { id: string }): SetRecord {
  return {
    kind: 'work',
    status: 'completed',
    loadGrams: 80000,
    reps: 5,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: '2026-10-01T10:00:00.000Z',
    ...partial,
  };
}

function exercise(partial: Partial<SessionExercise> & { id: string; exerciseId: string }): SessionExercise {
  return {
    order: 0,
    targetSets: 3,
    repMin: 5,
    repMax: 8,
    restSeconds: 120,
    incrementGrams: 2500,
    sets: [],
    ...partial,
  };
}

function session(partial: Partial<Session> & { id: string; businessDate: string }): Session {
  return {
    templateId: null,
    dayId: null,
    title: '训练',
    status: 'completed',
    startedAt: `${partial.businessDate}T10:00:00.000Z`,
    endedAt: `${partial.businessDate}T11:00:00.000Z`,
    restEndsAt: null,
    note: '',
    exercises: [],
    ...partial,
  };
}

const prior = session({
  id: 'hist',
  businessDate: '2026-10-01',
  exercises: [
    exercise({
      id: 'e1',
      exerciseId: 'bb-squat',
      sets: [set({ id: 'h1', loadGrams: 80000, reps: 5 })],
    }),
  ],
});

function evaluate(sessions: Session[], currentSessionId: string, completedSetId: string, exerciseId = 'bb-squat') {
  return evaluatePersonalRecord({ sessions, currentSessionId, completedSetId, exerciseId });
}

describe('完成组即时 PR', () => {
  it('没有可比历史时不出 PR（首次）', () => {
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 80000, reps: 5 })],
        }),
      ],
    });
    expect(evaluate([current], 'cur', 'n1')).toBeNull();
  });

  it('新的最大负荷优先于同负荷次数与 e1RM', () => {
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 90000, reps: 5 })],
        }),
      ],
    });
    const pr = evaluate([prior, current], 'cur', 'n1');
    expect(pr).toEqual({ kind: 'load', loadGrams: 90000, reps: 5 });
    expect(formatPersonalRecordToast(pr!, 'kg')).toBe('新的最大负荷：90 kg');
  });

  it('同负荷更多次数记为次数 PR', () => {
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 80000, reps: 8 })],
        }),
      ],
    });
    const pr = evaluate([prior, current], 'cur', 'n1');
    expect(pr).toEqual({ kind: 'reps', loadGrams: 80000, reps: 8 });
    expect(formatPersonalRecordToast(pr!, 'kg')).toBe('同负荷新纪录：80 kg × 8 次');
  });

  it('负荷与同负荷次数都未破时，达到阈值的 e1RM 记为估算 1RM 新高', () => {
    // 历史 80kg × 5 → e1RM ≈ 93.33kg；本次 75kg × 10 → e1RM = 100kg，负荷更低但估算更高
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 75000, reps: 10 })],
        }),
      ],
    });
    const pr = evaluate([prior, current], 'cur', 'n1');
    expect(pr?.kind).toBe('e1rm');
    expect(pr?.e1rmGrams).toBeCloseTo(e1rm(75000, 10)!, 6);
    expect(formatPersonalRecordToast(pr!, 'kg')).toContain('估算 1RM 新高：');
    expect(formatPersonalRecordToast(pr!, 'kg')).toContain(EPLEY_FORMULA_TEXT);
  });

  it('e1RM 提升不足 0.5% 或 250g 时不出 PR', () => {
    const hist = session({
      id: 'hist2',
      businessDate: '2026-10-01',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'h1', loadGrams: 80000, reps: 5 })],
        }),
      ],
    });
    // 80kg × 5 的 e1RM 约 93333g；再做 80kg × 5 完全相同
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 80000, reps: 5 })],
        }),
      ],
    });
    expect(evaluate([hist, current], 'cur', 'n1')).toBeNull();
  });

  it('超过 10 次不算 e1RM PR', () => {
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 70000, reps: 12 })],
        }),
      ],
    });
    expect(evaluate([prior, current], 'cur', 'n1')).toBeNull();
  });

  it('热身组、跳过组不出 PR，也不进入历史', () => {
    const histWarmupOnly = session({
      id: 'hist-w',
      businessDate: '2026-10-01',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'h1', kind: 'warmup', loadGrams: 100000, reps: 5 })],
        }),
      ],
    });
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [
            set({ id: 'w1', kind: 'warmup', loadGrams: 110000, reps: 5 }),
            set({ id: 'n1', loadGrams: 80000, reps: 5 }),
          ],
        }),
      ],
    });
    expect(evaluate([histWarmupOnly, current], 'cur', 'w1')).toBeNull();
    expect(evaluate([histWarmupOnly, current], 'cur', 'n1')).toBeNull();

    const histSkipped = session({
      id: 'hist-s',
      businessDate: '2026-10-01',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'h1', status: 'skipped', loadGrams: 100000, reps: 8 })],
        }),
      ],
    });
    expect(evaluate([histSkipped, current], 'cur', 'n1')).toBeNull();
  });

  it('已删除场次不参与历史比较', () => {
    const deleted = session({
      id: 'del',
      businessDate: '2026-10-01',
      deletedAt: '2026-10-02T00:00:00.000Z',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'h1', loadGrams: 120000, reps: 3 })],
        }),
      ],
    });
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 90000, reps: 5 })],
        }),
      ],
    });
    expect(evaluate([deleted, current], 'cur', 'n1')).toBeNull();
  });

  it('自报补录不作为历史，也不产生 PR', () => {
    const reported = session({
      id: 'rep',
      businessDate: '2026-10-01',
      completionBasis: 'selfReported',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'h1', loadGrams: 120000, reps: 3 })],
        }),
      ],
    });
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 90000, reps: 5 })],
        }),
      ],
    });
    expect(evaluate([reported, current], 'cur', 'n1')).toBeNull();

    const selfNow = session({
      id: 'self',
      businessDate: '2026-10-08',
      status: 'completed',
      completionBasis: 'selfReported',
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [set({ id: 'n1', loadGrams: 200000, reps: 1 })],
        }),
      ],
    });
    expect(evaluate([prior, selfNow], 'self', 'n1')).toBeNull();
  });

  it('当前进行中的场次里，先前完成的工作组可以成为比较基准', () => {
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'bb-squat',
          sets: [
            set({ id: 'n1', loadGrams: 80000, reps: 5 }),
            set({ id: 'n2', loadGrams: 85000, reps: 5 }),
          ],
        }),
      ],
    });
    expect(evaluate([current], 'cur', 'n1')).toBeNull();
    const pr = evaluate([current], 'cur', 'n2');
    expect(pr).toEqual({ kind: 'load', loadGrams: 85000, reps: 5 });
  });

  it('俯卧撑等非外部负荷动作不出力量 PR', () => {
    const hist = session({
      id: 'hist',
      businessDate: '2026-10-01',
      exercises: [
        exercise({
          id: 'e1',
          exerciseId: 'pushup',
          sets: [set({ id: 'h1', loadGrams: null, reps: 20 })],
        }),
      ],
    });
    const current = session({
      id: 'cur',
      businessDate: '2026-10-08',
      status: 'active',
      endedAt: null,
      exercises: [
        exercise({
          id: 'e2',
          exerciseId: 'pushup',
          sets: [set({ id: 'n1', loadGrams: null, reps: 30 })],
        }),
      ],
    });
    expect(evaluate([hist, current], 'cur', 'n1', 'pushup')).toBeNull();
  });
});
