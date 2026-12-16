/** 输入必须完整匹配十进制数；不截取前缀，不把留空、负数或溢出当成 0。 */
export function nutritionNumber(raw: string | number): number {
  const value = String(raw).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return Number.NaN;
  const parsed = Number(value);
  return parsed <= Number.MAX_SAFE_INTEGER ? parsed : Number.NaN;
}

/** 份数按单位克重换算；无法得到正的整克记录时让界面保留草稿。 */
export function portionGrams(amount: string | number, unitGrams = 1): number | null {
  const grams = Math.round(nutritionNumber(amount) * unitGrams);
  return Number.isSafeInteger(grams) && grams > 0 ? grams : null;
}

/** null 表示明确清空，undefined 表示错误输入，不得清空已有目标。 */
export function parseNutritionGoal(raw: string, whole: boolean): number | null | undefined {
  if (!raw.trim()) return null;
  const value = nutritionNumber(raw);
  if (!(value > 0) || (whole && !Number.isInteger(value))) return undefined;
  return value;
}
