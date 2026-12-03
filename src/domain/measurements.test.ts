import { describe, expect, it } from 'vitest';
import { assessWaistToHeight, computeMeasurementDelta, waistToHipRatio } from './measurements';

describe('身体围度与腰身高比 (measurements)', () => {
  it('正确计算腰身高比与分区', () => {
    const ok = assessWaistToHeight(82, 178);
    expect(ok?.whtr).toBe(0.46);
    expect(ok?.zone).toBe('healthy');

    const elevated = assessWaistToHeight(95, 178);
    expect(elevated?.zone).toBe('elevated');
    expect(assessWaistToHeight(0, 178)).toBeNull();
  });

  it('正确计算腰臀比', () => {
    expect(waistToHipRatio(80, 100)).toBe(0.8);
    expect(waistToHipRatio(80, 0)).toBeNull();
  });

  it('按日期排序计算围度变化量', () => {
    const delta = computeMeasurementDelta([
      { id: '2', date: '2026-12-01', waistCm: 81.2, armCm: 36.5, bodyFatPct: 16.0 },
      { id: '1', date: '2026-11-01', waistCm: 84.5, armCm: 36.2, bodyFatPct: 17.8 },
    ]);
    expect(delta).toEqual({
      fromDate: '2026-11-01',
      toDate: '2026-12-01',
      waistDeltaCm: -3.3,
      chestDeltaCm: null,
      hipDeltaCm: null,
      armDeltaCm: 0.3,
      thighDeltaCm: null,
      bodyFatDeltaPct: -1.8,
    });
  });
});
