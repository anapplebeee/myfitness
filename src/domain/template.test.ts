import { describe, expect, it } from 'vitest';
import {
  addDay,
  addExercise,
  blankTemplate,
  bumpVersion,
  cloneTemplate,
  defaultPlanExercise,
  isSameTemplate,
  moveExercise,
  removeDay,
  removeExercise,
  templateSummary,
  toggleDaySuperset,
  updateDay,
  updateExercise,
  templateShapeIssue,
  validateTemplate,
} from './template';
import type { Template } from '../content/types';

function tpl(): Template {
  return {
    id: 't1',
    title: '测试模板',
    subtitle: '',
    daysPerWeek: 2,
    level: 'beginner',
    equipment: 'gym',
    version: 1,
    progression: '',
    days: [
      {
        id: 'd0',
        title: '第 1 天',
        slot: 0,
        exercises: [defaultPlanExercise('bb-squat')],
      },
      {
        id: 'd1',
        title: '第 2 天',
        slot: 3,
        exercises: [defaultPlanExercise('bb-bench')],
      },
    ],
  };
}

describe('AC-T02 · 模板校验', () => {
  it('合法模板无问题', () => {
    expect(validateTemplate(tpl())).toHaveLength(0);
  });

  it('名称为空报错', () => {
    const t = tpl();
    t.title = '  ';
    expect(validateTemplate(t)[0]?.message).toContain('名称');
  });

  it('同一天不能有两个训练日', () => {
    const t = tpl();
    t.days[1]!.slot = 0;
    expect(validateTemplate(t).some((i) => i.message.includes('同一天'))).toBe(true);
  });

  it('训练日为空报错', () => {
    const t = tpl();
    t.days[0]!.exercises = [];
    expect(validateTemplate(t).some((i) => i.message.includes('至少需要一个动作'))).toBe(true);
  });

  it('组数越界报错', () => {
    const t = tpl();
    t.days[0]!.exercises[0]!.sets = 0;
    expect(validateTemplate(t).some((i) => i.message.includes('组数'))).toBe(true);
  });

  it('次数上限小于下限报错', () => {
    const t = tpl();
    t.days[0]!.exercises[0]!.repMin = 12;
    t.days[0]!.exercises[0]!.repMax = 8;
    expect(validateTemplate(t).some((i) => i.message.includes('上限'))).toBe(true);
  });

  it('未知动作报错', () => {
    const t = tpl();
    t.days[0]!.exercises[0]!.exerciseId = 'not-exist';
    expect(validateTemplate(t).some((i) => i.message.includes('不存在'))).toBe(true);
  });

  it('休息时间越界报错', () => {
    const t = tpl();
    t.days[0]!.exercises[0]!.restSeconds = 999;
    expect(validateTemplate(t).some((i) => i.message.includes('休息'))).toBe(true);
  });

  it('不存在的日历日期不能借 Date 归一化绕过校验，闰日合法', () => {
    const bad = tpl();
    bad.days[1]!.slot = 1;
    bad.days[1]!.date = '2026-02-31';
    expect(validateTemplate(bad).some((i) => i.path === 'day.d1.date' && i.message.includes('日期不合法'))).toBe(true);

    const leap = tpl();
    leap.days[1]!.slot = 1;
    leap.days[1]!.date = '2028-02-29';
    expect(validateTemplate(leap)).toHaveLength(0);
  });

  it('非整数或缺失的组数、次数、休息与递增重量都报错', () => {
    const t = tpl();
    const ex = t.days[0]!.exercises[0]!;
    (ex as { sets: number }).sets = 3.5;
    ex.repMin = 8.5;
    (ex as { restSeconds: number }).restSeconds = Number.NaN;
    ex.incrementGrams = -1;
    const issues = validateTemplate(t);
    expect(issues.some((i) => i.path.endsWith('.sets') && i.message.includes('组数'))).toBe(true);
    expect(issues.some((i) => i.path.endsWith('.repMin') && i.message.includes('下限'))).toBe(true);
    expect(issues.some((i) => i.path.endsWith('.rest') && i.message.includes('休息'))).toBe(true);
    expect(issues.some((i) => i.path.endsWith('.incrementGrams') && i.message.includes('递增重量'))).toBe(true);

    const missing = tpl();
    delete (missing.days[0]!.exercises[0] as Partial<typeof ex>).sets;
    expect(validateTemplate(missing).some((i) => i.path.endsWith('.sets'))).toBe(true);
  });

  it('生效起止日期必须是真实日历日期且截止不能早于起始', () => {
    const badFrom = tpl();
    badFrom.effectiveFrom = '2026-02-31';
    expect(validateTemplate(badFrom).some((i) => i.path === 'effectiveFrom' && i.message.includes('起始日期'))).toBe(true);

    const badTo = tpl();
    badTo.effectiveTo = '2026-13-01';
    expect(validateTemplate(badTo).some((i) => i.path === 'effectiveTo' && i.message.includes('截止日期不合法'))).toBe(true);

    const reversed = tpl();
    reversed.effectiveFrom = '2026-12-20';
    reversed.effectiveTo = '2026-12-19';
    expect(validateTemplate(reversed).some((i) => i.message.includes('不能早于起始日'))).toBe(true);
  });
});

