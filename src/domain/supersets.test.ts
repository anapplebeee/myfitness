import { describe, expect, it } from 'vitest';
import type { SessionExercise, SetRecord } from './types';
import {
  allocateSupersetId,
  canToggleSuperset,
  closedWorkRounds,
  isInSuperset,
  nextExerciseIndexAfterSet,
  pairRestSeconds,
  pruneSupersets,
  restSecondsAfterSet,
  shouldStartRestAfterSet,
  SUPERSET_PREFIX,
  supersetHint,
  supersetLetters,
  supersetMembers,
  toggleSupersetWithNeighbor,
} from './supersets';

function work(id: string, status: SetRecord['status'] = 'planned'): SetRecord {
  return {
    id,
    kind: 'work',
    status,
    loadGrams: status === 'completed' ? 60000 : null,
    reps: status === 'completed' ? 8 : null,
    durationSeconds: null,
    distanceMeters: null,
    rpe: null,
    completedAt: status === 'completed' ? '2026-11-27T10:00:00.000Z' : null,
  };
}

function warmup(id: string, status: SetRecord['status'] = 'planned'): SetRecord {
  return { ...work(id, status), kind: 'warmup', loadGrams: 20000, reps: 5 };
}

function ex(
  exerciseId: string,
  sets: SetRecord[],
  restSeconds = 90,
  supersetId?: string,
): SessionExercise {
  return {
    id: `se_${exerciseId}`,
    exerciseId,
    order: 0,
    targetSets: sets.filter((s) => s.kind === 'work').length,
    repMin: 8,
    repMax: 12,
    restSeconds,
    incrementGrams: 2500,
    sets,
    ...(supersetId ? { supersetId } : {}),
  };
}

it('同名分段只按本次组 ID 取休息时间，不误用另一个动作段', () => {
  const work = (id: string): SetRecord => ({
    id, status: 'completed', kind: 'work', loadGrams: 9000, reps: 6,
    durationSeconds: null, distanceMeters: null, rpe: null, completedAt: null,
  });
  const blocks = [
    { exerciseId: 'bb-bench', restSeconds: 90, sets: [work('one')] },
    { exerciseId: 'bb-bench', restSeconds: 150, sets: [work('two')] },
  ];
  expect(shouldStartRestAfterSet(blocks, 'bb-bench', 'two')).toBe(true);
  expect(restSecondsAfterSet(blocks, 'bb-bench', 'two')).toBe(150);
  expect(restSecondsAfterSet(blocks, 'bb-bench', 'missing')).toBe(0);
});

describe('超级组标记', () => {
  it('分配的编号带前缀且互不重复', () => {
    const a = allocateSupersetId();
    const b = allocateSupersetId([a]);
    expect(a.startsWith(SUPERSET_PREFIX)).toBe(true);
    expect(b).not.toBe(a);
  });

  it('只有两个及以上动作共享编号才算超级组；旧数据没有字段则不受影响', () => {
    const a = ex('bb-bench', [work('s1')], 90);
    const b = ex('db-bench', [work('s2')], 90);
    expect(supersetMembers([a, b], undefined)).toEqual([]);
    expect(isInSuperset([a, b], a)).toBe(false);
    expect(canToggleSuperset([a], 0)).toBe(false);
    expect(canToggleSuperset([a, b], 0)).toBe(true);

    const grouped = toggleSupersetWithNeighbor([a, b], 1, 'ss-ab');
    expect(grouped[0]!.supersetId).toBe('ss-ab');
    expect(grouped[1]!.supersetId).toBe('ss-ab');
    expect(isInSuperset(grouped, grouped[0]!)).toBe(true);
    expect(supersetLetters(grouped).get('ss-ab')).toBe('A');
  });

  it('可把第三个动作并入已有组，退出后人数不足则清掉标记', () => {
    let list = toggleSupersetWithNeighbor(
      [ex('a', [work('1')]), ex('b', [work('2')]), ex('c', [work('3')])],
      1,
      'ss-1',
    );
    list = toggleSupersetWithNeighbor(list, 2, 'ss-2');
    expect(list.every((item) => item.supersetId === 'ss-1')).toBe(true);

    list = toggleSupersetWithNeighbor(list, 1, 'ss-x');
    // b 退出后 a 与 c 仍同组
    expect(list[1]!.supersetId).toBeUndefined();
    expect(list[0]!.supersetId).toBe('ss-1');
    expect(list[2]!.supersetId).toBe('ss-1');

    list = toggleSupersetWithNeighbor(list, 0, 'ss-x');
    expect(list.every((item) => item.supersetId === undefined)).toBe(true);
  });

  it('人数不足 2 的孤立标记会被清理', () => {
    const lone = [ex('a', [work('1')], 90, 'ss-z')];
    expect(pruneSupersets(lone)[0]!.supersetId).toBeUndefined();
  });
});

