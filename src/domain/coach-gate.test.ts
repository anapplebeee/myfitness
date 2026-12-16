import { afterEach, describe, expect, it, vi } from 'vitest';
import { readBook, reviewId } from '../store/coach-reviews';
import { emptyState } from '../store/seed';
import { KEYS } from '../store/storageKeys';
import { checkTrainingConstraints, parseTrainingRequest, type TrainingConstraints } from './coach-constraints';
import { conversationRequest, newCoachTemplate, parseCoachReply, type TrainingReply } from './coach-conversation';
import { createBrowserCoach } from '../lib/browser-coach';
import { reviewActions, reviewJobs, summarizeReview } from './coach-review';
import { readNutritionRequest, useCoachRules } from './coach-rules';

const date = '2026-12-16';
const state = () => ({ ...emptyState(), onboarded: true });
const oneDay = (weekday: number, id = 'pushup', sets = 2): TrainingReply => ({
  kind: 'training', title: '示例草稿', text: '合成测试',
  days: [{ weekday, name: '基础', movements: [{ id, sets, low: 6, high: 8, rest: 90 }] }],
});
const read = (question: string, prior?: TrainingConstraints, source?: number[]): TrainingConstraints => {
  const result = parseTrainingRequest(question, prior, source);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.question);
  return result.constraints;
};
const fixture = () => {
  const s = state();
  s.foods = [{
    id: 'f', source: 'manual', date: '2026-12-09', label: '合成', slot: 'breakfast',
    kcal: 450, protein: 20, createdAt: '2026-12-09T02:00:00Z',
  }, {
    id: 'p', source: 'plan', date: '2026-12-10', label: '合成计划，不计入', slot: 'lunch',
    kcal: 200, protein: 10, createdAt: '2026-12-10T02:00:00Z',
  }];
  return reviewJobs(s, date, { training: 'off', nutrition: 'week' })[0]!;
};
afterEach(() => vi.unstubAllGlobals());

