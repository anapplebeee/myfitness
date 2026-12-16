import type { FoodEntry } from './types';

/** 旧版手工记录没有 source。未知来源与异常条目保留在列表中，不能默默算进合计。 */
export function foodEvidence(entry: FoodEntry): 'recorded' | 'plan' | 'uncertain' {
  if (entry.source === 'plan') return 'plan';
  if (entry.source !== undefined && entry.source !== 'manual') return 'uncertain';
  return Number.isFinite(entry.kcal) && entry.kcal >= 0 &&
    Number.isFinite(entry.protein) && entry.protein >= 0
    ? 'recorded' : 'uncertain';
}

/** 一天内分开呈现实录和估算，不从条数或餐次推断全天完整。 */
export function splitFoodDay(entries: readonly FoodEntry[]) {
  const recorded: FoodEntry[] = [];
  let plans = 0;
  let uncertain = 0;
  for (const entry of entries) {
    const source = foodEvidence(entry);
    if (source === 'recorded') recorded.push(entry);
    else if (source === 'plan') plans++;
    else uncertain++;
  }
  return { recorded, plans, uncertain };
}
