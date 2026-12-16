/** 教练页趋势与力量榜：一次聚合，每个动作只保存 6 个趋势点与一个历史最佳。 */
import { isValidCompleted, isWorkingSet, tracksExternalLoad } from './metrics';
import { trendGeometry, type TrendGeometry } from './trend';
import type { Session } from './types';

const TREND_SIZE = 6;

export interface ExerciseRow extends TrendGeometry {
  exerciseId: string;
  bestGrams: number;
  /** 历史最佳工作组对应的次数。 */
  lastReps: number;
  /** 最近 6 次顶组重量（kg）与业务日期，时间正序。 */
  series: number[];
  dates: string[];
  /** 不足 3 次时不展示首末变化百分比。 */
  changePct: number | null;
}

interface History {
  exerciseId: string;
  tracksBest: boolean;
  best: { grams: number; reps: number; sessionIndex: number } | null;
  series: number[];
  dates: string[];
}

/**
 * 输入沿用教练页最近在前的排序。倒序遍历保持图表点的时间顺序与同长度卡片的原始顺序。
 * 趋势只需正重量；力量榜另要求有次数且负荷口径可比，不从只有 6 个点的窗口推断 PR。
 */
export function coachExerciseRows(newestFirst: readonly Session[]): ExerciseRow[] {
  const byId = new Map<string, History>();
  const visible: History[] = [];
  for (let i = newestFirst.length - 1; i >= 0; i--) {
    const session = newestFirst[i]!;
    if (!isValidCompleted(session)) continue;
    for (const ex of session.exercises) {
      const id = ex.exerciseId;
      let row = byId.get(id);
      if (!row) {
        row = { exerciseId: id, tracksBest: tracksExternalLoad(id), best: null, series: [], dates: [] };
        byId.set(id, row);
      }
      let top = 0;
      for (const set of ex.sets) {
        if (!isWorkingSet(set) || set.loadGrams === null) continue;
        top = Math.max(top, set.loadGrams);
        if (!row.tracksBest || set.reps === null) continue;
        const best = row.best;
        // 与 bestSet(newestFirst, id) 一致：同重选最近一场，场内同重保留首组。
        if (!best || set.loadGrams > best.grams ||
            (set.loadGrams === best.grams && best.sessionIndex !== i)) {
          row.best = { grams: set.loadGrams, reps: set.reps, sessionIndex: i };
        }
      }
      if (!top) continue;
      if (!row.series.length) visible.push(row);
      if (row.series.length === TREND_SIZE) {
        row.series.shift();
        row.dates.shift();
      }
      row.series.push(top / 1000);
      row.dates.push(session.businessDate);
    }
  }

  return visible.map(({ exerciseId, best, series, dates }) => {
    const first = series[0]!;
    const last = series[series.length - 1]!;
    return {
      exerciseId,
      bestGrams: best?.grams ?? 0,
      lastReps: best?.reps ?? 0,
      series,
      dates,
      ...trendGeometry(series),
      changePct: series.length >= 3 && first > 0 ? Math.round(((last - first) / first) * 100) : null,
    };
  }).sort((a, b) => b.series.length - a.series.length);
}