describe('教练确定性门禁：合成语句与草案（不是模型质量评测）', () => {
  it.each([
    ['周三练自重，周六休息', { scheduledDays: [3], forbiddenDays: [6], equipment: 'bodyweight' }],
    ['周三不安排训练，周六练自重', { scheduledDays: [6], forbiddenDays: [3], equipment: 'bodyweight' }],
    ['周三练自重，周六别安排', { scheduledDays: [3], forbiddenDays: [6], equipment: 'bodyweight' }],
    ['我只能周三练，安排一场自重训练。', { allowedDays: [3], daysPerWeek: 1, equipment: 'bodyweight' }],
    ['周二和周六可练，每周一次，只用哑铃', { allowedDays: [2, 6], daysPerWeek: 1, equipment: 'dumbbell-only' }],
    ['星期二、礼拜六，每周两次，每个动作 3 组', { scheduledDays: [2, 6], daysPerWeek: 2, setsPerMovement: 3 }],
  ])('提取确定约束：%s', (question, expected) => expect(read(question)).toEqual(expected));

  it.each([
    '周三或周六训练',
    '周三到周日都训练',
    '周三训练，周三休息',
    '只能周三练，每周两次',
    '只能周三练，只有周六能练',
    '只能周三练，周六也能练',
    '周三、周六练，每周一次',
    '周三练，最多 30 分钟',
    '周三练，杠铃训练',
    '周三不行，周六训练',
    '周三休，周六自重训练',
    '周三练，周六禁止训练',
    '周三练，不用哑铃',
    '周三练，俯卧撑做 2 组',
    '周三、六练',
    '每周三练',
    '每周十次',
    '除了周六其他日子都能练',
    '只用哑铃，也要自重训练',
    '周三练自重，周六练哑铃',
  ])('冲突或范围不可核对应澄清：%s', question => {
    expect(parseTrainingRequest(question)).toMatchObject({ ok: false });
    expect(useCoachRules(question, 'training', state())).toMatchObject({ ok: true, reply: { kind: 'question' } });
  });

  it('真实本机规则修复：周三练自重，周六休息，只排周三', () => {
    expect(useCoachRules('周三练自重，周六休息', 'training', state())).toMatchObject({
      ok: true, reply: { kind: 'training', days: [{ weekday: 3 }] },
    });
  });

  it('多轮编辑保留休息日、器材和组数；相同的约束用于编辑和模板构造', () => {
    const first = read('周二和周六，自重训练，周三休息，每个动作两组');
    const next = read('把周六改到周日', first, [2, 6]);
    expect(next).toEqual({ scheduledDays: [2, 7], forbiddenDays: [3], equipment: 'bodyweight', setsPerMovement: 2 });
    expect(parseTrainingRequest('把周日改到周三', next, [2, 7])).toMatchObject({ ok: false });
    const candidate = { ...oneDay(2), days: [oneDay(2).days[0]!, oneDay(7).days[0]!] };
    const profile = state().profile;
    expect(checkTrainingConstraints(candidate, next)).toBeNull();
    expect(newCoachTemplate(candidate, profile, 'tpl_ai_x', next)).not.toBeNull();
    for (const changed of [oneDay(2), { ...candidate, days: [oneDay(2).days[0]!, oneDay(7, 'db-row').days[0]!] },
      { ...candidate, days: [oneDay(2, 'pushup', 3).days[0]!, oneDay(7).days[0]!] }]) {
      expect(checkTrainingConstraints(changed, next)).not.toBeNull();
      expect(newCoachTemplate(changed, profile, 'tpl_ai_x', next)).toBeNull();
    }
  });

  it('显式可选日、次数和仅哑铃必须一起满足', () => {
    const requirements = read('周二和周六可练，每周一次，只用哑铃');
    for (const candidate of [oneDay(3, 'db-row'), oneDay(2), {
      ...oneDay(2, 'db-row'), days: [...oneDay(2, 'db-row').days, ...oneDay(6, 'db-row').days],
    }]) expect(checkTrainingConstraints(candidate, requirements)).not.toBeNull();
    expect(checkTrainingConstraints(oneDay(6, 'db-row'), requirements)).toBeNull();
  });

  it('模拟本机端点：周三可练，周六格式正确也不能进入预览或模板', async () => {
    const question = '我只能周三练，安排一场自重训练。';
    const constraints = read(question);
    const s = state();
    const prompt = vi.fn().mockResolvedValue(JSON.stringify(oneDay(6)));
    const port = createBrowserCoach(() => ({ availability: async () => 'available', create: async () => ({ prompt, destroy() {} }) }));
    const input = conversationRequest(s, date, { intent: 'training', constraints }, question, []);
    const completion = await port.complete(input, new AbortController().signal);
    expect(completion.ok).toBe(true);
    if (!completion.ok) throw new Error('missing synthetic reply');
    const raw = completion.text;
    expect(JSON.parse(prompt.mock.calls[0]![0]).context.constraints).toEqual(constraints);
    expect(parseCoachReply(raw, 'training', s.profile).ok).toBe(true);
    expect(parseCoachReply(raw, 'training', s.profile, { training: constraints })).toMatchObject({ ok: false });
    expect(newCoachTemplate(oneDay(6), s.profile, 'tpl_ai_x', constraints)).toBeNull();
    expect(parseCoachReply(JSON.stringify(oneDay(3)), 'training', s.profile, { training: constraints }).ok).toBe(true);
  });
});