describe('模板编辑不修改原对象', () => {
  it('addExercise 返回新对象，原模板不变', () => {
    const original = tpl();
    const next = addExercise(original, 'd0', defaultPlanExercise('rdl'));
    expect(original.days[0]!.exercises).toHaveLength(1);
    expect(next.days[0]!.exercises).toHaveLength(2);
  });

  it('updateExercise 只改目标动作', () => {
    const original = tpl();
    const next = updateExercise(original, 'd0', 0, { sets: 5 });
    expect(next.days[0]!.exercises[0]!.sets).toBe(5);
    expect(original.days[0]!.exercises[0]!.sets).toBe(3);
  });

  it('removeExercise 按索引删除', () => {
    let t = tpl();
    t = addExercise(t, 'd0', defaultPlanExercise('rdl'));
    const next = removeExercise(t, 'd0', 0);
    expect(next.days[0]!.exercises).toHaveLength(1);
    expect(next.days[0]!.exercises[0]!.exerciseId).toBe('rdl');
  });

  it('moveExercise 调整顺序', () => {
    let t = tpl();
    t = addExercise(t, 'd0', defaultPlanExercise('rdl'));
    const next = moveExercise(t, 'd0', 1, -1);
    expect(next.days[0]!.exercises[0]!.exerciseId).toBe('rdl');
  });

  it('moveExercise 越界不动', () => {
    const t = tpl();
    const next = moveExercise(t, 'd0', 0, -1);
    expect(next.days[0]!.exercises[0]!.exerciseId).toBe('bb-squat');
  });
});

describe('训练日管理', () => {
  it('addDay 增加一天并同步 daysPerWeek', () => {
    const next = addDay(tpl(), 'd2', 5);
    expect(next.days).toHaveLength(3);
    expect(next.daysPerWeek).toBe(3);
  });

  it('removeDay 删除并同步 daysPerWeek', () => {
    const next = removeDay(tpl(), 'd1');
    expect(next.days).toHaveLength(1);
    expect(next.daysPerWeek).toBe(1);
  });

  it('updateDay 修改标题与星期', () => {
    const next = updateDay(tpl(), 'd0', { title: '推日', slot: 1 });
    expect(next.days[0]!.title).toBe('推日');
    expect(next.days[0]!.slot).toBe(1);
  });
});

describe('AC-T02 · 模板版本化', () => {
  it('bumpVersion 版本加一并深拷贝', () => {
    const original = tpl();
    const next = bumpVersion(original);
    expect(next.version).toBe(2);
    next.days[0]!.exercises[0]!.sets = 9;
    expect(original.days[0]!.exercises[0]!.sets).toBe(3);
  });

  it('isSameTemplate 忽略版本差异', () => {
    const a = tpl();
    const b = { ...cloneTemplate(a), version: 7 };
    expect(isSameTemplate(a, b)).toBe(true);
  });

  it('内容不同则 isSameTemplate 为 false', () => {
    const a = tpl();
    const b = updateExercise(a, 'd0', 0, { sets: 4 });
    expect(isSameTemplate(a, b)).toBe(false);
  });
});

describe('blankTemplate 与摘要', () => {
  it('空白模板可校验（虽有动作数为 0 的问题）', () => {
    const t = blankTemplate('new');
    expect(t.days).toHaveLength(1);
    expect(validateTemplate(t).some((i) => i.message.includes('至少需要一个动作'))).toBe(true);
  });

  it('摘要显示天数与动作数', () => {
    expect(templateSummary(tpl())).toBe('2 天 · 2 个动作');
  });
});


