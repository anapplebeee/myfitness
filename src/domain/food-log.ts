/** 饮食常用路径：常吃、复制昨日/上一餐。纯函数。 */

import type { FoodEntry, Slot } from './types';
import { addDays } from './units';
import { foodEvidence } from './food-evidence';

export const FREQUENT_LOOKBACK_DAYS = 30;
export const FREQUENT_LIMIT = 8;

export interface FrequentFood {
  key: string;
  label: string;
  count: number;
  lastDate: string;
  lastEntry: FoodEntry;
  foodId?: string;
  grams?: number;
}

/**
 * 去掉份量后缀，便于把「鸡胸肉（熟） 150g」与「鸡胸肉（熟） 1块（150g）」归到同一项。
 */
export function cleanFoodLabel(label: string): string {
  return label
    .replace(/\s+\d+(?:\.\d+)?[^\s（(]*[（(]\d+(?:\.\d+)?g[）)]\s*$/u, '')
    .replace(/\s+\d+(?:\.\d+)?g\s*$/iu, '')
    .trim();
}

function groupKey(entry: FoodEntry): string {
  if (entry.foodId) return `id:${entry.foodId}`;
  return `label:${cleanFoodLabel(entry.label)}`;
}

export function frequentFoods(
  entries: FoodEntry[],
  options: { asOf: string; days?: number; limit?: number } ,
): FrequentFood[] {
  const days = options.days ?? FREQUENT_LOOKBACK_DAYS;
  const limit = options.limit ?? FREQUENT_LIMIT;
  const from = addDays(options.asOf, -(days - 1));
  const groups = new Map<string, FrequentFood>();

  const recent = entries.filter((e) => {
    if (foodEvidence(e) !== 'recorded') return false;
    return e.date >= from && e.date <= options.asOf;
  });

  // 按时间顺序走一遍，最后一次写入即为最近一份
  const ordered = [...recent].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
  });

  for (const entry of ordered) {
    const key = groupKey(entry);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        key,
        label: cleanFoodLabel(entry.label) || entry.label,
        count: 1,
        lastDate: entry.date,
        lastEntry: entry,
        foodId: entry.foodId,
        grams: entry.grams,
      });
    } else {
      existing.count += 1;
      existing.lastDate = entry.date;
      existing.lastEntry = entry;
      existing.foodId = entry.foodId ?? existing.foodId;
      existing.grams = entry.grams ?? existing.grams;
      existing.label = cleanFoodLabel(entry.label) || existing.label;
    }
  }

  return [...groups.values()]
    .sort((a, b) => {
      if (a.count !== b.count) return b.count - a.count;
      if (a.lastDate !== b.lastDate) return a.lastDate < b.lastDate ? 1 : -1;
      return a.lastEntry.createdAt < b.lastEntry.createdAt ? 1 : -1;
    })
    .slice(0, limit);
}

export function copyableEntries(entries: FoodEntry[], date: string, slot?: Slot): FoodEntry[] {
  return entries.filter((e) => e.date === date && foodEvidence(e) === 'recorded' && (slot ? e.slot === slot : true));
}

/** 指定日期之前、最近一次有可复制记录（可限定餐次）的日期。 */
export function previousLoggedDate(entries: FoodEntry[], beforeDate: string, slot?: Slot): string | null {
  let best: string | null = null;
  for (const entry of entries) {
    if (foodEvidence(entry) !== 'recorded') continue;
    if (entry.date >= beforeDate) continue;
    if (slot && entry.slot !== slot) continue;
    if (!best || entry.date > best) best = entry.date;
  }
  return best;
}

/**
 * 查找可复制的来源。
 * - 整日：日历上的前一天（「复制昨日 / 复制前一天」），没有记录则返回 null
 * - 某一餐：该餐次最近一次有记录的日期；没有则返回 null
 */
export function entriesToCopy(
  entries: FoodEntry[],
  selectedDate: string,
  slot?: Slot,
): { sourceDate: string; entries: FoodEntry[] } | null {
  const sourceDate = slot
    ? previousLoggedDate(entries, selectedDate, slot)
    : addDays(selectedDate, -1);
  if (!sourceDate) return null;
  const list = copyableEntries(entries, sourceDate, slot);
  if (!list.length) return null;
  return { sourceDate, entries: list };
}

/** 一次按日期和过敏原筛选，供餐卡及弹层共享；历史日志本身不受影响。 */
export function frequentFoodLists(entries: readonly FoodEntry[], asOf: string, allowedIds?: ReadonlySet<string>) {
  const from = addDays(asOf, 1 - FREQUENT_LOOKBACK_DAYS);
  const recent = entries.filter((entry) => entry.date >= from && entry.date <= asOf &&
    (!allowedIds || (entry.foodId && allowedIds.has(entry.foodId))));
  const all = frequentFoods(recent, { asOf });
  const bySlot = new Map<Slot, FrequentFood[]>();
  for (const slot of ['breakfast', 'lunch', 'dinner', 'snack'] as const) {
    const picks = frequentFoods(recent.filter((entry) => entry.slot === slot), { asOf, limit: 4 });
    bySlot.set(slot, picks.length ? picks : all.slice(0, 4));
  }
  return { all, bySlot };
}