describe('教练确定性门禁：复盘事实只来自 App 计算', () => {
  it('只有 1/7 天实录时拒绝声称 7 天的自由文本；只接受与窗口相符的建议代号', () => {
    const job = fixture();
    const profile = state().profile;
    const guard = { review: reviewActions(job) };
    expect(job.facts).toMatchObject({ recordedDays: 1, recordedKcal: 450, planPlaceholders: 1 });
    expect(parseCoachReply(JSON.stringify({
      kind: 'review', observation: '上周有 7 天饮食记录。', missing: '份量可能未完整。', next: '继续记录。',
    }), 'nutrition-review', profile, guard).ok).toBe(false);
    expect(parseCoachReply('{"kind":"review","action":"log-effort"}', 'nutrition-review', profile, guard).ok).toBe(false);
    expect(parseCoachReply('{"kind":"review","action":"check-portions"}', 'nutrition-review', profile, guard).ok).toBe(true);
    expect(summarizeReview(job, 'check-portions')).toMatchObject({
      observation: '已记录合计 450 kcal，蛋白 20 g。', missing: '记录覆盖 1/7 天，不代表全天完整摄入。',
    });
  });

  it('旧自由文本不恢复为事实，新摘要只恢复可信动作代号，保留周期', () => {
    const id = reviewId(fixture());
    const readStored = vi.fn(() => JSON.stringify({
      prefs: { training: 'session', nutrition: 'week' },
      entries: [
        { id, source: 'device', result: { kind: 'review', observation: '记录覆盖 7/7 天' } },
        { id, source: 'rule', action: 'constructor' },
        { id, source: 'device', action: 'check-portions' },
      ],
    }));
    vi.stubGlobal('localStorage', { getItem: readStored });
    expect(readBook('synthetic')).toEqual({
      prefs: { training: 'session', nutrition: 'week' }, entries: [{ id, source: 'device', action: 'check-portions' }],
    });
    expect(readStored).toHaveBeenCalledWith(KEYS.coachReviews + 'synthetic');
  });
});

describe('对饮食目标的限定不能反向理解', () => {
  it.each(['只改热量，蛋白不变', '不要调整蛋白，重新估算热量'])('不支持单改热量时应先澄清：%s', question => {
    expect(useCoachRules(question, 'nutrition', state())).toMatchObject({ ok: true, reply: { kind: 'question' } });
  });
  it('保留热量时只能生成蛋白草稿', () => {
    expect(useCoachRules('热量不要改，重新估算蛋白', 'nutrition', state())).toMatchObject({
      ok: true, reply: { kind: 'nutrition', basis: 'protein' },
    });
  });
});

describe('饮食草案只接受完整、明确的字段选择', () => {
  it.each([
    '只改一下热量', '蛋白质先不变，帮我调热量', '我不想调整热量和蛋白',
    '不要调整热量和蛋白', '把热量改成 2000 大卡', '调整饮食目标，蛋白每天加 10g',
    '热量别改，蛋白也不动', '不要只改蛋白', '只调整热量和蛋白，先不要动我的目标',
  ])('不认识的修饰语或指定数值需先澄清：%s', question => {
    expect(readNutritionRequest(question).ok).toBe(false);
    expect(useCoachRules(question, 'nutrition', state())).toMatchObject({ ok: true, reply: { kind: 'question' } });
  });
  it.each([
    ['估算热量和蛋白', false], ['请帮我重新估算饮食目标。', false],
    ['只调整蛋白目标', true], ['只更新蛋白目标', true], ['保留热量，重新估算蛋白', true],
    ['热量不要改，重新估算蛋白', true], ['蛋白参考', true],
  ] as const)('明确选择须匹配完整请求：%s', (question, proteinOnly) => {
    expect(readNutritionRequest(question)).toEqual({ ok: true, proteinOnly });
    expect(useCoachRules(question, 'nutrition', state())).toMatchObject({
      ok: true, reply: { kind: 'nutrition', basis: proteinOnly ? 'protein' : 'formula' },
    });
  });
  it('模拟模型不得缩小已选择的字段范围，也不得扩大范围', () => {
    for (const proteinOnly of [true, false]) {
      const raw = JSON.stringify({ kind: 'nutrition', basis: proteinOnly ? 'formula' : 'protein', text: '模拟请求' });
      expect(parseCoachReply(raw, 'nutrition', state().profile, { proteinOnly }).ok).toBe(false);
    }
  });
});
