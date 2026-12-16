import { describe, expect, it } from 'vitest';
import type { FoodEntry } from './types';
import { dayMacroSummary, formatFoodEntryMacros, formatMacroGrams, macroPartialHint, macroTotal } from './food-macros';

function entry(partial: Partial<FoodEntry> & Pick<FoodEntry, 'kcal' | 'protein'>): FoodEntry {
  return {
    id: partial.id ?? 'e',
    date: partial.date ?? '2026-11-27',
    slot: partial.slot ?? 'breakfast',
    label: partial.label ?? '条目',
    kcal: partial.kcal,
    protein: partial.protein,
    carb: partial.carb,
    fat: partial.fat,
    createdAt: partial.createdAt ?? '2026-11-27T00:00:00.000Z',
  };
}

describe('macroTotal', () => {
  it('全部没记过时是 none，不能把 0 当结果展示', () => {
    const total = macroTotal([undefined, undefined]);
    expect(total).toEqual({ grams: 0, completeness: 'none', recorded: 0, missing: 2 });
    expect(formatMacroGrams(total)).toBe('未计');
    expect(macroPartialHint(total)).toBeNull();
  });

  it('空列表同样是未计，而不是 0 g', () => {
    expect(formatMacroGrams(macroTotal([]))).toBe('未计');
  });

  it('全部记过时展示合计，显式 0 仍显示 0 g', () => {
    const total = macroTotal([54, 80, 0]);
    expect(total.completeness).toBe('complete');
    expect(total.grams).toBe(134);
    expect(formatMacroGrams(total)).toBe('134 g');
    expect(macroPartialHint(total)).toBeNull();
  });

  it('部分条目缺宏量时标明部分未计，合计只加已记的', () => {
    const total = macroTotal([54, undefined, 10]);
    expect(total).toEqual({ grams: 64, completeness: 'partial', recorded: 2, missing: 1 });
    expect(formatMacroGrams(total)).toBe('64 g');
    expect(macroPartialHint(total)).toBe('部分未计');
  });
});

describe('dayMacroSummary', () => {
  it('分开实录、计划估算与异常；总量和餐数只算实录，同一餐不重复计数', () => {
    const real = entry({ id: 'r', kcal: 160, protein: 10 });
    const summary = dayMacroSummary([
      real, { ...real, id: 'r2', source: 'manual' },
      { ...real, id: 'p', source: 'plan', slot: 'lunch', carb: 42 },
      { ...real, id: 'u', kcal: Number.NaN, slot: 'snack' },
    ]);
    expect(summary).toMatchObject({ kcal: 320, protein: 20, entryCount: 2, plans: 1, uncertain: 1, slots: 1 });
    expect(summary.carb.completeness).toBe('none');
  });

  it('没有条目时碳水脂肪为未计', () => {
    const summary = dayMacroSummary([]);
    expect(summary.entryCount).toBe(0);
    expect(summary.kcal).toBe(0);
    expect(summary.protein).toBe(0);
    expect(formatMacroGrams(summary.carb)).toBe('未计');
    expect(formatMacroGrams(summary.fat)).toBe('未计');
  });

  it('只写了热量和蛋白的条目，碳水脂肪显示未计而不是 0 g', () => {
    const summary = dayMacroSummary([
      entry({ id: 'oats', label: '燕麦片 + 牛奶', kcal: 420, protein: 24 }),
    ]);
    expect(summary.kcal).toBe(420);
    expect(summary.protein).toBe(24);
    expect(formatMacroGrams(summary.carb)).toBe('未计');
    expect(formatMacroGrams(summary.fat)).toBe('未计');
    expect(macroPartialHint(summary.carb)).toBeNull();
  });

  it('有的条目有碳水、有的没有时合计已记的并提示部分未计', () => {
    const summary = dayMacroSummary([
      entry({ id: 'a', kcal: 420, protein: 24, carb: 54, fat: 12 }),
      entry({ id: 'b', kcal: 150, protein: 28 }),
    ]);
    expect(summary.carb.grams).toBe(54);
    expect(summary.fat.grams).toBe(12);
    expect(formatMacroGrams(summary.carb)).toBe('54 g');
    expect(macroPartialHint(summary.carb)).toBe('部分未计');
    expect(macroPartialHint(summary.fat)).toBe('部分未计');
  });

  it('全部记全时只显示克数', () => {
    const summary = dayMacroSummary([
      entry({ id: 'a', kcal: 420, protein: 24, carb: 54, fat: 12 }),
      entry({ id: 'b', kcal: 150, protein: 28, carb: 4, fat: 2 }),
    ]);
    expect(formatMacroGrams(summary.carb)).toBe('58 g');
    expect(formatMacroGrams(summary.fat)).toBe('14 g');
    expect(macroPartialHint(summary.carb)).toBeNull();
    expect(macroPartialHint(summary.fat)).toBeNull();
  });
});

describe('formatFoodEntryMacros', () => {
  it('记全时展示热量、蛋白、碳水、脂肪', () => {
    expect(formatFoodEntryMacros(entry({ kcal: 420, protein: 24, carb: 54, fat: 12 }))).toBe(
      '420 kcal · 蛋白 24g · 碳 54g · 脂 12g',
    );
  });

  it('缺碳水或脂肪时在条目上标明未计，而不是省略字段', () => {
    expect(formatFoodEntryMacros(entry({ id: 'oats', label: '燕麦片 + 牛奶', kcal: 420, protein: 24 }))).toBe(
      '420 kcal · 蛋白 24g · 碳 未计 · 脂 未计',
    );
    expect(formatFoodEntryMacros(entry({ kcal: 150, protein: 28, carb: 4 }))).toBe(
      '150 kcal · 蛋白 28g · 碳 4g · 脂 未计',
    );
  });
});
