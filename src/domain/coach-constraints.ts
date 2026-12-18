import { EXERCISE_BY_ID } from '../content/exercises';
import type { TrainingReply } from './coach-conversation';

export const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
type Equipment = 'bodyweight' | 'dumbbell' | 'dumbbell-only';
export interface TrainingConstraints {
  readonly scheduledDays?: readonly number[];
  readonly allowedDays?: readonly number[];
  readonly forbiddenDays?: readonly number[];
  readonly daysPerWeek?: number;
  readonly setsPerMovement?: number;
  readonly equipment?: Equipment;
}
export type TrainingRequest =
  | { ok: false; question: string }
  | { ok: true; constraints: TrainingConstraints; move?: readonly [number, number]; editSets: boolean };

const day = '(?:周|星期|礼拜)([一二三四五六日天1-7])';
const token = '(?:周|星期|礼拜)[一二三四五六日天1-7]';
const group = new RegExp(token + '(?:(?:、|和|与|及|或(?:者)?|/)' + token + ')*', 'g');
const number = (value: string) => value === '日' || value === '天' ? 7 :
  value === '两' ? 2 : /^[0-9]+$/.test(value) ? Number(value) : '零一二三四五六七八九'.indexOf(value);
const nums = '[0-9]{1,3}|[一二两三四五六七八九]';
const sorted = (values: readonly number[]) => [...new Set(values)].sort((a, b) => a - b);
const clarify = (question: string): TrainingRequest => ({ ok: false, question });
const schedulePrompt = '请逐个写清可练日和休息日，例如“周三练，周六休息”。';
// 已明确识别的休息日和器材短语会先被移除。残留的否定词不能被当作肯定排课。
const unsupported = /[不没无休禁别]|去掉|删除|替换|避免|避开|除了|除外|以外|跳过|排除|换掉|取消|减少|增加|最多|至少|至多|仅|只|改到|改成|换到|调到|移到|挪到/;
const specialSituation = /伤|痛|疾|病|怀孕|哺乳|用药|手术|康复|绝食|断食|极端/;
const formatDays = (days: readonly number[]) => days.map(d => WEEK[d - 1]).join('、');

function conflict(c: TrainingConstraints): string | null {
  const selected = c.scheduledDays ?? [];
  const banned = c.forbiddenDays ?? [];
  const usable = (c.allowedDays ?? [1, 2, 3, 4, 5, 6, 7]).filter(d => !banned.includes(d));
  if (selected.some(d => !usable.includes(d)) || !usable.length) {
    return '训练日和可练日或休息日冲突。' + schedulePrompt;
  }
  if (c.daysPerWeek !== undefined && (c.daysPerWeek > usable.length || (selected.length && selected.length !== c.daysPerWeek))) {
    return '每周训练次数与日期冲突。请重新说清日期和次数。';
  }
  return null;
}

/**
 * A deliberately small, deterministic grammar, not a claim to understand free text.
 * It only joins unambiguous constraints and never asks a model to decide which ones may be ignored.
 */
