import { describe, expect, it } from 'vitest';
import { estimateAdaptiveTdee, type AdaptiveTdeeInput, type AdaptiveTdeeResult } from './adaptive-tdee';
import {
  adoptAdaptiveTdee,
  canAdoptAdaptiveTdee,
  isActiveTdeeAdoption,
  revertAdoptedTdee,
} from './adopt-tdee';

const END = '2026-10-28';

function daysAgo(n: number): string {
  const d = new Date(`${END}T12:00:00`);
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function makeInput(opts: {
  days: number;
  startKg: number;
  endKg: number;
  intake: number;
  loggedDays?: number;
}): AdaptiveTdeeInput {
  const weights = [
    { date: daysAgo(opts.days - 1), grams: opts.startKg * 1000 },
    { date: daysAgo(0), grams: opts.endKg * 1000 },
  ];
  const logged = opts.loggedDays ?? opts.days;
  const intakeByDate = Array.from({ length: logged }, (_, i) => ({
    date: daysAgo(i),
    kcal: opts.intake,
  }));
  return { weights, intakeByDate, endDate: END, windowDays: 28 };
}

const blockedBase: AdaptiveTdeeResult = {
  maintenanceKcal: null,
  weightDeltaKg: 0,
  weeklyChangeKg: 0,
  avgIntakeKcal: 0,
  loggedDays: 1,
  spanDays: 3,
  blocked: 'too-few-logged-days',
};

describe('采纳自适应 TDEE', () => {
  it('数据可信时把维持热量设为当前目标，并记下撤销所需的旧值', () => {
    const result = estimateAdaptiveTdee(makeInput({ days: 28, startKg: 80, endKg: 78, intake: 2000 }));
    expect(canAdoptAdaptiveTdee(result)).toBe(true);
    const decision = adoptAdaptiveTdee({ result, currentKcal: 2300, adoptedAt: '2026-10-28T12:00:00.000Z' });
    expect(decision.ok).toBe(true);
    if (!decision.ok) return;
    expect(decision.adoption.kcal).toBe(result.maintenanceKcal);
    expect(decision.adoption.previousKcal).toBe(2300);
    expect(decision.adoption.spanDays).toBe(result.spanDays);
    expect(isActiveTdeeAdoption(decision.adoption, decision.adoption.kcal)).toBe(true);
  });

  it('原先没有目标也可以采纳，撤销后回到未设置', () => {
    const result = estimateAdaptiveTdee(makeInput({ days: 28, startKg: 80, endKg: 78, intake: 2000 }));
    const decision = adoptAdaptiveTdee({ result, currentKcal: null, adoptedAt: '2026-10-28T12:00:00.000Z' });
    expect(decision.ok).toBe(true);
    if (!decision.ok) return;
    const reverted = revertAdoptedTdee(decision.adoption, decision.adoption.kcal);
    expect(reverted).toEqual({ ok: true, nextKcal: null });
  });

  it('饮食天数不够时拒绝采纳，并说明缺什么', () => {
    const result = estimateAdaptiveTdee(
      makeInput({ days: 28, startKg: 80, endKg: 78, intake: 2000, loggedDays: 3 }),
    );
    expect(canAdoptAdaptiveTdee(result)).toBe(false);
    const decision = adoptAdaptiveTdee({ result, currentKcal: 2000, adoptedAt: '2026-10-28T12:00:00.000Z' });
    expect(decision.ok).toBe(false);
    if (decision.ok) return;
    expect(decision.error).toContain('记了饮食');
    expect(decision.error).toContain('10');
  });

  it('体重记录不足时拒绝采纳，不改目标', () => {
    const decision = adoptAdaptiveTdee({
      result: { ...blockedBase, blocked: 'no-weight-data', loggedDays: 0, spanDays: 0 },
      currentKcal: 2000,
      adoptedAt: '2026-10-28T12:00:00.000Z',
    });
    expect(decision.ok).toBe(false);
    if (decision.ok) return;
    expect(decision.error).toContain('体重');
  });

  it('目标被手改后不能再按这次采纳撤销，避免覆盖后来的修改', () => {
    const result = estimateAdaptiveTdee(makeInput({ days: 28, startKg: 80, endKg: 78, intake: 2000 }));
    const decision = adoptAdaptiveTdee({ result, currentKcal: 2300, adoptedAt: '2026-10-28T12:00:00.000Z' });
    expect(decision.ok).toBe(true);
    if (!decision.ok) return;
    const reverted = revertAdoptedTdee(decision.adoption, decision.adoption.kcal! + 50);
    expect(reverted.ok).toBe(false);
    expect(isActiveTdeeAdoption(decision.adoption, decision.adoption.kcal! + 50)).toBe(false);
  });

  it('没有采纳记录时不能撤销', () => {
    expect(revertAdoptedTdee(undefined, 2000).ok).toBe(false);
  });
});