describe('成对休息（组间不休，成对后再休）', () => {
  it('独立动作完成后仍立即休息，且沿用自己的休息秒数', () => {
    const list = [ex('bb-squat', [work('w1', 'completed')], 120)];
    expect(shouldStartRestAfterSet(list, 'bb-squat', 'w1')).toBe(true);
    expect(restSecondsAfterSet(list, 'bb-squat', 'w1')).toBe(120);
  });

  it('超级组第一动作完成对应组后不休息，切到下一动作；两个都完成后才休息', () => {
    const list = [
      ex('bb-bench', [work('b1', 'completed'), work('b2')], 60, 'ss-a'),
      ex('db-bench', [work('f1'), work('f2')], 90, 'ss-a'),
    ];
    expect(shouldStartRestAfterSet(list, 'bb-bench', 'b1')).toBe(false);
    expect(nextExerciseIndexAfterSet(list, 0)).toBe(1);

    list[1]!.sets[0]!.status = 'completed';
    expect(shouldStartRestAfterSet(list, 'db-bench', 'f1')).toBe(true);
    expect(restSecondsAfterSet(list, 'db-bench', 'f1')).toBe(90);
    expect(nextExerciseIndexAfterSet(list, 1)).toBe(0);
  });

  it('三个动作的超级组要到第三个完成这一轮才休息', () => {
    const list = [
      ex('a', [work('a1', 'completed')], 60, 'ss-t'),
      ex('b', [work('b1', 'completed')], 75, 'ss-t'),
      ex('c', [work('c1', 'completed')], 80, 'ss-t'),
    ];
    const mid = [
      ex('a', [work('a1', 'completed')], 60, 'ss-t'),
      ex('b', [work('b1', 'completed')], 75, 'ss-t'),
      ex('c', [work('c1')], 80, 'ss-t'),
    ];
    expect(shouldStartRestAfterSet(mid, 'b', 'b1')).toBe(false);
    expect(shouldStartRestAfterSet(list, 'c', 'c1')).toBe(true);
    expect(restSecondsAfterSet(list, 'c', 'c1')).toBe(80);
  });

  it('跳过也算结束这一轮，热身组仍按原来的规则休息', () => {
    const list = [
      ex('bb-bench', [work('b1', 'skipped'), work('b2')], 90, 'ss-a'),
      ex('db-bench', [work('f1', 'completed'), work('f2')], 90, 'ss-a'),
    ];
    expect(shouldStartRestAfterSet(list, 'db-bench', 'f1')).toBe(true);

    const withWarm = [
      ex('bb-bench', [warmup('wu1', 'completed'), work('b1')], 90, 'ss-a'),
      ex('db-bench', [work('f1')], 90, 'ss-a'),
    ];
    expect(shouldStartRestAfterSet(withWarm, 'bb-bench', 'wu1')).toBe(true);
    expect(closedWorkRounds(withWarm[0]!)).toBe(0);
  });

  it('提示文案说明组间不休息，并给出成对后的休息秒数', () => {
    const list = [
      ex('bb-bench', [work('b1')], 60, 'ss-a'),
      ex('db-bench', [work('f1')], 90, 'ss-a'),
      ex('bb-squat', [work('s1')], 120),
    ];
    expect(supersetHint(list, 0)).toBe('超级组 A · 组间不休息，成对后休息 90 秒');
    expect(supersetHint(list, 2)).toBeNull();
    expect(pairRestSeconds(list, 'ss-a')).toBe(90);
  });
});
