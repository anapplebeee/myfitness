import { computed, reactive } from 'vue';
import { describe, expect, it } from 'vitest';
import { seedState } from '../store/seed';
import { coachExerciseRows } from './coach-progress';
import { bestSet, createSessionExercise, createSet, isValidCompleted } from './metrics';
import { trendGeometry } from './trend';
import type { Session, SetRecord } from './types';

function training(day: number, exerciseId: string, ...sets: SetRecord[]): Session {
  const date = '2026-12-' + String(day).padStart(2, '0');
  const exercise = createSessionExercise('ex' + day, exerciseId, 0, sets.length, 5, 8, 90, 2500);
  exercise.sets = sets;
  return {
    id: 's' + day, templateId: null, dayId: null, title: '合成训练', status: 'completed',
    businessDate: date, startedAt: date + 'T10:00:00Z', endedAt: date + 'T11:00:00Z',
    restEndsAt: null, note: '', exercises: [exercise],
  };
}

function work(grams: number, reps: number | null = 5): SetRecord {
  return { ...createSet('set' + grams + '-' + reps, 'work', grams, reps), status: 'completed' };
}

describe('教练页趋势与力量榜', () => {
  it('与原有逐动作计算一致，含等长卡片排序、日期、几何及首尾变化百分比', () => {
    const history = seedState().sessions.filter(isValidCompleted).reverse();
    const points = new Map<string, Array<{ date: string; kg: number }>>();
    for (const session of [...history].reverse()) {
      for (const ex of session.exercises) {
        const top = Math.max(0, ...ex.sets
          .filter((s) => s.kind !== 'warmup' && s.status === 'completed')
          .map((s) => s.loadGrams ?? 0));
        if (top === 0) continue;
        const series = points.get(ex.exerciseId) ?? [];
        series.push({ date: session.businessDate, kg: top / 1000 });
        points.set(ex.exerciseId, series);
      }
    }
    const expected = [...points].map(([exerciseId, all]) => {
      const best = bestSet(history, exerciseId);
      const recent = all.slice(-6);
      const series = recent.map((p) => p.kg);
      const first = series[0]!;
      return {
        exerciseId, bestGrams: best?.loadGrams ?? 0, lastReps: best?.reps ?? 0,
        series, dates: recent.map((p) => p.date), ...trendGeometry(series),
        changePct: series.length < 3 ? null : Math.round(((series.at(-1)! - first) / first) * 100),
      };
    }).sort((a, b) => b.series.length - a.series.length);
    expect(coachExerciseRows(history)).toEqual(expected);
  });

  it('聚合窗只展示六次；更早的最佳仍有效，修改和软删除都能重新计算', () => {
    const history = reactive(Array.from({ length: 8 }, (_, i) =>
      training(8 - i, 'bb-bench', work(i === 7 ? 100000 : 60000 - i * 1000, 5 + i))));
    const first = computed(() => coachExerciseRows(history)[0]!);
    expect(first.value.series).toEqual([55, 56, 57, 58, 59, 60]);
    expect(first.value.bestGrams).toBe(100000);
    history[7]!.exercises[0]!.sets[0]!.loadGrams = 110000;
    expect(first.value.bestGrams).toBe(110000);
    history[7]!.deletedAt = '2026-12-10';
    expect(first.value.bestGrams).toBe(60000);
    history[0]!.status = 'paused';
    expect(first.value.series).toEqual([54, 55, 56, 57, 58, 59]);
  });

  it('同重选最近场次的首个工作组；无次数可画趋势但不算 PR；辅助配重不进力量榜', () => {
    const rows = coachExerciseRows([
      training(4, 'bb-bench', work(90000, null), work(85000, 8), work(85000, 12)),
      training(3, 'bb-bench', work(85000, 6), { ...work(150000), status: 'skipped' }),
      training(2, 'assisted-pullup', work(40000, 6)),
      training(1, 'bb-bench', { ...work(140000), kind: 'warmup' }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ bestGrams: 85000, lastReps: 8, series: [85, 90], changePct: null });
    expect(rows[1]).toMatchObject({ bestGrams: 0, lastReps: 0, series: [40], changePct: null });
  });

  it('新增动作种类不会触发按每种动作重新读取整份会话历史', () => {
    let reads = 0;
    const many = Array.from({ length: 24 }, (_, i) => {
      const entry = training(24 - i, 'custom-' + i, work(50000, 5));
      const exercises = entry.exercises;
      Object.defineProperty(entry, 'exercises', { get() { reads++; return exercises; } });
      return entry;
    });
    expect(coachExerciseRows(many)).toHaveLength(many.length);
    expect(reads).toBeLessThanOrEqual(many.length * 2);
  });
});
