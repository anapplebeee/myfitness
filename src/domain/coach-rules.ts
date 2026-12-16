import { activePlan, coachingCatalog, parseCoachReply, unitFor, WEEK, type Parsed, type TrainingReply } from './coach-conversation';
import { parseTrainingRequest, type TrainingConstraints, type TrainingRequest } from './coach-constraints';
import type { ReviewArea } from './coach-review';
import type { AppState } from './types';

const clarification = (text: string): Parsed => ({ ok: true, reply: { kind: 'question', text } });
const usesActive = (question: string) => /当前计划|现有计划|原计划/.test(question);

export function readTrainingRequest(
  question: string, state: Readonly<AppState>, constraints: TrainingConstraints, previous?: TrainingReply,
): TrainingRequest {
  const active = usesActive(question) ? activePlan(state) : null;
  return parseTrainingRequest(question, constraints, active
    ? active.days.map(d => d.slot + 1) : previous?.days.map(d => d.weekday));
}

type NutritionRequest = { ok: true; proteinOnly: boolean } | { ok: false; question: string };

/** 本机公式会同时更新两项目标。不能把“只改热量”或“不动蛋白”解释成另一种写入。 */
export function readNutritionRequest(input: string): NutritionRequest {
  const text = input.normalize('NFKC').replace(/\s+/g, '');
  if (/伤|痛|疾|病|怀孕|哺乳|用药|手术|康复|绝食|断食|极端/.test(text)) {
    return { ok: false, question: '教练不能评估特殊身体情况，请先向专业人员确认。' };
  }
  if (/食谱|菜单|午餐|晚餐|早餐|吃什么/.test(text)) {
    return { ok: false, question: '这里只能估算每日热量和蛋白目标，不能生成菜单或填写饮食日记。' };
  }
  // 只接受完整的字段选择。不能从一句否定、指定数值或复合条件中截取关键词。
  const scope = text.replace(/^(?:请)?(?:帮我|给我)?/, '').replace(/[。.!?]+$/, '');
  if (/^(?:重新)?(?:估算|计算|调整|更新|重算)?(?:每日)?(?:饮食目标|热量(?:和|与|、)蛋白(?:质)?(?:目标)?)$/.test(scope)) {
    return { ok: true, proteinOnly: false };
  }
  const single = /^(?:只|仅)(?:重新)?(?:估算|计算|调整|更新|重算|改)蛋白(?:质)?(?:目标)?$/;
  const retained = /^(?:保留热量|热量不变|热量不要改|保持热量不变),(?:只|仅)?(?:重新)?(?:估算|计算|调整|更新|重算|改)蛋白(?:质)?(?:目标)?$/;
  if (scope === '蛋白参考' || single.test(scope) || retained.test(scope)) {
    return { ok: true, proteinOnly: true };
  }
  return { ok: false, question: '请先选择要估算的目标。暂不支持只改热量；要指定数值，请在“我的”里手动设置。' };
}

