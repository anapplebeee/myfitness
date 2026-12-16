import { describe, expect, it } from 'vitest';
import { nutritionNumber, parseNutritionGoal, portionGrams } from './nutrition-input';

describe('饮食与目标输入', () => {
  it('连同整个输入校验，不能吃掉尾部字符或让无效份量变成 100g', () => {
    for (const raw of ['', ' ', '1e3', '1g', '10.2.3', '10 克', '-1', 'Infinity', '0x10', '9007199254740992']) {
      expect(nutritionNumber(raw)).toBeNaN();
      expect(portionGrams(raw)).toBeNull();
    }
    expect(portionGrams(0)).toBeNull();
    expect(portionGrams('0.4')).toBeNull();
    expect(portionGrams('2', Number.NaN)).toBeNull();
    expect(portionGrams('1.25', 100)).toBe(125);
    expect(portionGrams('.5', 50)).toBe(25);
    expect(nutritionNumber('0')).toBe(0);
  });

  it('留空才清除目标，拒绝负数、单位后缀和不能精确表示的整数量', () => {
    expect(parseNutritionGoal('', true)).toBeNull();
    expect(parseNutritionGoal('150.5', false)).toBe(150.5);
    expect(parseNutritionGoal('2000', true)).toBe(2000);
    for (const value of ['-5', '0', '2e3', '1800kcal', '20.3', 'Infinity']) {
      expect(parseNutritionGoal(value, true)).toBeUndefined();
    }
  });
});
