import { describe, expect, it } from 'vitest';
import { trainDayChip, type PlanDayInfo } from './trainStatus';

const short = (d: string) => d.slice(5);

function info(status: PlanDayInfo['status'], movedTo: string | null = null): PlanDayInfo {
  return { status, occurrenceId: 'o1', movedTo, sessionId: status === 'done' ? 's1' : null };
}

describe('trainDayChip', () => {
  it('已完成用成功色，今天用主行动色，已豁免保持中性', () => {
    expect(trainDayChip(info('done'), '2026-11-27', short)).toEqual({ text: '已完成', cls: 'chip--success' });
    expect(trainDayChip(info('open'), '2026-11-27', short)).toEqual({ text: '今天', cls: 'chip--on' });
    expect(trainDayChip(info('excused'), '2026-11-27', short)).toEqual({ text: '已豁免', cls: '' });
  });

  it('错过的计划日写未完成，而不是只给一个日期', () => {
    expect(trainDayChip(info('later', '2026-11-23'), '2026-11-27', short)).toEqual({
      text: '未完成',
      cls: 'chip--warn',
    });
  });

  it('尚未到来的顺延项显示日期', () => {
    expect(trainDayChip(info('later', '2026-11-30'), '2026-11-27', short)?.text).toBe('11-30');
  });
});
