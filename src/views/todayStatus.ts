/**
 * 今日页英雄区文案。
 *
 * 从 TodayView 抽出，避免只能靠端到端才能发现
 * 「已完成还在说开始训练」这类状态和按钮对不上的问题。
 */
import type { TodayState } from '../domain/today';

export function todayHeroTitle(state: TodayState, sessionTitle?: string | null): string {
  const name = sessionTitle?.trim();
  switch (state) {
    case 'live':
      return name || '训练进行中';
    case 'done':
      return name || '今天已有记录';
    case 'partial':
      return name || '今天部分完成';
    case 'moved':
      return name || '今天这项已顺延';
    case 'rest':
      return '今天没有安排';
    case 'planned':
      return name || '今天的训练';
    default:
      return '把这一组，记下来';
  }
}

export function todayHeroPrimaryLabel(state: TodayState): string {
  switch (state) {
    case 'live':
      return '继续训练';
    case 'done':
      return '查看这次训练';
    case 'partial':
      return '继续这场';
    case 'moved':
      return '看本周安排';
    case 'rest':
      return '自由训练';
    default:
      return '开始训练';
  }
}

export function todayHeroSecondaryLabel(state: TodayState): string {
  return state === 'done' || state === 'partial' ? '再练一场' : '空白训练';
}
