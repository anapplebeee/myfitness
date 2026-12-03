import { describe, expect, it } from 'vitest';
import {
  applyCueFields,
  cueSummaryLine,
  formCuesOf,
  hasStructuredCues,
  normalizeBreathing,
  normalizeCueList,
} from './exercise-cues';

describe('动作要领分栏工具 (exercise-cues)', () => {
  it('清理空白并过滤空字符串', () => {
    expect(normalizeCueList(['  核心收紧 ', '', '   ', '沉肩'])).toEqual(['核心收紧', '沉肩']);
    expect(normalizeCueList(['   '])).toBeUndefined();
    expect(normalizeBreathing('  下放吸气  ')).toBe('下放吸气');
    expect(normalizeBreathing('   ')).toBeUndefined();
  });

  it('applyCueFields 在字段清空时删除对应属性而不留空数组', () => {
    const base = { id: 'bench', cues: ['旧要点'], mistakes: ['耸肩'], breathing: '呼气' };
    const next = applyCueFields(base, { cues: [' 挺胸 '], mistakes: ['  '], breathing: '' });
    expect(next.cues).toEqual(['挺胸']);
    expect('mistakes' in next).toBe(false);
    expect('breathing' in next).toBe(false);
  });

  it('摘要行与结构化判定处理空值安全', () => {
    expect(formCuesOf(null)).toEqual([]);
    expect(cueSummaryLine({ cues: ['一', '二', '三'] }, 2)).toBe('一 · 二');
    expect(hasStructuredCues(null)).toBe(false);
    expect(hasStructuredCues({ breathing: '下蹲吸气' })).toBe(true);
  });
});
