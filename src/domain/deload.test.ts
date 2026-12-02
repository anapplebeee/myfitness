import { describe, expect, it } from 'vitest';
import { evaluateDeloadNeed } from './deload';
import { suggestNextLoad, rpeToRir } from './next-load';
import { computeWeightTrendEwma, estimateAdaptiveTdeeEwma } from './adaptive-tdee';
import type { Session } from './types';

function makeSession(businessDate: string, workSets: number, rpe: number | null = 8): Session {
  return {
    id: `s_${businessDate}`,
    templateId: null,
    dayId: null,
    title: '力量训练',
    status: 'completed',
    startedAt: `${businessDate}T10:00:00.000Z`,
    endedAt: `${businessDate}T11:00:00.000Z`,
    businessDate,
    restEndsAt: null,
    note: '',
    exercises: [
      {
        id: 'ex1',
        exerciseId: 'bb-bench',
        order: 0,
        targetSets: workSets,
        repMin: 6,
        repMax: 10,
        restSeconds: 120,
        incrementGrams: 2500,
        sets: Array.from({ length: workSets }, (_, i) => ({
          id: `set_${i}`,
          kind: 'work' as const,
          status: 'completed' as const,
          loadGrams: 80000,
          reps: 8,
          durationSeconds: null,
          distanceMeters: null,
          rpe,
          completedAt: `${businessDate}T10:30:00.000Z`,
        })),
      },
    ],
  };
}

describe('中周期自动减载检测 (deload)', () => {
  it('连续 4 周高 RPE（>= 9.0）触发减载处方', () => {
    const sessions = [
      makeSession('2026-11-03', 24, 9.0),
      makeSession('2026-11-10', 24, 9.0),
      makeSession('2026-11-17', 24, 9.5),
      makeSession('2026-11-24', 24, 9.5),
    ];
    const res = evaluateDeloadNeed(sessions, '2026-11-26');
    expect(res.recommended).toBe(true);
    expect(res.consecutiveHardWeeks).toBe(4);
    expect(res.prescription?.volumeFactor).toBe(0.5);
    expect(res.prescription?.loadFactor).toBe(0.85);
  });

  it('连续 2 周常规训练不触发减载', () => {
    const sessions = [
      makeSession('2026-11-17', 22, 8.0),
      makeSession('2026-11-24', 22, 8.0),
    ];
    const res = evaluateDeloadNeed(sessions, '2026-11-26');
    expect(res.recommended).toBe(false);
    expect(res.consecutiveHardWeeks).toBe(2);
  });
});

describe('RPE/RIR 感知渐进超负荷 (next-load)', () => {
  it('顶组均到次数上限但 RPE 9.5 时建议先稳固不盲目加重', () => {
    const res = suggestNextLoad({
      sets: [
        { loadGrams: 80000, reps: 10, rpe: 9.5 },
        { loadGrams: 80000, reps: 10, rpe: 9.5 },
      ],
      repMin: 6,
      repMax: 10,
      incrementGrams: 2500,
    });
    expect(res?.deltaGrams).toBe(0);
    expect(res?.reason).toContain('RPE');
    expect(rpeToRir(9.5)).toBe(0.5);
  });

  it('顶组均到次数上限且 RPE 8.0（有余力）时正常加重', () => {
    const res = suggestNextLoad({
      sets: [
        { loadGrams: 80000, reps: 10, rpe: 8.0 },
        { loadGrams: 80000, reps: 10, rpe: 8.0 },
      ],
      repMin: 6,
      repMax: 10,
      incrementGrams: 2500,
    });
    expect(res?.grams).toBe(82500);
    expect(res?.deltaGrams).toBe(2500);
  });
});

describe('EWMA 趋势体重自适应 TDEE', () => {
  it('能平滑单日水分骤升并稳定推算维持热量', () => {
    const weights = Array.from({ length: 21 }, (_, i) => {
      const day = String(i + 1).padStart(2, '0');
      // 稳定每日减重 50g，但最后一天突然水分反弹 +600g
      const spike = i === 20 ? 600 : 0;
      return { date: `2026-11-${day}`, grams: 75000 - i * 50 + spike };
    });
    const trend = computeWeightTrendEwma(weights);
    expect(trend[20]!.trendGrams).toBeLessThan(trend[20]!.rawGrams - 200);

    const intakeByDate = weights.map((w) => ({ date: w.date, kcal: 2100 }));
    const res = estimateAdaptiveTdeeEwma({
      weights,
      intakeByDate,
      endDate: '2026-11-21',
    });
    expect(res.blocked).toBeNull();
    expect(res.maintenanceKcal).toBeGreaterThan(2200);
  });
});
