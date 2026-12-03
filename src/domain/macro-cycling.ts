/**
 * 训练日 / 休息日热量与碳水循环计算器。
 *
 * 原则：保持一周 7 天总热量与每日蛋白质恒定，将部分碳水预算从休息日转移到训练日，
 * 既保障力量训练表现与肌糖原恢复，又不破坏周度热量缺口或盈余目标。
 */

export interface MacroDayTarget {
  kcal: number;
  proteinGrams: number;
  carbGrams: number;
  fatGrams: number;
}

export interface MacroCyclingPlan {
  trainingDaysPerWeek: number;
  restDaysPerWeek: number;
  weeklyAvgKcal: number;
  trainingDay: MacroDayTarget;
  restDay: MacroDayTarget;
}

function buildDayMacros(kcal: number, proteinGrams: number, fatRatio: number): MacroDayTarget {
  const safeKcal = Math.max(1200, Math.round(kcal));
  const protein = Math.max(40, Math.round(proteinGrams));
  const proteinKcal = protein * 4;
  // 脂肪下限 0.20 保障激素健康，上限 0.35
  const clampedFatRatio = Math.min(0.35, Math.max(0.2, fatRatio));
  const fatKcal = Math.min(Math.max(0, safeKcal - proteinKcal), safeKcal * clampedFatRatio);
  const fat = Math.round(fatKcal / 9);
  const remainingKcal = Math.max(0, safeKcal - protein * 4 - fat * 9);
  const carb = Math.round(remainingKcal / 4);
  return {
    kcal: protein * 4 + carb * 4 + fat * 9,
    proteinGrams: protein,
    carbGrams: carb,
    fatGrams: fat,
  };
}

/**
 * 计算周热量守恒的训练日/休息日营养循环目标。
 * @param input.dailyAvgKcal 每日平均目标热量（kcal）
 * @param input.proteinGrams 每日蛋白质目标（g，训练日与休息日保持稳定）
 * @param input.trainingDaysPerWeek 每周力量训练天数（1–6；0 或 7 天时不循环）
 * @param input.boostPct 训练日相对周均热量的上浮比例（默认 0.10，即 +10%）
 */
export function computeMacroCycling(input: {
  dailyAvgKcal: number;
  proteinGrams: number;
  trainingDaysPerWeek: number;
  boostPct?: number;
  fatRatio?: number;
}): MacroCyclingPlan {
  const avg = Math.max(1200, Math.round(input.dailyAvgKcal));
  const trainDays = Math.min(7, Math.max(0, Math.round(input.trainingDaysPerWeek)));
  const restDays = 7 - trainDays;
  const fatRatio = input.fatRatio ?? 0.25;

  if (trainDays === 0 || restDays === 0) {
    const flat = buildDayMacros(avg, input.proteinGrams, fatRatio);
    return {
      trainingDaysPerWeek: trainDays,
      restDaysPerWeek: restDays,
      weeklyAvgKcal: flat.kcal,
      trainingDay: flat,
      restDay: flat,
    };
  }

  const boost = Math.min(0.2, Math.max(0, input.boostPct ?? 0.1));
  const trainKcalRaw = avg * (1 + boost);
  // 严格保证周总热量守恒：trainDays * trainKcal + restDays * restKcal === 7 * avg
  const restKcalRaw = (7 * avg - trainDays * trainKcalRaw) / restDays;

  // 休息日不低于 1200 kcal 安全底线；若触发底线则反向重算训练日热量
  const restKcal = Math.max(1200, Math.round(restKcalRaw));
  const trainKcal = Math.round((7 * avg - restDays * restKcal) / trainDays);

  const trainingDay = buildDayMacros(trainKcal, input.proteinGrams, Math.max(0.2, fatRatio - 0.03));
  const restDay = buildDayMacros(restKcal, input.proteinGrams, Math.min(0.32, fatRatio + 0.03));
  const weeklyAvgKcal = Math.round((trainingDay.kcal * trainDays + restDay.kcal * restDays) / 7);

  return {
    trainingDaysPerWeek: trainDays,
    restDaysPerWeek: restDays,
    weeklyAvgKcal,
    trainingDay,
    restDay,
  };
}