export function parseTrainingRequest(
  input: string, prior: TrainingConstraints = {}, sourceDays: readonly number[] = [],
): TrainingRequest {
  let text = input.normalize('NFKC').replace(/\s+/g, '');
  if (/(?:练|训练|主练|重点练|只练|侧重|锻炼)(?:胸|背|腿|肩|臀|核心|上肢|下肢|二头|三头|手臂)|(?:胸|背|腿|肩|臀|核心|上肢|下肢|二头|三头|手臂)(?:部)?(?:训练|日|课)|(?:周|星期)[一二三四五六日天1-7](?:的)?(?:胸|背|腿|肩|臀|核心|上肢|下肢|二头|三头|手臂)/.test(text)) {
    return clarify('暂不能保证按日期分配肌群，不会替你生成通用计划。请导入逐日动作清单，或只指定训练日和器材生成通用训练。');
  }
  if (specialSituation.test(text)) return clarify('教练不能评估特殊身体情况。请先向专业人员确认，再选择合适的安排。');
  if (/分钟|秒钟|秒|半小时|小时|钟头|时长/.test(text)) {
    return clarify('目前不能核对对话里的训练时长限制。可以按明确的训练日和组数出草稿，或在训练页手动安排。');
  }
  if (/上周|这周(?:只|仅)|本周(?:只|仅)|下周|下个(?:月|星期)|今天|明天|后天|昨天|周末|工作日|隔天|隔周|练了|练过|\d{1,2}月\d{1,2}日|(?:周|星期|礼拜)[一二三四五六日天1-7][、/][二三四五六日天1-7]/.test(text)) {
    return clarify('这里只能拟每周重复的模板，不推断相对日期或简写。' + schedulePrompt);
  }
  if (/(?:每|一)周[一二两三四五六1-6]练(?=[,，;；。!?！？]|$)/.test(text)) {
    return clarify('请区分“每周 3 次”和“周三练”，分别写明次数或日期。');
  }

  const counts: number[] = [], sets: number[] = [];
  text = text.replace(new RegExp('(?:(?:每|一)周(?:练)?(' + nums + ')(?:次|天|场)|安排(' + nums + ')场)', 'g'),
    (_, perWeek: string | undefined, sessions: string | undefined) => { counts.push(number((perWeek ?? sessions)!)); return ''; });
  text = text.replace(new RegExp('(?:(?:每个动作|所有动作|统一)(?:都|各|均)?(?:改为|改成|做|设为|调整为)?|^|(?<=[,，;；。]))(' + nums + ')组(?=[,，;；。!?！？]|$)', 'g'),
    (_, n: string) => { sets.push(number(n)); return ''; });
  if (counts.some(n => n < 1 || n > 6) || sorted(counts).length > 1 || sets.some(n => n < 1 || n > 6) || sorted(sets).length > 1) {
    return clarify('请给一个明确的每周次数或统一组数，范围都是 1 到 6。');
  }
  if (/(?:\d+|[一二两三四五六七八九十百半])(?:组|次|场|公斤|kg)|\d+天/i.test(text)) {
    return clarify('请用“每周 2 次”或“每个动作 2 组”明确范围。逐动作次数、配重等请手工核对。');
  }

  let move: readonly [number, number] | undefined;
  let multipleMoves = false;
  text = text.replace(new RegExp('(?:把)?' + day + '(?:的训练|训练)?(?:改到|改成|换到|调到|移到|挪到)' + day, 'g'),
    (_, a: string, b: string) => {
      if (move) multipleMoves = true;
      move = [number(a), number(b)];
      return '';
    });

  let equipment: Equipment | undefined;
  const bodyOnly = /(?:只(?:能)?|仅)(?:用|做)自重|(?:无|不用|不使用)器械/;
  const dumbbellOnly = /(?:只(?:能)?|仅)(?:用|做)哑铃/;
  if ((bodyOnly.test(text) || /自重/.test(text)) && /哑铃/.test(text)) {
    return clarify('目前不能按不同日期分别校验器材，请为整份草稿选自重或哑铃。');
  }
  text = text.replace(/(?:(?:只(?:能)?|仅)(?:用|做))?(?:自重|哑铃)|(?:无|不用|不使用)器械/g, word => {
    if (word.includes('哑铃')) equipment = dumbbellOnly.test(word) ? 'dumbbell-only' : 'dumbbell';
    else if (!equipment) equipment = 'bodyweight';
    return '';
  });
  if (/杠铃|壶铃|绳索|弹力带|器械|只用|仅用/.test(text)) return clarify('目前只能核对明确的自重或哑铃限制。其他器材请手工选动作。');

  const scheduled: number[] = [], allowed: number[] = [], forbidden: number[] = [];
  let exclusiveDays: number[] | undefined;
  for (const clause of text.split(/[,，;；。!?！？]/)) {
    const mentions = [...clause.matchAll(group)];
    if (!mentions.length) {
      if (unsupported.test(clause)) return clarify('这一项限制暂不能可靠识别。' + schedulePrompt);
      continue;
    }
    if (mentions.length !== 1) return clarify(schedulePrompt);
    const mention = mentions[0]!;
    const days = [...mention[0].matchAll(new RegExp(day, 'g'))].map(d => number(d[1]!));
    let prefix = clause.slice(0, mention.index);
    let suffix = clause.slice(mention.index! + mention[0].length);
    const disallow = /(?:不要(?:排|在)?|避开|排除|不在)$/.exec(prefix);
    const resting = /^(?:都|均)?(?:休息|没空|没时间|不练(?![a-z\u4e00-\u9fff])|不训练|不能练|不安排|别排|别安排)/i.exec(suffix);
    const availability = /(?:只能(?:在)?|只在|只有|仅(?:在)?|可以在|能在)$/.exec(prefix);
    const free = /^(?:都|均|才)?(?:有空|能练|可以练|可练)/.exec(suffix);
    if ((disallow || resting) && (availability || free)) return clarify(schedulePrompt);
    if (disallow || resting) forbidden.push(...days);
    else if (availability && /^(?:只|仅)/.test(availability[0])) {
      const explicit = sorted(days);
      if (exclusiveDays && (exclusiveDays.length !== explicit.length || exclusiveDays.some(d => !explicit.includes(d)))) {
        return clarify('两处“只能”给出的日期冲突。' + schedulePrompt);
      }
      exclusiveDays = explicit;
    } else if (availability || free) allowed.push(...days);
    else if (/或|\//.test(mention[0]) || /(?:到|至|~|-)$/.test(prefix) || /^(?:到|至|~|-)/.test(suffix)) return clarify(schedulePrompt);
    else scheduled.push(...days);
    if (disallow || availability) prefix = prefix.slice(0, -(disallow ?? availability)![0].length);
    if (resting || free) suffix = suffix.slice((resting ?? free)![0].length);
    if (unsupported.test(prefix + suffix)) return clarify(schedulePrompt);
  }
  if (exclusiveDays && allowed.some(d => !exclusiveDays!.includes(d))) return clarify('可练日期有冲突。' + schedulePrompt);

  if (multipleMoves || (move && (scheduled.length > 0 || allowed.length > 0))) return clarify('请一次只移动一个训练日，再核对完整草稿。');
  let scheduledDays = scheduled.length ? sorted(scheduled) : prior.scheduledDays;
  if (move) {
    const [from, to] = move;
    if (!sourceDays.includes(from) || sourceDays.includes(to)) return clarify('草稿没有来源日，或目标日已有训练。请核对日期。');
    scheduledDays = sorted(sourceDays.map(d => d === from ? to : d));
  }
  const constraints: TrainingConstraints = {
    ...prior,
    ...(scheduledDays ? { scheduledDays } : {}),
    ...(exclusiveDays || allowed.length ? { allowedDays: exclusiveDays ?? sorted(allowed) } : {}),
    ...(forbidden.length ? { forbiddenDays: sorted([...(prior.forbiddenDays ?? []), ...forbidden]) } : {}),
    ...(counts.length ? { daysPerWeek: counts[0]! } : {}),
    ...(sets.length ? { setsPerMovement: sets[0]! } : {}),
    ...(equipment ? { equipment } : {}),
  };
  const issue = conflict(constraints);
  return issue ? clarify(issue) : { ok: true, constraints, move, editSets: sets.length > 0 };
}

export function equipmentPermitted(value: string, constraint?: Equipment): boolean {
  if (constraint === 'bodyweight') return value === '自重';
  if (constraint === 'dumbbell-only') return value === '哑铃';
  if (constraint === 'dumbbell') return value === '哑铃' || value === '自重';
  return true;
}

export function checkTrainingConstraints(reply: TrainingReply, c: TrainingConstraints): string | null {
  const days = sorted(reply.days.map(d => d.weekday));
  const moves = reply.days.flatMap(d => d.movements);
  if ((c.scheduledDays && (days.length !== c.scheduledDays.length || days.some(d => !c.scheduledDays!.includes(d)))) ||
      (c.allowedDays && days.some(d => !c.allowedDays!.includes(d))) || days.some(d => c.forbiddenDays?.includes(d))) {
    return '草稿与已识别的训练日或休息日不符，不能保存。请补充要求或重新生成。';
  }
  if (c.daysPerWeek !== undefined && days.length !== c.daysPerWeek) return '草案与指定的每周次数不符，不能保存。';
  if (c.setsPerMovement !== undefined && moves.some(m => m.sets !== c.setsPerMovement)) return '草案与指定的统一组数不符，不能保存。';
  const equipment = moves.map(m => EXERCISE_BY_ID.get(m.id)?.equipment ?? '');
  if (equipment.some(e => !equipmentPermitted(e, c.equipment)) || (c.equipment === 'dumbbell' && !equipment.includes('哑铃'))) {
    return '草案与指定的器材不符，不能保存。';
  }
  return null;
}

export function describeConstraints(c: TrainingConstraints): string {
  return [
    c.scheduledDays && '训练 ' + formatDays(c.scheduledDays),
    c.allowedDays && '可练 ' + formatDays(c.allowedDays),
    c.forbiddenDays && '休息 ' + formatDays(c.forbiddenDays),
    c.daysPerWeek && '每周 ' + c.daysPerWeek + ' 次',
    c.setsPerMovement && '每个动作 ' + c.setsPerMovement + ' 组',
    c.equipment && ({ bodyweight: '仅自重', dumbbell: '哑铃或自重', 'dumbbell-only': '仅哑铃' })[c.equipment],
  ].filter(Boolean).join(' · ');
}
