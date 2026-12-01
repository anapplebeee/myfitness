import { describe, expect, it } from 'vitest';
import { planExerciseCaption, sessionTargetHint } from './session-target';

describe('sessionTargetHint', () => {
  it('平板支撑展示 40 秒和下次意向 45 秒，不写 30–45', () => {
    const hint = sessionTargetHint({
      mode: 'duration',
      targetSets: 3,
      repMin: 40,
      repMax: 40,
      nextTargetDurationSeconds: 45,
    });
    expect(hint).toBe('目标 3 组 · 每组 40 秒（下次意向 45 秒）');
    expect(hint).not.toMatch(/30/);
  });

  it('分腿蹲标出每侧', () => {
    expect(
      sessionTargetHint({ mode: 'load_reps', targetSets: 3, repMin: 8, repMax: 8, perSide: true }),
    ).toBe('目标 3 组 × 8 次/侧');
  });
});

describe('planExerciseCaption', () => {
  it('腿举跳过时保留条目并写明原因，不加替代', () => {
    const text = planExerciseCaption({
      sets: 3,
      repMin: 12,
      repMax: 12,
      restSeconds: 90,
      skip: true,
      skipNote: '无器械则跳过，不另外加替代动作补量',
    });
    expect(text).toContain('3×12 次');
    expect(text).toContain('无器械则跳过');
    expect(text).not.toContain('哈克');
  });
});
