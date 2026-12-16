import { describe, expect, it } from 'vitest';
import { adaptiveTdeeFromState, estimateAdaptiveTdee, evaluateTdeeReview, prepareTdeeReview } from './adaptive-tdee';
import { canAdoptAdaptiveTdee } from './adopt-tdee';
import { addDays } from './units';
import type { FoodEntry } from './types';

const end = '2026-10-28';
const start = addDays(end, -20);
function sample(source?: FoodEntry['source']) {
  return {
    datasetId: 'fixture',
    profile: { heightCm: 176, birthYear: 1994 },
    bodyGoalGrams: null,
    targetKcal: 2100,
    targetProtein: 120,
    weights: [{ id: 'w1', date: start, grams: 80000 }, { id: 'w2', date: end, grams: 79200 }],
    foods: Array.from({ length: 21 }, (_, i): FoodEntry => ({
      id: `f${i}`, date: addDays(start, i), slot: 'lunch', label: '测试餐',
      source, kcal: 2000, protein: 100, createdAt: `${addDays(start, i)}T12:00:00Z`,
    })),
  };
}

describe('应用日志不能自动当成完整日', () => {
  it('连续 21 天只勾计划，不形成一条可以采纳的样本', () => {
    const state = sample('plan');
    const r = adaptiveTdeeFromState(state, end);
    expect(r).toMatchObject({ maintenanceKcal: null, loggedDays: 0, blocked: 'too-few-logged-days' });
    expect(canAdoptAdaptiveTdee(r)).toBe(false);
  });

  it('即使每天有多餐实录，也要先核对，不能未经确认计算均值或估算值', () => {
    const state = sample('manual');
    expect(adaptiveTdeeFromState(state, end)).toMatchObject({ maintenanceKcal: null, avgIntakeKcal: 0, blocked: 'needs-review' });
    state.foods.push(...state.foods.map((f): FoodEntry => ({ ...f, id: f.id + 'd', slot: 'dinner' })));
    expect(adaptiveTdeeFromState(state, end)).toMatchObject({ maintenanceKcal: null, loggedDays: 20, blocked: 'needs-review' });
  });

  it('未确认适用范围或已知不适用时，不能通过选日采纳', () => {
    const state = sample('manual');
    const review = prepareTdeeReview(state, end);
    const completeDates = review.days.map((d) => d.date);
    expect(evaluateTdeeReview(review, { revision: review.revision, completeDates, inScope: false }).blocked).toBe('needs-review');
    state.profile.birthYear = 2012;
    const invalid = prepareTdeeReview(state, end);
    expect(evaluateTdeeReview(invalid, { revision: invalid.revision, completeDates, inScope: true }).blocked).toBe('out-of-scope');
  });

  it('旧版未标来源的真实记录可核对；排除末次称重当日、未勾选、缺失、混合占位及异常日', () => {
    const state = sample();
    state.foods[20]!.kcal = 1; // 尚未结束的当天
    state.foods[19]!.kcal = 1; // 不完整，用户不选
    state.foods[18]!.kcal = Number.NaN;
    state.foods[17]!.source = 'other' as FoodEntry['source'];
    state.foods.push({ ...state.foods[16]!, id: 'plan', slot: 'snack', source: 'plan' });
    state.foods.splice(15, 1);
    const review = prepareTdeeReview(state, end);
    expect(review.days.at(-1)?.date).toBe(addDays(end, -1));
    expect(review.days.slice(15).map((d) => d.status)).toEqual(['missing', 'plan', 'uncertain', 'uncertain', 'recorded']);
    const dates = review.days.slice(0, 15).map((d) => d.date);
    const result = (completeDates: string[]) => evaluateTdeeReview(review, { revision: review.revision, inScope: true, completeDates });
    expect(result(dates)).toMatchObject({ spanDays: 20, loggedDays: 15, avgIntakeKcal: 2000, maintenanceKcal: 2308 });
    expect(result(dates.slice(0, 14)).blocked).toBeNull(); // 14/20 = 70%
    expect(result([...dates.slice(0, 13), dates[0]!]).blocked).toBe('too-few-logged-days');
    expect(result([...dates, addDays(start, 16)]).blocked).toBe('records-changed');
  });

  it('核对后样本、目标、数据集或业务日期有变，即使条数或热量没变也必须重来', () => {
    const state = sample();
    const { days, revision } = prepareTdeeReview(state, end);
    const confirmation = { revision, inScope: true, completeDates: days.map((d) => d.date) };
    for (const change of [
      (s: typeof state) => { s.foods[1]!.label = '同热量但不同食物'; },
      (s: typeof state) => { s.foods[0]!.source = 'plan'; },
      (s: typeof state) => { s.foods.splice(4, 1); },
      (s: typeof state) => { s.foods.push({ ...s.foods[4]!, id: 'new' }); },
      (s: typeof state) => { s.weights[1]!.grams += 1; },
      (s: typeof state) => { s.datasetId = 'another'; },
      (s: typeof state) => { s.targetKcal++; },
      (s: typeof state) => { s.targetProtein++; },
    ]) {
      const next = sample();
      change(next);
      expect(adaptiveTdeeFromState(next, end, 28, confirmation)).toMatchObject({ maintenanceKcal: null, blocked: 'records-changed' });
    }
    expect(adaptiveTdeeFromState(state, addDays(end, 1), 28, confirmation).blocked).toBe('records-changed');
  });

  it('纯估算拒绝重复日期、无效摄入、非法体重，且不因四舍五入放过原始过快变化', () => {
    const { weights, foods } = sample();
    const input = { weights, endDate: end, intakeByDate: foods };
    expect(estimateAdaptiveTdee({ ...input, intakeByDate: [...foods, foods[0]!] }).blocked).toBe('invalid-sample');
    expect(estimateAdaptiveTdee({ ...input, weights: [...weights, weights[1]!] }).blocked).toBe('invalid-sample');
    expect(estimateAdaptiveTdee({ ...input, intakeByDate: [{ date: start, kcal: Number.NaN }] }).blocked).toBe('invalid-sample');
    weights[0]!.grams = Infinity;
    expect(estimateAdaptiveTdee(input).blocked).toBe('invalid-sample');
    weights[0]!.grams = 83500; // 4.3 kg / 20 天，原始周变化 1.505
    expect(estimateAdaptiveTdee(input).blocked).toBe('rate-too-fast');
  });
});
