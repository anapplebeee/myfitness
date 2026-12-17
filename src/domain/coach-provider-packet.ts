import { EXERCISE_BY_ID } from '../content/exercises';
import { coachInstructions } from './coach-prompt';
import { previewCoachProvider, type CoachProvider } from './coach-provider';
import type { CoachRequest, Intent, PlanRow } from './coach-protocol';
import { REVIEW_ACTIONS, type Facts } from './coach-review';

export type ProviderPacket = Readonly<{
  endpoint: string; model: string; intent: Intent; question: string; description: string; body: string;
}>;

const training = ['days', 'sessions', 'trainingDays', 'workSets', 'selfReported', 'plannedSessions',
  'ratedSets', 'averageRpe', 'reps', 'durationSeconds'];
const nutrition = ['days', 'recordedDays', 'entries', 'planPlaceholders', 'uncertain', 'recordedKcal', 'recordedProteinG'];

function select(facts: Facts, names: readonly string[]): Facts {
  const picked: Facts = {};
  for (const key of names) {
    const n = facts[key];
    if (n === null || (typeof n === 'number' && Number.isFinite(n))) picked[key] = n;
  }
  return picked;
}

/** Never serialize a store object, full chat history, prior answer or a custom exercise name. */
function project(request: CoachRequest) {
  const intent = request.intent;
  if (request.intent === 'training') {
    const { question, context } = request;
    const { scheduledDays, allowedDays, forbiddenDays, daysPerWeek, setsPerMovement, equipment } = context.constraints;
    const catalog = context.catalog.flatMap(([id]) => {
      const item = EXERCISE_BY_ID.get(id);
      return item ? [[id, item.name, item.mode === 'duration' ? '秒' : '次', item.equipment]] : [];
    });
    const ids = new Set(catalog.map(row => row[0]));
    const rows = (list: readonly PlanRow[]) => list.flatMap(([day, id, sets, lo, hi, rest]) =>
      ids.has(id) && [day, sets, lo, hi, rest].every(Number.isFinite) ? [[day, id, sets, lo, hi, rest]] : []);
    const active = /当前计划|现有计划|原计划/.test(question) ? rows(context.active) : [];
    const draft = rows(context.draft);
    const description = '本轮问题、器材与经验、每周偏好、近 28 天训练汇总、训练条件和可用动作库' +
      (active.length ? '、当前计划动作' : '') + (draft.length ? '、正在修改的草稿动作' : '') + '。';
    return { question, description, input: { intent, question, context: {
      equipment: context.equipment, experience: context.experience,
      constraints: { scheduledDays, allowedDays, forbiddenDays, daysPerWeek, setsPerMovement, equipment },
      facts: select(context.facts, ['days', 'sessions', 'workSets', 'ratedSets', 'averageRpe', 'weeklyPreference']),
      catalog, active, draft,
    } } };
  }
  if (request.intent === 'nutrition') {
    const { question, context } = request;
    const proteinOnly = context.requestedBasis === 'protein';
    const fields = ['days', 'recordedDays', 'entries', 'targetProteinG', 'recordedProteinG'];
    if (!proteinOnly) fields.push('recordedKcal', 'targetKcal');
    return { question, description: '本轮问题、估算范围、当前' + (proteinOnly ? '蛋白' : '热量与蛋白') +
      '目标和近 28 天对应的实录汇总。身体资料与目标数值计算留在本机。',
    input: { intent, question, context: { requestedBasis: context.requestedBasis, facts: select(context.facts, fields) } } };
  }
  const area = intent === 'training-review' ? '训练' : '饮食';
  return { question: '', description: '仅本次' + area + '复盘的数字汇总与本机候选建议，不含日期、姓名或逐条明细。',
    input: { intent, context: {
      facts: select(request.context.facts, intent === 'training-review' ? training : nutrition),
      advice: request.context.advice.map(([id]) => [id, REVIEW_ACTIONS[id]]),
    } } };
}

/** The exact, immutable UTF-8 JSON preview is the POST body. A key is never part of this object. */
export function providerPacket(provider: CoachProvider, request: CoachRequest): ProviderPacket | null {
  const result = previewCoachProvider(provider.address, provider.model);
  if (!result.ok) return null;
  const { endpoint, profile: { model } } = result;
  const { question, description, input } = project(request);
  const body = JSON.stringify({ model, stream: false, messages: [
    { role: 'system', content: coachInstructions(request.intent, 'external') },
    { role: 'user', content: JSON.stringify(input) },
  ] });
  if (new TextEncoder().encode(body).length > 65536) return null;
  return Object.freeze({ endpoint, model, intent: request.intent, question, description, body });
}
