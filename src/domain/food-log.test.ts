import { describe, expect, it } from 'vitest';
import {
  cleanFoodLabel,
  copyableEntries,
  entriesToCopy,
  frequentFoods,
  frequentFoodLists,
  previousLoggedDate,
} from './food-log';
import type { FoodEntry } from './types';

function entry(partial: Partial<FoodEntry> & { id: string; date: string; label: string }): FoodEntry {
  return {
    slot: 'breakfast',
    kcal: 200,
    protein: 20,
    createdAt: `${partial.date}T08:00:00.000Z`,
    ...partial,
  };
}

describe('cleanFoodLabel', () => {
  it('去掉末尾克数与「1 个（50g）」这类份量', () => {
    expect(cleanFoodLabel('鸡胸肉（熟） 150g')).toBe('鸡胸肉（熟）');
    expect(cleanFoodLabel('鸡胸肉（熟） 1块（150g）')).toBe('鸡胸肉（熟）');
    expect(cleanFoodLabel('鸡蛋 2个（100g）')).toBe('鸡蛋');
    expect(cleanFoodLabel('手工记录')).toBe('手工记录');
  });
});

describe('frequentFoods', () => {
  const asOf = '2026-11-27';

  it('排除计划占位，按次数再按近因排序，最多 8 条', () => {
    const entries: FoodEntry[] = [
      entry({ id: 'p1', date: '2026-11-27', label: '按计划', source: 'plan', slot: 'lunch' }),
      entry({ id: 'a1', date: '2026-11-26', label: '鸡蛋 1个（50g）', foodId: 'egg', grams: 50, createdAt: '2026-11-26T08:00:00.000Z' }),
      entry({ id: 'a2', date: '2026-11-25', label: '鸡蛋 2个（100g）', foodId: 'egg', grams: 100, createdAt: '2026-11-25T08:00:00.000Z' }),
      entry({ id: 'a3', date: '2026-11-24', label: '鸡蛋 1个（50g）', foodId: 'egg', grams: 50, createdAt: '2026-11-24T08:00:00.000Z' }),
      entry({ id: 'b1', date: '2026-11-26', label: '米饭（熟） 200g', foodId: 'rice-cooked', grams: 200, slot: 'lunch' }),
      entry({ id: 'b2', date: '2026-11-20', label: '米饭（熟） 200g', foodId: 'rice-cooked', grams: 200, slot: 'lunch' }),
      entry({ id: 'c1', date: '2026-11-27', label: '牛奶（全脂） 一杯（250g）', foodId: 'milk', grams: 250 }),
    ];
    const freq = frequentFoods(entries, { asOf });
    expect(freq.map((f) => f.foodId)).toEqual(['egg', 'rice-cooked', 'milk']);
    expect(freq[0]?.count).toBe(3);
    expect(freq[0]?.grams).toBe(50);
    expect(freq[0]?.lastEntry.id).toBe('a1');
    expect(freq.some((f) => f.lastEntry.source === 'plan')).toBe(false);
  });

  it('没有 foodId 时按清理后的标签归并', () => {
    const entries: FoodEntry[] = [
      entry({ id: '1', date: '2026-11-26', label: '鸡胸肉（熟） 150g' }),
      entry({ id: '2', date: '2026-11-25', label: '鸡胸肉（熟） 1块（150g）' }),
    ];
    const freq = frequentFoods(entries, { asOf });
    expect(freq).toHaveLength(1);
    expect(freq[0]?.count).toBe(2);
    expect(freq[0]?.label).toBe('鸡胸肉（熟）');
  });

  it('只统计最近 30 天', () => {
    const entries: FoodEntry[] = [
      entry({ id: 'old', date: '2026-10-01', label: '香蕉 120g', foodId: 'banana', grams: 120 }),
      entry({ id: 'new', date: '2026-11-20', label: '苹果 200g', foodId: 'apple', grams: 200 }),
    ];
    const freq = frequentFoods(entries, { asOf, days: 30 });
    expect(freq.map((f) => f.foodId)).toEqual(['apple']);
  });
});

describe('复制昨日与上一餐', () => {
  const entries: FoodEntry[] = [
    entry({ id: 'y1', date: '2026-11-26', label: '鸡蛋 2个（100g）', foodId: 'egg', grams: 100, slot: 'breakfast' }),
    entry({ id: 'y2', date: '2026-11-26', label: '按计划', source: 'plan', slot: 'lunch' }),
    entry({ id: 'd1', date: '2026-11-24', label: '米饭（熟） 200g', foodId: 'rice-cooked', grams: 200, slot: 'lunch' }),
  ];

  it('整日只复制日历前一天的非计划条目', () => {
    const copied = entriesToCopy(entries, '2026-11-27');
    expect(copied?.sourceDate).toBe('2026-11-26');
    expect(copied?.entries.map((e) => e.id)).toEqual(['y1']);
    expect(entriesToCopy(entries, '2026-11-26')).toBeNull();
  });

  it('某一餐从前一次有该餐记录的日期复制，跳过计划占位', () => {
    expect(previousLoggedDate(entries, '2026-11-27', 'lunch')).toBe('2026-11-24');
    const lunch = entriesToCopy(entries, '2026-11-27', 'lunch');
    expect(lunch?.sourceDate).toBe('2026-11-24');
    expect(lunch?.entries.map((e) => e.id)).toEqual(['d1']);
    const breakfast = entriesToCopy(entries, '2026-11-27', 'breakfast');
    expect(breakfast?.sourceDate).toBe('2026-11-26');
    expect(copyableEntries(entries, '2026-11-26', 'lunch')).toEqual([]);
  });
});

describe('常吃快捷入口', () => {
  it('启用限制时两处常吃都只显示允许且有明确食物 ID 的实录，不动历史', () => {
    const asOf = '2026-11-27';
    const rows = [
      entry({ id: 'a', date: asOf, label: '牛奶', foodId: 'milk' }),
      entry({ id: 'b', date: asOf, label: '手工记录' }),
      entry({ id: 'c', date: asOf, label: '鸡胸', foodId: 'chicken', slot: 'lunch' }),
      entry({ id: 'd', date: asOf, label: '占位', foodId: 'chicken', source: 'plan' }),
    ];
    const result = frequentFoodLists(rows, asOf, new Set(['chicken']));
    expect(result.all.map((f) => f.label)).toEqual(['鸡胸']);
    expect(result.bySlot.get('breakfast')).toEqual(result.all);
    expect(result.bySlot.get('lunch')).toEqual(result.all);
    expect(frequentFoodLists(rows, asOf, new Set()).all).toHaveLength(0);
    expect(frequentFoodLists(rows, asOf).all).toHaveLength(3);
    expect(rows).toHaveLength(4);
  });
});
