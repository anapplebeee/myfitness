import type { AppState, Profile, WeightEntry } from './types';
import { ageFromBirthYear, mifflinStJeor } from './bmr';
import { ACTIVITY_FACTORS, computeTargets, DEFAULT_POLICY, normalizeActivityFactor } from './nutrition-policy';
import { parseBusinessDate } from './units';

type ScopeProfile = Pick<Profile, 'birthYear' | 'heightCm'>;

/** 执行现有政策中能从档案判定的排除项。其余条件须由用户核对，不推断病史。 */
export function nutritionOutOfScope(
  profile: ScopeProfile,
  grams: number | undefined,
  goalGrams: number | null,
  date: string,
): boolean {
  if (profile.birthYear != null) {
    const age = ageFromBirthYear(profile.birthYear, parseBusinessDate(date));
    if (!age || !Number.isInteger(age) || age < 18) return true;
  }
  if (profile.heightCm && grams && goalGrams && goalGrams < grams) {
    const meters = profile.heightCm / 100;
    if ((goalGrams / 1000) / (meters * meters) < 18.5) return true;
  }
  return false;
}

type DraftState = Pick<AppState, 'datasetId' | 'targetKcal' | 'targetProtein' | 'bodyGoalGrams' | 'tdeeAdoption'> & {
  profile: Pick<Profile, 'heightCm' | 'sex' | 'birthYear' | 'activity'>;
};

export type NutritionChoice = 'formula' | 'protein';
export type NutritionDraft =
  | { ok: false; error: string }
  | { ok: true; revision: string; kcal: number | null; protein: number; basis: string };

/** 只创建预览，不写入状态。输入范围来自现有身体数据表单，不增加营养政策参数。 */
export function nutritionDraft(
  state: DraftState, weight: WeightEntry | null, date: string, choice: NutritionChoice,
): NutritionDraft {
  const { heightCm, sex, birthYear, activity } = state.profile;
  const { bodyGoalGrams, targetKcal, targetProtein } = state;
  const grams = weight?.grams;
  const activityFactor = normalizeActivityFactor(activity);
  const ageYears = ageFromBirthYear(birthYear, parseBusinessDate(date));
  const missing: string[] = [];
  if (!grams) missing.push('体重');
  if (choice === 'formula') {
    if (!heightCm) missing.push('身高');
    if (!sex) missing.push('性别');
    if (!activityFactor) missing.push('活动量');
    if (!ageYears) missing.push('出生年');
  }
  if (missing.length || !grams) return { ok: false, error: `还缺${missing.join('、')}，填完才能估算` };
  if (nutritionOutOfScope(state.profile, grams, bodyGoalGrams, date)) {
    return { ok: false, error: '当前资料或目标不在估算适用范围内，可继续手工记录' };
  }
  const invalid = { ok: false, error: '身体数据或目标无效，请先核对资料' } as const;
  if (!Number.isSafeInteger(grams) || grams <= 20_000 || grams > 400_000 ||
      !weight || weight.date > date ||
      (bodyGoalGrams != null && (!Number.isFinite(bodyGoalGrams) || bodyGoalGrams < 35_000 || bodyGoalGrams > 250_000))) {
    return invalid;
  }
  const revision = JSON.stringify([
    state.datasetId, choice, date, weight.id, weight.date, grams, heightCm, sex, birthYear, activity,
    bodyGoalGrams, targetKcal, targetProtein, state.tdeeAdoption,
  ]);
  const weightKg = grams / 1000;
  if (choice === 'protein') {
    const ratio = DEFAULT_POLICY.proteinPerKgDefault;
    return {
      ok: true, revision, kcal: targetKcal, protein: Math.round(weightKg * ratio),
      basis: `体重 ${weightKg} kg × ${ratio} g/kg，热量目标不变`,
    };
  }

  if (!ageYears || !heightCm || !Number.isFinite(heightCm) || heightCm < 100 || heightCm > 250 ||
      (sex !== 'female' && sex !== 'male') || !activity || !activityFactor ||
      activity < ACTIVITY_FACTORS[0]!.factor || activity > ACTIVITY_FACTORS.at(-1)!.factor) return invalid;
  const bmr = mifflinStJeor({ weightKg, heightCm, ageYears, sex });
  if (!bmr) return invalid;
  const goal = bodyGoalGrams == null || bodyGoalGrams === grams ? 'maintain' : bodyGoalGrams < grams ? 'cut' : 'bulk';
  const result = computeTargets({ bmr: bmr.bmr, activityFactor, goal, weightKg });
  if (result.blocked) return { ok: false, error: '当前目标不满足估算条件，请核对身体资料与目标' };
  const label = { maintain: '维持', cut: '减重', bulk: '增重' }[goal];
  return {
    ok: true, revision, kcal: result.kcal, protein: result.proteinG,
    basis: `按 Mifflin-St Jeor 公式、活动系数 ${activityFactor} 和${label}方向估算`,
  };
}
