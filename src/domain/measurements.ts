/**
 * 身体围度与体成分趋势（腰围 / 胸围 / 臀围 / 臂围 / 大腿围 / 体脂率）。
 *
 * 减脂期单看体重容易被水分与糖原波动误导；腰围与腰身高比（WHtR）是比体重更稳定的
 * 内脏脂肪与减脂进度指标（WHtR < 0.50 通常为健康代谢区间）。
 */

export interface BodyMeasurement {
  id: string;
  /** 业务日期 YYYY-MM-DD */
  date: string;
  /** 腰围（厘米） */
  waistCm?: number | null;
  /** 臀围（厘米） */
  hipCm?: number | null;
  /** 胸围（厘米） */
  chestCm?: number | null;
  /** 臂围（厘米） */
  armCm?: number | null;
  /** 大腿围（厘米） */
  thighCm?: number | null;
  /** 体脂率（%，如 16.5） */
  bodyFatPct?: number | null;
  note?: string;
}

export type WhtrZone = 'lean' | 'healthy' | 'elevated' | 'high';

export interface WaistHealthAssessment {
  whtr: number;
  zone: WhtrZone;
  label: string;
}

export interface MeasurementDelta {
  fromDate: string;
  toDate: string;
  waistDeltaCm: number | null;
  chestDeltaCm: number | null;
  hipDeltaCm: number | null;
  armDeltaCm: number | null;
  thighDeltaCm: number | null;
  bodyFatDeltaPct: number | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 计算腰身高比（WHtR = 腰围 / 身高）及风险分区。 */
export function assessWaistToHeight(waistCm: number, heightCm: number): WaistHealthAssessment | null {
  if (!Number.isFinite(waistCm) || !Number.isFinite(heightCm) || waistCm <= 30 || heightCm <= 80) {
    return null;
  }
  const whtr = round2(waistCm / heightCm);
  if (whtr < 0.43) return { whtr, zone: 'lean', label: '偏瘦/低脂区间' };
  if (whtr < 0.5) return { whtr, zone: 'healthy', label: '健康理想区间 (< 0.50)' };
  if (whtr < 0.58) return { whtr, zone: 'elevated', label: '轻度偏高，建议继续减脂' };
  return { whtr, zone: 'high', label: '偏高，优先控制腰围与内脏脂肪' };
}

/** 计算腰臀比（WHR = 腰围 / 臀围）。 */
export function waistToHipRatio(waistCm: number, hipCm: number): number | null {
  if (!Number.isFinite(waistCm) || !Number.isFinite(hipCm) || waistCm <= 30 || hipCm <= 40) {
    return null;
  }
  return round2(waistCm / hipCm);
}

function diffOpt(latest: number | null | undefined, earliest: number | null | undefined): number | null {
  if (typeof latest !== 'number' || typeof earliest !== 'number') return null;
  if (!Number.isFinite(latest) || !Number.isFinite(earliest)) return null;
  return round1(latest - earliest);
}

/** 计算一组围度记录从最早到最近的变化量（正数=增长，负数=缩减）。 */
export function computeMeasurementDelta(records: readonly BodyMeasurement[]): MeasurementDelta | null {
  if (records.length < 2) return null;
  const sorted = records.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  return {
    fromDate: first.date,
    toDate: last.date,
    waistDeltaCm: diffOpt(last.waistCm, first.waistCm),
    chestDeltaCm: diffOpt(last.chestCm, first.chestCm),
    hipDeltaCm: diffOpt(last.hipCm, first.hipCm),
    armDeltaCm: diffOpt(last.armCm, first.armCm),
    thighDeltaCm: diffOpt(last.thighCm, first.thighCm),
    bodyFatDeltaPct: diffOpt(last.bodyFatPct, first.bodyFatPct),
  };
}
