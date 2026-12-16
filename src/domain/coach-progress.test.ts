import { computed, reactive } from 'vue';
import { coachLoadGuidance, exerciseLoadGuidance } from './load-guidance';
import { TEMPLATE_BY_ID } from '../content/exercises';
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

describe('教练和训练现场：同一训练目标共用同一组事实', () => {
  const template = TEMPLATE_BY_ID.get('upper-lower-4')!;
  const target = template.days[0]!.exercises[0]!;
  const id = target.exerciseId;
  it.each([
    { label: '接近力竭', reps: [8, 8], rpe: 9.5, grams: 50000 },
    { label: '有组未达下限', reps: [8, 4], rpe: 7, grams: 45000 },
    { label: '达到上限且用力较低', reps: [8, 8], rpe: 7, grams: 52500 },
    { label: '单组', reps: [8], rpe: 7, grams: null },
    { label: '缺次数', reps: [8, 8, null], rpe: 7, grams: null },
  ])('$label', ({ reps, rpe, grams }) => {
    const sets = reps.map(n => ({ ...work(50000, n), rpe }));
    const history = [training(3, id, ...sets), { ...training(5, id, work(80000, 8)), deletedAt: '2030-01-10' }];
    const live = exerciseLoadGuidance(target, sets);
    const coach = coachLoadGuidance(template, [id], history);
    expect(live?.grams ?? null).toBe(grams);
    expect(coach).toEqual(live ? [{ exerciseId: id, ...live }] : []);
  });
  it('不为辅助配重、自重、混合重量、未知动作或计划冲突生成统一建议', () => {
    const sets = [work(50000, 8), work(50000, 8)];
    for (const exerciseId of ['assisted-pullup', 'pushup', 'plank', 'unknown']) {
      expect(exerciseLoadGuidance({ ...target, exerciseId }, sets)).toBeNull();
    }
    expect(exerciseLoadGuidance(target, [sets[0]!, work(45000, 4)])).toBeNull();
    const ambiguous = { ...template, days: [...template.days, {
      ...template.days[0]!, exercises: [{ ...target, repMax: target.repMax + 2 }],
    }] };
    expect(coachLoadGuidance(ambiguous, [id], [training(3, id, ...sets)])).toEqual([]);
    expect(coachLoadGuidance(null, [id], [training(3, id, ...sets)])).toEqual([]);
  });
});
