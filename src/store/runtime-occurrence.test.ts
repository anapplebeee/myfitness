import { describe, expect, it } from 'vitest';
import type { AppState } from '../domain/types';
import type { PlannedOccurrence } from '../domain/week';
import { planOccurrenceForDay } from './runtime';

const WEEK = '2026-11-02'; // 周一

function occ(id: string, scheduledDate: string, disposition: PlannedOccurrence['disposition'] = 'scheduled'): PlannedOccurrence {
  return {
    id,
    planVersionId: 'custom@v1',
    weekStart: WEEK,
    originalDate: '2026-10-26',
    scheduledDate,
    slotId: 'custom-day1',
    title: id,
    exerciseIds: [],
    disposition,
  };
}

function stateWith(occurrences: PlannedOccurrence[]): AppState {
  return { occurrences } as unknown as AppState;
}

describe('planOccurrenceForDay：同 slot 的跨周顺延项不遮蔽下周正常安排', () => {
  const moved = occ('moved', '2026-11-02');
  const regular = occ('regular', '2026-11-08');
  const state = stateWith([moved, regular]);

  it('当天有精确 scheduled 项时优先返回它', () => {
    expect(planOccurrenceForDay(state, 'custom', 'day1', '2026-11-02', { ignoreDate: true })?.id).toBe('moved');
  });

  it('midweek 或周日 ignoreDate 时返回最近的正常安排而不是更早的顺延项', () => {
    expect(planOccurrenceForDay(state, 'custom', 'day1', '2026-11-04', { ignoreDate: true })?.id).toBe('regular');
    expect(planOccurrenceForDay(state, 'custom', 'day1', '2026-11-08', { ignoreDate: true })?.id).toBe('regular');
  });

  it('不忽略日期时只匹配当天安排', () => {
    expect(planOccurrenceForDay(state, 'custom', 'day1', '2026-11-04')?.id ?? null).toBeNull();
    expect(planOccurrenceForDay(state, 'custom', 'day1', '2026-11-08')?.id).toBe('regular');
  });

  it('顺延项已取消时不再遮蔽正常安排', () => {
    const cancelled = stateWith([occ('moved', '2026-11-02', 'cancelled'), regular]);
    expect(planOccurrenceForDay(cancelled, 'custom', 'day1', '2026-11-02', { ignoreDate: true })?.id).toBe('regular');
  });

  it('没有 scheduled 项时 ignoreDate 仍能返回当天精确项或后续历史项', () => {
    const disposed = stateWith([
      occ('moved', '2026-11-02', 'excused'),
      occ('regular', '2026-11-08', 'cancelled'),
    ]);
    expect(planOccurrenceForDay(disposed, 'custom', 'day1', '2026-11-02', { ignoreDate: true, includeDisposed: true })?.id).toBe('moved');
    expect(planOccurrenceForDay(disposed, 'custom', 'day1', '2026-11-05', { ignoreDate: true, includeDisposed: true })?.id).toBe('regular');
  });
});