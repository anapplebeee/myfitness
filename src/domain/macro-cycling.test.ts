import { describe, expect, it } from 'vitest';
import { computeMacroCycling } from './macro-cycling';

describe('训练日/休息日碳水热量循环 (macro-cycling)', () => {
  it('一周 4 练 3 休时保持周均热量守恒且训练日碳水显著更高', () => {
    const plan = computeMacroCycling({
      dailyAvgKcal: 2100,
      proteinGrams: 155,
      trainingDaysPerWeek: 4,
      boostPct: 0.1,
    });
    expect(plan.trainingDay.kcal).toBeGreaterThan(plan.restDay.kcal);
    expect(plan.trainingDay.carbGrams).toBeGreaterThan(plan.restDay.carbGrams + 40);
    expect(plan.trainingDay.proteinGrams).toBe(155);
    expect(plan.restDay.proteinGrams).toBe(155);
    expect(Math.abs(plan.weeklyAvgKcal - 2100)).toBeLessThanOrEqual(15);
  });

  it('0 练或 7 练退化为平摊目标', () => {
    const plan = computeMacroCycling({
      dailyAvgKcal: 2000,
      proteinGrams: 140,
      trainingDaysPerWeek: 7,
    });
    expect(plan.trainingDay.kcal).toBe(plan.restDay.kcal);
  });
});
