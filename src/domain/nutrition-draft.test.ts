import { describe, expect, it } from 'vitest';
import { nutritionDraft } from './nutrition-draft';

const today = '2026-12-16';
const sample = {
  datasetId: 'synthetic', targetKcal: 2200, targetProtein: 120, bodyGoalGrams: null,
  profile: { heightCm: 176, birthYear: 1996, sex: 'male' as const, activity: 1.5 },
};
const weight = { date: today, id: 'w', grams: 75000 };

describe('营养估算预览', () => {
  it('活动档位与页面一致，不修改原值；预览只对应本次输入', () => {
    const draft = nutritionDraft(sample, weight, today, 'formula');
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draft.basis).toContain('1.55');
    expect(sample.targetKcal).toBe(2200);
    expect(sample.profile.activity).toBe(1.5);
    for (const context of [
      { ...sample, targetProtein: 140 },
      { ...sample, datasetId: 'replacement' },
      { ...sample, profile: { ...sample.profile, birthYear: 1994 } },
    ]) {
      const updated = nutritionDraft(context, weight, today, 'formula');
      expect(updated.ok && updated.revision).not.toBe(draft.revision);
    }
  });

  it('未知必要资料、异常或已知不适用不提供公式结果', () => {
    for (const patch of [
      { birthYear: 2012 }, { birthYear: null }, { heightCm: null },
      { heightCm: 500 }, { activity: 99 }, { sex: null }, { activity: null },
    ]) {
      const state = { ...sample, profile: { ...sample.profile, ...patch } };
      expect(nutritionDraft(state, weight, today, 'formula').ok).toBe(false);
    }
    expect(nutritionDraft(sample, null, today, 'formula').ok).toBe(false);
    expect(nutritionDraft(sample, { ...weight, date: '2026-12-17' }, today, 'formula').ok).toBe(false);
    expect(nutritionDraft({ ...sample, bodyGoalGrams: 45000 }, { ...weight, grams: 49000 }, today, 'formula').ok).toBe(false);
  });

  it('仅蛋白参考不改热量，已知不在适用范围时同样拒绝', () => {
    const result = nutritionDraft(sample, weight, today, 'protein');
    expect(result).toMatchObject({ ok: true, kcal: sample.targetKcal });
    const state = { ...sample, profile: { ...sample.profile, birthYear: 2013 } };
    expect(nutritionDraft(state, weight, today, 'protein').ok).toBe(false);
  });
});
