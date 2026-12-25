/** 日常记录：饮食、饮水、体重与营养目标。 */
import type { Food } from '../content/types';
import type { FoodEntry, WaterEntry, WeightEntry } from '../domain/types';
import { businessDate } from '../domain/units';
import { waterTotal } from '../domain/water';
import { withoutPlanPlaceholder } from '../domain/meal-plan';
import { adaptiveTdeeFromState, type TdeeConfirmation } from '../domain/adaptive-tdee';
import { adoptAdaptiveTdee, revertAdoptedTdee } from '../domain/adopt-tdee';
import { backfillBodyweightStarts } from '../domain/goals';
import { state, schedulePersist, uid } from './runtime';

export const foodSlice = {
  addWeight(grams: number, date = businessDate(), note = ''): void {
    const existing = state.weights.find((w) => w.date === date);
    if (existing) {
      existing.grams = grams;
      existing.note = note;
    } else {
      state.weights.push({ id: uid('w'), date, grams, note } as WeightEntry);
      state.weights.sort((a, b) => (a.date < b.date ? -1 : 1));
    }
    state.goals = backfillBodyweightStarts(state.goals, state.weights);
    schedulePersist();
  },

  removeWeight(date: string): void {
    state.weights = state.weights.filter((w) => w.date !== date);
    schedulePersist();
  },

  /** 撤销删除体重记录；同一天已有新记录时不覆盖并返回 false。 */
  restoreWeight(entry: WeightEntry): boolean {
    if (state.weights.some((w) => w.date === entry.date)) return false;
    state.weights.push({ ...entry });
    state.weights.sort((a, b) => (a.date < b.date ? -1 : 1));
    state.goals = backfillBodyweightStarts(state.goals, state.weights);
    schedulePersist();
    return true;
  },

  addFood(entry: Omit<FoodEntry, 'id' | 'createdAt'>): void {
    /*
     * 手动记录同一餐次时，先移除"按计划完成"的占位条目。
     * 否则用户按计划勾过之后又补录实际吃的，热量会被算两遍。
     */
    state.foods = withoutPlanPlaceholder(state.foods, entry);
    state.foods.push({ ...entry, id: uid('f'), createdAt: new Date().toISOString() });
    schedulePersist();
  },

  removeFood(id: string): void {
    state.foods = state.foods.filter((f) => f.id !== id);
    schedulePersist();
  },

  /** 撤销删除：按原 id 放回，避免重复条目；已存在或同餐次已有实际饮食时返回 false。 */
  restoreFood(entry: FoodEntry): boolean {
    if (state.foods.some((f) => f.id === entry.id)) return false;
    // 按计划完成的占位如果在删除后又补录了同餐次的实际饮食，撤销删除旧占位
    // 会把同一餐算两遍；此时占位已不代表当前记录，放弃恢复。
    if (entry.source === 'plan' && state.foods.some(
      (f) => f.date === entry.date && f.slot === entry.slot && f.source !== 'plan',
    )) return false;
    state.foods.push({ ...entry });
    state.foods.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    schedulePersist();
    return true;
  },

  setTargets(kcal: number | null, protein: number | null): void {
    // 仅修改蛋白目标，不应损失热量目标的撤销记录。
    if (state.targetKcal !== kcal && state.tdeeAdoption) delete state.tdeeAdoption;
    state.targetKcal = kcal;
    state.targetProtein = protein;
    schedulePersist();
  },

  /**
   * 把可信的自适应 TDEE 采纳为当前热量目标。蛋白目标不动，历史日记不改。
   * 不可信时拒绝，调用方应展示返回的原因。
   */
  adoptAdaptiveTdee(endDate: string, confirmation?: TdeeConfirmation, adoptedAt = new Date().toISOString()): { ok: true } | { ok: false; error: string } {
    if (state.tdeeAdoption?.kcal === state.targetKcal && state.tdeeAdoption) {
      return { ok: false, error: '当前目标已经采纳，请先撤销再试' };
    }
    const decision = adoptAdaptiveTdee({
      result: adaptiveTdeeFromState(state, endDate, 28, confirmation),
      currentKcal: state.targetKcal,
      adoptedAt,
    });
    if (!decision.ok) return decision;
    state.targetKcal = decision.adoption.kcal;
    state.tdeeAdoption = decision.adoption;
    schedulePersist();
    return { ok: true };
  },

  undoAdoptedAdaptiveTdee(): { ok: true } | { ok: false; error: string } {
    const decision = revertAdoptedTdee(state.tdeeAdoption, state.targetKcal);
    if (!decision.ok) return decision;
    state.targetKcal = decision.nextKcal;
    delete state.tdeeAdoption;
    schedulePersist();
    return { ok: true };
  },

  addCustomFood(input: Omit<Food, 'id'> & { id?: string }): Food {
    const id = input.id?.startsWith('custom-')
      ? input.id
      : `custom-${uid('food').replace(/^food_/, '')}`;
    const food: Food = { ...input, id };
    if (!state.customFoods) state.customFoods = [];
    const idx = state.customFoods.findIndex((f) => f.id === id);
    if (idx >= 0) state.customFoods.splice(idx, 1, food);
    else state.customFoods.push(food);
    schedulePersist();
    return food;
  },

  removeCustomFood(id: string): void {
    state.customFoods = (state.customFoods ?? []).filter((f) => f.id !== id);
    schedulePersist();
  },

  // ---------- 饮水 ----------

  waterForDate(date = businessDate()): WaterEntry[] {
    return (state.water ?? []).filter((w) => w.date === date);
  },

  waterTotalFor(date = businessDate()): number {
    return waterTotal(state.water, date);
  },

  /** 记一笔饮水；返回新条目，便于撤销删除时按 id 放回。 */
  addWater(ml: number, date = businessDate()): WaterEntry | null {
    const value = Math.round(ml);
    if (!Number.isFinite(value) || value <= 0) return null;
    if (!state.water) state.water = [];
    const entry: WaterEntry = {
      id: uid('wa'),
      date,
      ml: value,
      createdAt: new Date().toISOString(),
    };
    state.water.push(entry);
    schedulePersist();
    return entry;
  },

  removeWater(id: string): void {
    state.water = (state.water ?? []).filter((w) => w.id !== id);
    schedulePersist();
  },

  /** 撤销删除：按原 id 放回，避免重复条目。 */
  restoreWater(entry: WaterEntry): void {
    if (!state.water) state.water = [];
    if (state.water.some((w) => w.id === entry.id)) return;
    state.water.push(entry);
    schedulePersist();
  },

  setWaterGoal(ml: number | null): void {
    state.waterGoalMl = ml && ml > 0 ? Math.round(ml) : null;
    schedulePersist();
  },
};
