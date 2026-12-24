/**
 * 中周期疲劳检测与自动减载（Deload）建议。
 *
 * 对标 RP Hypertrophy 的 4–6 周累积 + 1 周减载周期：
 * - 连续 4 周及以上保持高强度/高容量训练且平均 RPE ≥ 9.0；
 * - 或连续 5 周及以上未减载且周有效工作组持续处于高位（≥ 35 组/周）；
 * 减载处方：工作组数减半（0.5×），负荷保持 85% 以维持神经募集并快速清除疲劳。
 */

import type { Session } from './types';
import { isWorkSetKind } from './types';
import { isValidCompleted } from './metrics';
import { mondayOf } from './plan';
import { addDays } from './units';

export interface DeloadRecommendation {
  recommended: boolean;
  consecutiveHardWeeks: number;
  recentAvgRpe: number | null;
  reason: string;
  prescription: {
    volumeFactor: number;
    loadFactor: number;
    summary: string;
  } | null;
}

const HARD_WEEK_MIN_SETS = 20;
const HIGH_RPE_THRESHOLD = 9.0;

export function evaluateDeloadNeed(
  sessions: readonly Session[],
  referenceDate: string,
): DeloadRecommendation {
  const currentMonday = mondayOf(referenceDate);
  const completed = sessions.filter((s) => isValidCompleted(s));

  let consecutiveHardWeeks = 0;
  let currentWeekSets = 0;
  const recentRpes: number[] = [];

  // 向前最多回溯 6 个自然周（含本周）
  for (let w = 0; w < 6; w += 1) {
    const start = addDays(currentMonday, -7 * w);
    const end = addDays(start, 7);
    let weekSets = 0;
    const weekRpes: number[] = [];

    for (const s of completed) {
      if (s.businessDate < start || s.businessDate >= end) continue;
      for (const ex of s.exercises) {
        for (const set of ex.sets) {
          if (isWorkSetKind(set.kind) && set.status === 'completed') {
            weekSets += 1;
            if (typeof set.rpe === 'number' && Number.isFinite(set.rpe) && set.rpe > 0) {
              weekRpes.push(set.rpe);
            }
          }
        }
      }
    }

    if (w === 0) currentWeekSets = weekSets;

    // 本周刚开局可能还没练满，跳过本周的 0 组不打断连续计数
    if (w === 0 && weekSets < HARD_WEEK_MIN_SETS) {
      recentRpes.push(...weekRpes);
      continue;
    }

    if (weekSets >= HARD_WEEK_MIN_SETS) {
      consecutiveHardWeeks += 1;
      if (w <= 2) recentRpes.push(...weekRpes);
    } else {
      break;
    }
  }

  const recentAvgRpe =
    recentRpes.length >= 3
      ? Math.round((recentRpes.reduce((a, b) => a + b, 0) / recentRpes.length) * 10) / 10
      : null;

  const highRpeFatigue = consecutiveHardWeeks >= 4 && recentAvgRpe !== null && recentAvgRpe >= HIGH_RPE_THRESHOLD;
  const longAccumulation = consecutiveHardWeeks >= 5;
  /*
   * 本周已经练了但明显低于累积阈值：大概率正在执行减载。
   * 原实现只看之前 1–5 周，用户按建议减载的当周仍会显示"建议减载"。
   */
  const likelyDeloading = consecutiveHardWeeks >= 4 && currentWeekSets > 0 && currentWeekSets < HARD_WEEK_MIN_SETS;

  if ((highRpeFatigue || longAccumulation) && !likelyDeloading) {
    const reason = highRpeFatigue
      ? `已连续 ${consecutiveHardWeeks} 周高强度累积，且近期平均 RPE 达 ${recentAvgRpe}，建议安排 1 周减载`
      : `已连续 ${consecutiveHardWeeks} 周保持系统训练未减载，建议下周安排 1 周主动恢复`;
    return {
      recommended: true,
      consecutiveHardWeeks,
      recentAvgRpe,
      reason,
      prescription: {
        volumeFactor: 0.5,
        loadFactor: 0.85,
        summary: '工作组数减半，重量降至常规的 85%，保留 3–4 次余力（RPE 6–7）',
      },
    };
  }

  return {
    recommended: false,
    consecutiveHardWeeks,
    recentAvgRpe,
    reason:
      likelyDeloading
        ? `本周目前 ${currentWeekSets} 组，低于累积阈值；如已在减载，保持恢复节奏即可`
        : consecutiveHardWeeks > 0
          ? `当前处于第 ${consecutiveHardWeeks} 周累积期，恢复空间充足`
          : '近期训练量尚低，按正常计划推进即可',
    prescription: null,
  };
}
