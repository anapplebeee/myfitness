import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareTdeeReview } from '../domain/adaptive-tdee';
import { addDays } from '../domain/units';
import { foodSlice } from './foodSlice';
import { state } from './runtime';

const original = {
  weights: state.weights,
  foods: state.foods,
  targetKcal: state.targetKcal,
  targetProtein: state.targetProtein,
  tdeeAdoption: state.tdeeAdoption,
};

const END = '2026-10-28';

function daysAgo(n: number): string {
  return addDays(END, -n);
}

function fillTrustworthyData(): void {
  state.weights = [
    { id: 'w1', date: daysAgo(27), grams: 80000, note: '' },
    { id: 'w2', date: END, grams: 78000, note: '' },
  ];
  state.foods = Array.from({ length: 28 }, (_, i) => ({
    id: `f${i}`,
    date: daysAgo(i),
    slot: 'lunch' as const,
    label: '测试餐',
    kcal: 2000,
    protein: 120,
    createdAt: `${daysAgo(i)}T12:00:00.000Z`,
  }));
}

function confirmAll() {
  const { revision, days } = prepareTdeeReview(state, END);
  return { revision, inScope: true, completeDates: days.map((d) => d.date) };
}

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  state.weights = [];
  state.foods = [];
  state.targetKcal = null;
  state.targetProtein = 150;
  delete state.tdeeAdoption;
});

afterEach(() => {
  state.weights = [...original.weights];
  state.foods = [...original.foods];
  state.targetKcal = original.targetKcal;
  state.targetProtein = original.targetProtein;
  if (original.tdeeAdoption) state.tdeeAdoption = original.tdeeAdoption;
  else delete state.tdeeAdoption;
  vi.unstubAllGlobals();
});

describe('采纳自适应 TDEE 到本机目标', () => {
  it('未核对或核对后样本变化时不能直接采纳', () => {
    fillTrustworthyData();
    expect(foodSlice.adoptAdaptiveTdee(END).ok).toBe(false);
    const confirmed = confirmAll();
    state.foods[3]!.kcal -= 10;
    expect(foodSlice.adoptAdaptiveTdee(END, confirmed)).toEqual({ ok: false, error: '记录或目标已变化，请重新核对' });
    expect(state.targetKcal).toBeNull();
    expect(state.tdeeAdoption).toBeUndefined();
  });

  it('仅编辑蛋白时保留原热量目标的撤销，重复采纳不能覆盖原值', () => {
    fillTrustworthyData();
    state.targetKcal = 1800;
    const confirmed = confirmAll();
    expect(foodSlice.adoptAdaptiveTdee(END, confirmed).ok).toBe(true);
    expect(foodSlice.adoptAdaptiveTdee(END, confirmed).ok).toBe(false);
    foodSlice.setTargets(state.targetKcal, 130);
    expect(foodSlice.undoAdoptedAdaptiveTdee().ok).toBe(true);
    expect(state.targetKcal).toBe(1800);
    expect(state.targetProtein).toBe(130);
  });

  it('数据可信时只改当前热量目标，蛋白与日记不动，并可撤销', () => {
    fillTrustworthyData();
    const foodCount = state.foods.length;
    const firstFood = { ...state.foods[0]! };

    const adopted = foodSlice.adoptAdaptiveTdee(END, confirmAll(), '2026-10-28T12:00:00.000Z');
    expect(adopted.ok).toBe(true);
    expect(state.targetKcal).toBeGreaterThan(2400);
    expect(state.targetKcal).toBeLessThan(2700);
    expect(state.targetProtein).toBe(150);
    expect(state.tdeeAdoption?.previousKcal).toBeNull();
    expect(state.foods).toHaveLength(foodCount);
    expect(state.foods[0]).toEqual(firstFood);

    const undone = foodSlice.undoAdoptedAdaptiveTdee();
    expect(undone.ok).toBe(true);
    expect(state.targetKcal).toBeNull();
    expect(state.tdeeAdoption).toBeUndefined();
    expect(state.targetProtein).toBe(150);
  });

  it('饮食记录不足时拒绝采纳，目标保持原样', () => {
    state.weights = [
      { id: 'w1', date: daysAgo(27), grams: 80000, note: '' },
      { id: 'w2', date: END, grams: 78000, note: '' },
    ];
    state.foods = [
      {
        id: 'f1',
        date: END,
        slot: 'lunch',
        label: '一餐',
        kcal: 2000,
        protein: 40,
        createdAt: `${END}T12:00:00.000Z`,
      },
    ];
    state.targetKcal = 2200;
    const result = foodSlice.adoptAdaptiveTdee(END);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('记了饮食');
    expect(state.targetKcal).toBe(2200);
    expect(state.tdeeAdoption).toBeUndefined();
  });

  it('手改目标后清除采纳记录，不能再按旧采纳撤销', () => {
    fillTrustworthyData();
    state.targetKcal = 2300;
    expect(foodSlice.adoptAdaptiveTdee(END, confirmAll(), '2026-10-28T12:00:00.000Z').ok).toBe(true);
    const adopted = state.targetKcal;
    foodSlice.setTargets(2100, state.targetProtein);
    expect(state.tdeeAdoption).toBeUndefined();
    expect(state.targetKcal).toBe(2100);
    // 即使误把旧记录塞回去，当前值已变，撤销也应失败
    state.tdeeAdoption = {
      kcal: adopted!,
      previousKcal: 2300,
      adoptedAt: '2026-10-28T12:00:00.000Z',
      spanDays: 27,
      weeklyChangeKg: -0.5,
    };
    const undone = foodSlice.undoAdoptedAdaptiveTdee();
    expect(undone.ok).toBe(false);
    expect(state.targetKcal).toBe(2100);
  });
});
