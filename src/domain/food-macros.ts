/**
 * 一日宏量合计。
 *
 * 碳水/脂肪在手工记录里是可选的。合计时如果把缺省当成 0，
 * 界面就会出现「420 kcal、蛋白 24g、碳水 0g」这种热量对不上的数字，
 * 用户会以为没记过的宏量真的是 0。Keep / 薄荷健康 / MyFitnessPal 都不会这样做。
 */
import type { FoodEntry } from './types';
import { splitFoodDay } from './food-evidence';

export type MacroCompleteness = 'none' | 'partial' | 'complete';

export interface MacroTotal {
  /** 已记录条目的合计；完全没记时为 0，界面不应直接展示这个 0。 */
  grams: number;
  completeness: MacroCompleteness;
  recorded: number;
  missing: number;
}

export interface DayMacroSummary {
  kcal: number;
  protein: number;
  carb: MacroTotal;
  fat: MacroTotal;
  entryCount: number;
  slots: number;
  plans: number;
  uncertain: number;
}

function isRecorded(value: number | undefined): value is number {
  return value != null && Number.isFinite(value);
}

export function macroTotal(values: Array<number | undefined>): MacroTotal {
  let grams = 0;
  let recorded = 0;
  let missing = 0;
  for (const value of values) {
    if (isRecorded(value)) {
      grams += value;
      recorded += 1;
    } else {
      missing += 1;
    }
  }
  const completeness: MacroCompleteness =
    recorded === 0 ? 'none' : missing > 0 ? 'partial' : 'complete';
  return { grams, completeness, recorded, missing };
}

export function dayMacroSummary(rows: readonly FoodEntry[]): DayMacroSummary {
  const { recorded: entries, plans, uncertain } = splitFoodDay(rows);
  return {
    slots: new Set(entries.map((f) => f.slot)).size,
    plans,
    uncertain,
    kcal: entries.reduce((sum, entry) => sum + entry.kcal, 0),
    protein: entries.reduce((sum, entry) => sum + entry.protein, 0),
    carb: macroTotal(entries.map((entry) => entry.carb)),
    fat: macroTotal(entries.map((entry) => entry.fat)),
    entryCount: entries.length,
  };
}

/** 没记过显示「未计」，有记过显示克数（含真实的 0g）。 */
export function formatMacroGrams(total: MacroTotal): string {
  if (total.completeness === 'none') return '未计';
  return `${Math.round(total.grams)} g`;
}

export function macroPartialHint(total: MacroTotal): string | null {
  return total.completeness === 'partial' ? '部分未计' : null;
}

/**
 * 单条饮食记录的宏量文案。
 * 缺碳水或脂肪时在这一行标明「未计」，不要把字段省掉看起来像没这回事。
 */
export function formatFoodEntryMacros(entry: Pick<FoodEntry, 'kcal' | 'protein' | 'carb' | 'fat'>): string {
  const carb = isRecorded(entry.carb) ? `碳 ${Math.round(entry.carb)}g` : '碳 未计';
  const fat = isRecorded(entry.fat) ? `脂 ${Math.round(entry.fat)}g` : '脂 未计';
  return `${entry.kcal} kcal · 蛋白 ${entry.protein}g · ${carb} · ${fat}`;
}
