import { describe, expect, it } from 'vitest';
import { TEMPLATE_BY_ID } from '../content/exercises';
import { draftCoachTemplate } from './coach-template';
import { validateTemplate } from './template';

describe('本机训练草稿', () => {
  it('复制动作并将训练日对应到用户选择，不改变内置模板', () => {
    const base = TEMPLATE_BY_ID.get('full-2')!;
    const sorted = draftCoachTemplate('tpl-local', [5, 1], true);
    if (!sorted.ok) throw new Error(sorted.message);
    expect(sorted.template.days.map((day) => day.slot)).toEqual([1, 5]);
    expect(sorted.template.days.map((day) => day.id)).toEqual(['tpl-local-d0', 'tpl-local-d1']);
    expect(sorted.template.days[0]?.exercises).toEqual(base.days[0]?.exercises);
    expect(sorted.template.effectiveTo).toBeUndefined();
    expect(validateTemplate(sorted.template)).toEqual([]);
    sorted.template.days[0]!.exercises[0]!.sets = 1;
    expect(base.days[0]!.exercises[0]!.sets).toBeGreaterThan(1);
  });

  it('需要用户确认器材且不对非法/未支持的日程编造计划', () => {
    expect(draftCoachTemplate('new', [1, 5], false).ok).toBe(false);
    for (const slots of [[2], [1, 1], [-1, 5], [1.5, 5], [1, 4, 9], [0, 1, 3, 6]]) {
      expect(draftCoachTemplate('new', slots, true).ok).toBe(false);
    }
    expect(draftCoachTemplate('full-2', [1, 5], true).ok).toBe(false);
    expect(draftCoachTemplate('new', [0, 2, 4], true).ok).toBe(true);
  });
});
