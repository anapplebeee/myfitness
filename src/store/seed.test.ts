import { describe, expect, it } from 'vitest';
import { dayMacroSummary, formatMacroGrams, macroPartialHint } from '../domain/food-macros';
import { businessDate } from '../domain/units';
import { seedState } from './seed';

/** 示例餐必须带齐宏量，否则演示数据会把没写的碳水/脂肪显示成 0g。 */
describe('示例饮食数据', () => {
  it('今日示例餐都写了碳水与脂肪，且和热量大致对得上', () => {
    const today = businessDate();
    const meals = seedState().foods.filter((food) => food.date === today);
    expect(meals.length).toBeGreaterThan(0);
    for (const meal of meals) {
      expect(meal.carb, `${meal.label} 缺少碳水`).toEqual(expect.any(Number));
      expect(meal.fat, `${meal.label} 缺少脂肪`).toEqual(expect.any(Number));
      expect(meal.carb).toBeGreaterThanOrEqual(0);
      expect(meal.fat).toBeGreaterThanOrEqual(0);
      const atwater = meal.protein * 4 + (meal.carb ?? 0) * 4 + (meal.fat ?? 0) * 9;
      expect(Math.abs(atwater - meal.kcal), `${meal.label} 热量与宏量对不上`).toBeLessThanOrEqual(15);
    }
  });

  it('按展示规则合计时碳水脂肪是完整克数，不会变成未计或 0g 谎言', () => {
    const today = businessDate();
    const summary = dayMacroSummary(seedState().foods.filter((food) => food.date === today));
    expect(summary.entryCount).toBeGreaterThan(0);
    expect(summary.carb.completeness).toBe('complete');
    expect(summary.fat.completeness).toBe('complete');
    expect(formatMacroGrams(summary.carb)).toMatch(/^[1-9]\d* g$/);
    expect(formatMacroGrams(summary.fat)).toMatch(/^[1-9]\d* g$/);
    expect(macroPartialHint(summary.carb)).toBeNull();
    expect(macroPartialHint(summary.fat)).toBeNull();
  });
});
