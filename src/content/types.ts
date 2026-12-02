/** 内容库类型：模板与动作的结构定义。 */

import type { MuscleGroup, TrackingMode, LoadConvention } from '../domain/types';

export interface Exercise {
  id: string;
  name: string;
  alias?: string[];
  group: MuscleGroup;
  /** 协同/次级肌群（按 0.5 有效组权重计入肌群容量与恢复计算）。 */
  secondaryGroups?: MuscleGroup[];
  equipment: string;
  mode: TrackingMode;
  load: LoadConvention;
  implementCount?: number;
  /** 姿势要点。旧数据只有这一栏扁平要领，继续作为姿势要点展示。 */
  cues?: string[];
  /** 常见错误。 */
  mistakes?: string[];
  /** 呼吸提示。 */
  breathing?: string;
  alternatives?: string[];
}

export interface PlanExercise {
  exerciseId: string;
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  incrementGrams: number;
  /** 超级组编号；缺省为独立动作。同一训练日里至少两个动作共享才生效。 */
  supersetId?: string;
  /** 计划/参考重量（克）。用于计划卡展示与无历史时的预填，不是必须完成的处方。 */
  prescribedLoadGrams?: number | null;
  /** 计时动作的参考时长（秒），例如平板上次 40 秒。 */
  prescribedDurationSeconds?: number | null;
  /** 补充说明，如「一对 12.5 kg」「每只 10 kg」「自重」。 */
  loadNote?: string;
  /** 次数按每侧计，例如保加利亚分腿蹲 3×8/侧。 */
  perSide?: boolean;
  /** 意向重量（克）。须服从「同一重量连续两次打满再加」，不会自动跳档。 */
  nextTargetLoadGrams?: number | null;
  /** 计时动作的意向时长（秒）。 */
  nextTargetDurationSeconds?: number | null;
  /** 下次目标说明，如「建议先 37.5」「下次先守 45」。 */
  nextTargetNote?: string;
  /** 计划保留该动作，但开训时跳过，不在本场用替代动作补量。 */
  skip?: boolean;
  /** 跳过原因，例如「无器械则跳过」。 */
  skipNote?: string;
}

export interface PlanDay {
  id: string;
  title: string;
  /** 0 = 周一 …… 6 = 周日。有 date 时必须与该日星期一致。 */
  slot: number;
  /**
   * 一次性排期的业务日期（YYYY-MM-DD）。
   * 有此字段时只在这一天生成发生项，不按 slot 每周重复。
   */
  date?: string;
  /** 只有标题、没有动作清单的占位日。不可开训。 */
  placeholder?: boolean;
  exercises: PlanExercise[];
}

export interface Template {
  id: string;
  title: string;
  subtitle: string;
  daysPerWeek: number;
  level: 'beginner' | 'intermediate';
  equipment: 'gym' | 'home' | 'minimal';
  version: number;
  progression: string;
  days: PlanDay[];
  /** 计划适用起始日（含）。缺省表示不限制。 */
  effectiveFrom?: string;
  /** 计划适用截止日（含）。超过此日不再预建发生项。 */
  effectiveTo?: string;
}

export interface Food {
  id: string;
  name: string;
  alias?: string[];
  group: 'protein' | 'carb' | 'fat' | 'veg' | 'dairy' | 'fruit' | 'snack';
  kcal: number;
  protein: number;
  carb: number;
  fat: number;
  portion: { label: string; grams: number };
}
