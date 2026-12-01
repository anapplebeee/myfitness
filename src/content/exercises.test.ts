import { describe, expect, it } from 'vitest';
import { EXERCISE_BY_ID, EXERCISES, suggestedAlternatives } from './exercises';

/**
 * 动作库的完整性约束。
 *
 * 扩展包与内置动作有 24 个同名条目（其中 20 个连器械/肌群/模式都相同）。
 * 不去重的话动作库会出现两个"杠铃深蹲"，而训练记录按 id 存储，
 * 历史最佳与肌群统计会被拆成两半。
 */

describe('动作库', () => {
  it('没有重名条目（用户不该看到两个一模一样的动作）', () => {
    const names = EXERCISES.map((e) => e.name);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dupes).toEqual([]);
  });

  it('没有重复 id', () => {
    const ids = EXERCISES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('查表覆盖每一个展示条目', () => {
    for (const e of EXERCISES) {
      expect(EXERCISE_BY_ID.get(e.id)).toBeTruthy();
    }
  });

  it('被去重的影子条目仍能查到（老记录不会退化成"自定义动作"）', () => {
    // 扩展包里与内置同名的动作，展示列表里没有，但查表里必须还在
    const shadowed = [...EXERCISE_BY_ID.values()].filter(
      (e) => !EXERCISES.some((x) => x.id === e.id),
    );
    // 有影子条目时，它们的名字必须是某个展示条目的重复名
    for (const s of shadowed) {
      const shown = EXERCISES.find((x) => x.name === s.name);
      expect(shown).toBeTruthy();
    }
  });
});


describe('suggestedAlternatives', () => {
  it('优先给出同肌群同模式的 alternatives，最多 3 个', () => {
    const ids = suggestedAlternatives('bb-squat', [], 3).map((e) => e.id);
    expect(ids[0]).toBe('goblet-squat');
    expect(ids[1]).toBe('leg-press');
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    for (const ex of suggestedAlternatives('bb-squat')) {
      expect(ex.group).toBe('legs');
      expect(ex.mode).toBe('load_reps');
    }
  });

  it('排除跟踪模式不同的 alternatives（卧推不推荐俯卧撑）', () => {
    const ids = suggestedAlternatives('bb-bench').map((e) => e.id);
    expect(ids).toContain('db-bench');
    expect(ids).not.toContain('pushup');
    expect(ids).toHaveLength(3);
  });

  it('不建议本场已有的动作，也不包含自身', () => {
    const ids = suggestedAlternatives('bb-squat', ['goblet-squat', 'leg-press']).map((e) => e.id);
    expect(ids).not.toContain('bb-squat');
    expect(ids).not.toContain('goblet-squat');
    expect(ids).not.toContain('leg-press');
    expect(ids.length).toBeGreaterThan(0);
  });

  it('只从可见动作库取条目，不用被去重的影子 id', () => {
    const all = suggestedAlternatives('bb-squat', [], 20);
    for (const ex of all) {
      expect(EXERCISES.some((e) => e.id === ex.id)).toBe(true);
    }
  });
});

describe('循环课表所需动作', () => {
  it('新增动作可查到，辅助引体是配重负荷', () => {
    for (const id of ['bulgarian-split-squat', 'bw-calf-raise', 'hack-squat', 'walking-lunge', 'assisted-pullup']) {
      expect(EXERCISE_BY_ID.get(id)?.id).toBe(id);
      expect(EXERCISES.some((e) => e.id === id)).toBe(true);
    }
    expect(EXERCISE_BY_ID.get('assisted-pullup')?.load).toBe('assistance');
    expect(EXERCISE_BY_ID.get('hack-squat')?.equipment).toBe('器械');
    expect(EXERCISE_BY_ID.get('db-rdl')?.name).toBe('哑铃罗马尼亚硬拉');
  });

  it('A 下肢要领入库，不含已更正的错字，也不编造 B/C/D 原文', () => {
    const squat = EXERCISE_BY_ID.get('goblet-squat')!;
    expect(squat.cues?.length).toBeGreaterThan(0);
    expect(squat.mistakes).toContain('膝内扣');
    expect(squat.breathing).toContain('下蹲吸气');
    const text = [...(squat.cues ?? []), ...(squat.mistakes ?? []), squat.breathing ?? ''].join(' ');
    expect(text).not.toMatch(/自已|感气|腰绳肌|蹲蹬/);
    expect(EXERCISE_BY_ID.get('hack-squat')?.cues ?? []).toEqual([]);
    expect(EXERCISE_BY_ID.get('assisted-pullup')?.cues ?? []).toEqual([]);
    expect(EXERCISE_BY_ID.get('walking-lunge')?.cues ?? []).toEqual([]);
  });
});