describe('模板超级组', () => {
  it('标记会随克隆保留，退出或删到只剩一个时清掉编号', () => {
    let t = addExercise(tpl(), 'd0', defaultPlanExercise('rdl'));
    t = toggleDaySuperset(t, 'd0', 1);
    const id = t.days[0]!.exercises[0]!.supersetId;
    expect(id).toBeTruthy();
    expect(t.days[0]!.exercises[1]!.supersetId).toBe(id);
    expect(isSameTemplate(t, cloneTemplate(t))).toBe(true);
    expect(validateTemplate(t)).toHaveLength(0);

    const copied = cloneTemplate(t);
    expect(copied.days[0]!.exercises[0]!.supersetId).toBe(id);

    t = removeExercise(t, 'd0', 1);
    expect(t.days[0]!.exercises).toHaveLength(1);
    expect(t.days[0]!.exercises[0]!.supersetId).toBeUndefined();
  });
});

describe('占位训练日', () => {
  it('占位训练日允许为空，普通空训练日仍报错', () => {
    const t = tpl();
    t.days[0]!.exercises = [];
    t.days[0]!.placeholder = true;
    t.days[0]!.title = 'B 上肢';
    expect(validateTemplate(t).some((i) => i.message.includes('至少需要一个动作'))).toBe(false);
    const plain = tpl();
    plain.days[0]!.exercises = [];
    expect(validateTemplate(plain).some((i) => i.message.includes('至少需要一个动作'))).toBe(true);
  });
});

describe('模板结构防御（导入/快照/启动共用）', () => {
  it('合法模板通过结构校验，允许旧的空训练日模板', () => {
    expect(templateShapeIssue(tpl())).toBeNull();
    expect(templateShapeIssue({
      id: 'legacy', version: 1, title: '旧的空模板', daysPerWeek: 0, days: [],
    })).toBeNull();
  });

  it('畸形模板返回明确原因而不抛错', () => {
    expect(templateShapeIssue(null)).toContain('不是对象');
    expect(templateShapeIssue([])).toContain('不是对象');
    expect(templateShapeIssue({ ...tpl(), id: '' })).toContain('编号');
    expect(templateShapeIssue({ ...tpl(), title: 5 })).toContain('名称');
    expect(templateShapeIssue({ ...tpl(), version: 0 })).toContain('版本号');
    expect(templateShapeIssue({ ...tpl(), days: null })).toContain('训练日');
    expect(templateShapeIssue({ ...tpl(), days: [{ ...tpl().days[0]!, exercises: null }] })).toContain('动作列表');
    expect(templateShapeIssue({
      ...tpl(),
      days: [{ ...tpl().days[0]!, exercises: [{ ...tpl().days[0]!.exercises[0]!, sets: null }] }],
    })).toContain('数值字段');
  });

  it('结构校验拒绝非法训练日/生效日期、星期不一致与倒置生效区间', () => {
    const invalidDay = tpl();
    invalidDay.days[0]!.date = '2026-02-31';
    expect(templateShapeIssue(invalidDay)).toContain('日期无效');
    const mismatchDay = tpl();
    mismatchDay.days[0]!.date = '2026-10-20'; // 周二，但 slot 0 是周一
    expect(templateShapeIssue(mismatchDay)).toContain('星期与日期不一致');
    expect(templateShapeIssue({ ...tpl(), effectiveFrom: '2026-02-31' })).toContain('起始日期');
    expect(templateShapeIssue({ ...tpl(), effectiveTo: 'not-a-date' })).toContain('截止日期');
    expect(templateShapeIssue({ ...tpl(), effectiveFrom: '2026-11-01', effectiveTo: '2026-10-01' }))
      .toContain('不能早于');
  });

  it('validateTemplate 面对损坏对象不抛错，仍返回问题列表', () => {
    const bad: unknown[] = [
      null,
      {},
      { title: 5, days: {} },
      { title: 'x', days: [null, { id: 'd', title: 7, slot: 0, exercises: [null] }] },
    ];
    for (const raw of bad) {
      let issues: ReturnType<typeof validateTemplate> = [];
      expect(() => { issues = validateTemplate(raw as Template); }).not.toThrow();
      expect(issues.length).toBeGreaterThan(0);
    }
  });
});