/** Intentionally small and explicit. No prompt or fallback to any AI provider. */
export function useCoachRules(
  question: string, mode: ReviewArea, state: Readonly<AppState>, previous?: TrainingReply,
  prepared?: TrainingRequest,
): Parsed {
  if (/伤|痛|疾|病|怀孕|哺乳|用药|手术|康复|绝食|断食|极端/.test(question)) {
    return clarification('本机规则不能评估特殊身体情况，请先向专业人员确认，再选择合适的安排。');
  }
  if (mode === 'nutrition') {
    const request = readNutritionRequest(question);
    if (!request.ok) return clarification(request.question);
    const protein = request.proteinOnly;
    return parseCoachReply(JSON.stringify({
      kind: 'nutrition', basis: protein ? 'protein' : 'formula',
      text: protein ? '仅重新计算蛋白目标，保留当前热量目标。' : '按本机身体资料估算。先核对适用条件，再查看差异。',
    }), mode, state.profile, { proteinOnly: protein });
  }

  const request = prepared ?? readTrainingRequest(question, state, {}, previous);
  if (!request.ok) return clarification(request.question);
  const { constraints, move, editSets } = request;
  const sets = constraints.setsPerMovement;
  const fromCurrent = usesActive(question);
  const active = fromCurrent ? activePlan(state) : null;
  if (fromCurrent && !active) return clarification('还没有启用计划。请指定训练日来新建，例如“周二、周六，自重训练”。');
  if (active?.days.some(d => d.date || d.placeholder || !d.exercises.length || d.exercises.some(e => e.skip || e.supersetId))) {
    return clarification('当前计划包含单次课、占位课、跳过项或超级组，不能无损转换。请指定训练日来新建。');
  }

  let draft: TrainingReply | undefined = active ? {
    kind: 'training', title: active.title.slice(0, 34) + ' · 调整',
    text: '复制当前训练日、动作和组次，不复制配重、备注和计划进度。',
    days: active.days.map(d => ({
      name: d.title, weekday: d.slot + 1,
      movements: d.exercises.map(e => ({
        id: e.exerciseId, sets: e.sets, low: e.repMin, high: e.repMax, rest: e.restSeconds,
      })),
    })),
  } : previous && JSON.parse(JSON.stringify(previous)) as TrainingReply;

  if (move || (draft && editSets) || fromCurrent) {
    if (!draft) return clarification('先告诉我一周能练的日期，例如“周二和周六，自重训练”。');
    if (move) {
      const day = draft.days.find(d => d.weekday === move[0]);
      if (!day) return clarification('草稿没有这一天，请核对后再移动。');
      day.weekday = move[1];
    } else if (!editSets) {
      return clarification('例如“当前计划，周二改到周三”，或“当前计划，每个动作改为 2 组”。');
    }
    if (editSets && sets !== undefined) for (const d of draft.days) for (const m of d.movements) m.sets = sets;
    if (!active) draft.text = '已调整草稿中的' + [move && '训练日', editSets && '组数'].filter(Boolean).join('和') + '，尚未保存。';
  } else {
    const choices = constraints.allowedDays?.filter(d => !constraints.forbiddenDays?.includes(d));
    const days = constraints.scheduledDays ?? (choices && (constraints.daysPerWeek || choices.length === 1)
      ? choices.slice(0, constraints.daysPerWeek ?? 1) : []);
    if (!days.length) return clarification('哪几天可以训练？请逐天注明，例如“周二、周四、周六，自重训练，每个动作 2 组”。');
    if (draft && !/重新|新建|新计划/.test(question)) {
      return clarification('要移动日期请说“周六改到周日”，重新排课请说“重新安排周二、周四”。');
    }
    const dumbbell = constraints.equipment === 'dumbbell' || constraints.equipment === 'dumbbell-only';
    if (dumbbell && !coachingCatalog(state.profile, constraints).some(e => e.id === 'db-row')) {
      return clarification('你的器材档案不含哑铃。可以选择自重训练，或先更新器材。');
    }
    const ids = constraints.equipment === 'dumbbell-only' ? ['goblet-squat','db-row'] :
      dumbbell ? ['goblet-squat','db-row','pushup','plank'] : ['pushup','glute-bridge','bw-calf-raise','plank'];
    draft = {
      kind: 'training', title: (dumbbell ? '哑铃' : '自重') + '基础 · 每周 ' + days.length + ' 练',
      text: '按已识别日期安排' + days.map(day => WEEK[day - 1]).join('、') + '。每次 ' + ids.length + ' 个动作，可继续核对。',
      days: days.map((weekday, i) => ({
        name: '基础训练 ' + String.fromCharCode(65 + i), weekday,
        movements: ids.map(id => ({
          id, sets: sets ?? 2, low: unitFor(id) === '秒' ? 15 : 6, high: unitFor(id) === '秒' ? 15 : 8, rest: 90,
        })),
      })),
    };
  }
  return parseCoachReply(JSON.stringify(draft), mode, state.profile, { training: constraints });
}
