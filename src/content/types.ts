/** 内容库类型：模板与动作的结构定义。 */

// 动作库、训练记录和备份必须共用一个动作定义，避免各自增加字段后失去往返语义。
export type { Exercise } from '../domain/types';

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
  /** 计时动作的参考时长（秒）。 */
  prescribedDurationSeconds?: number | null;
  /** 补充说明，如单只或合计负荷。 */
  loadNote?: string;
  /** 次数按每侧计。 */
  perSide?: boolean;
  /** 意向重量（克）。须服从「同一重量连续两次打满再加」，不会自动跳档。 */
  nextTargetLoadGrams?: number | null;
  /** 计时动作的意向时长（秒）。 */
  nextTargetDurationSeconds?: number | null;
  /** 下次目标说明，不自动改写当前重量。 */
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
