import { describe, expect, it } from 'vitest';
import { todayHeroPrimaryLabel, todayHeroSecondaryLabel, todayHeroTitle } from './todayStatus';

describe('todayHeroTitle', () => {
  it('按训练状态给出明确标题，而不是一律「开始训练」', () => {
    expect(todayHeroTitle('done')).toBe('今天已有记录');
    expect(todayHeroTitle('partial')).toBe('今天部分完成');
    expect(todayHeroTitle('live')).toBe('训练进行中');
    expect(todayHeroTitle('live', ' 下肢 A ')).toBe('下肢 A');
    expect(todayHeroTitle('moved')).toBe('今天这项已顺延');
    expect(todayHeroTitle('rest')).toBe('今天没有安排');
    expect(todayHeroTitle('planned')).toBe('今天的训练');
    expect(todayHeroTitle('planned', '上肢 A')).toBe('上肢 A');
  });
});

describe('todayHeroPrimaryLabel', () => {
  it('已完成不再显示开始训练，部分完成是继续这场', () => {
    expect(todayHeroPrimaryLabel('done')).toBe('查看这次训练');
    expect(todayHeroPrimaryLabel('partial')).toBe('继续这场');
    expect(todayHeroPrimaryLabel('live')).toBe('继续训练');
    expect(todayHeroPrimaryLabel('rest')).toBe('自由训练');
    expect(todayHeroPrimaryLabel('moved')).toBe('看本周安排');
    expect(todayHeroPrimaryLabel('planned')).toBe('开始训练');
  });

  it('次按钮在已练过时是再练一场，否则是空白训练', () => {
    expect(todayHeroSecondaryLabel('done')).toBe('再练一场');
    expect(todayHeroSecondaryLabel('partial')).toBe('再练一场');
    expect(todayHeroSecondaryLabel('planned')).toBe('空白训练');
  });
});
