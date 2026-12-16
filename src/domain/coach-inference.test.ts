import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserCoach } from '../lib/browser-coach';
import { createCoachInference, unavailableMessage, type InferenceState } from '../lib/coach-inference';
import { emptyState } from '../store/seed';
import { conversationRequest } from './coach-conversation';
import { CUSTOM_COACH, DEVICE_COACH, type Completion, type LocalCoachPort, type NativeCapability } from './coach-protocol';

const date = '2026-12-16';
const state = emptyState();
const basis = { dataset: state.datasetId, date, generation: 7 };
const request = conversationRequest(state, date, {
  intent: 'training', constraints: { allowedDays: [3], equipment: 'bodyweight' },
}, '周三练自重', []);
const valid = { ok: true, text: JSON.stringify({
  kind: 'training', title: '示例训练', text: '未保存',
  days: [{ weekday: 3, name: '示例', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] }],
}) } satisfies Completion;
const deferred = <T>() => {
  let finish!: (value: T) => void;
  const result = new Promise<T>(resolve => { finish = resolve; });
  return { result, finish };
};
const setup = (overrides: Partial<LocalCoachPort> = {}) => {
  const states: InferenceState[] = [];
  const profileWhenCurrent = vi.fn(() => state.profile as typeof state.profile | null);
  const complete = vi.fn(async () => valid as Completion);
  const runner = createCoachInference({
    ...DEVICE_COACH, probe: async () => 'ready', complete, ...overrides,
  }, { profileWhenCurrent, staleMessage: 'stale' }, status => states.push(status), { probeMs: 30, generateMs: 60 });
  return { runner, states, profileWhenCurrent, complete };
};

afterEach(() => vi.useRealTimers());

describe('本机教练端口与单次请求', () => {
  it('探测超时恢复规则；旧探测即使晚到也不能解除未授权的自定义模式', async () => {
    vi.useFakeTimers();
    const old = deferred<NativeCapability>();
    const probe = vi.fn<LocalCoachPort['probe']>()
      .mockReturnValueOnce(old.result).mockResolvedValueOnce('unsupported');
    const { runner, states, complete } = setup({ probe });
    const check = runner.check();
    await vi.advanceTimersByTimeAsync(31);
    await check;
    expect(states.at(-1)).toEqual({ capability: 'probe-timeout', working: false });
    expect(await runner.run(basis, request)).toEqual({ ok: false, error: unavailableMessage });
    expect(complete).not.toHaveBeenCalled();
    await runner.check();
    old.finish('ready');
    await Promise.resolve();
    expect(states.at(-1)).toEqual({ capability: 'unsupported', working: false });
    expect(CUSTOM_COACH).toEqual({ mode: 'custom', destination: 'not-connected', capability: 'configuration-only' });
  });

  it('后发探测胜过仍在等待的探测；卸载后不发布状态', async () => {
    const before = deferred<NativeCapability>(), after = deferred<NativeCapability>();
    const probe = vi.fn<LocalCoachPort['probe']>()
      .mockReturnValueOnce(before.result).mockResolvedValueOnce('not-installed').mockReturnValueOnce(after.result);
    const { runner, states } = setup({ probe });
    const earlier = runner.check();
    await Promise.resolve();
    await runner.check();
    await earlier;
    expect(probe.mock.calls[0]![0].aborted).toBe(true);
    before.finish('ready');
    const pending = runner.check();
    await Promise.resolve();
    runner.dispose();
    after.finish('ready');
    await pending;
    expect(states).toEqual([{ capability: 'not-installed', working: false }]);
  });

  it('收到 response 前后检查数据版本，旧数据不触发模型也不会预览', async () => {
    const completion = deferred<Completion>();
    const complete = vi.fn<LocalCoachPort['complete']>().mockReturnValueOnce(completion.result);
    const { runner, profileWhenCurrent } = setup({ complete });
    await runner.check();
    profileWhenCurrent.mockReturnValueOnce(null);
    expect(await runner.run(basis, request)).toEqual({ ok: false, error: 'stale' });
    expect(complete).not.toHaveBeenCalled();
    const running = runner.run(basis, request);
    await Promise.resolve();
    profileWhenCurrent.mockReturnValueOnce(null);
    completion.finish(valid);
    expect(await running).toEqual({ ok: false, error: 'stale' });
  });

  it('取消后迟到的回复无效，下一次请求迹象独立；同一时刻不跑第二个请求', async () => {
    const pending = deferred<Completion>();
    const complete = vi.fn<LocalCoachPort['complete']>().mockReturnValueOnce(pending.result).mockResolvedValueOnce(valid);
    const { runner, states } = setup({ complete });
    await runner.check();
    const first = runner.run(basis, request);
    await Promise.resolve();
    expect(await runner.run(basis, request)).toBeNull();
    runner.cancel();
    expect(complete.mock.calls[0]![1].aborted).toBe(true);
    expect(await first).toBeNull();
    const second = runner.run(basis, request);
    pending.finish({ ok: true, text: '这条旧回执不会完成新请求' });
    expect(await second).toMatchObject({ ok: true, reply: { kind: 'training', title: '示例训练' } });
    expect(states.map(s => s.working)).toEqual([false, true, false, true, false]);
  });

  it('合法形状的错日回复不能过约束；运行时校验由同一请求派生，不由模型提供', async () => {
    const complete = vi.fn<LocalCoachPort['complete']>().mockResolvedValue({
      ok: true, text: valid.text.replace('"weekday":3', '"weekday":6'),
    });
    const { runner } = setup({ complete });
    await runner.check();
    expect(await runner.run(basis, request)).toMatchObject({ ok: false, error: expect.stringContaining('训练日') });
  });

  it('底层无视 abort 时也能超时并销毁会话，晚到的字串丢弃，不重试', async () => {
    vi.useFakeTimers();
    const delayed = deferred<string>();
    const destroy = vi.fn();
    const create = vi.fn(async () => ({ prompt: async () => delayed.result, destroy }));
    const port = createBrowserCoach(() => ({ availability: async () => 'available', create }));
    const { runner, states } = setup(port);
    await runner.check();
    const answer = runner.run(basis, request);
    await vi.advanceTimersByTimeAsync(61);
    expect(await answer).toEqual({ ok: false, error: '本机模型响应超时，未保存。' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(states.at(-1)?.working).toBe(false);
    delayed.finish(valid.text);
    await vi.advanceTimersByTimeAsync(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('复盘发送只有实录与允许建议，拒绝当前窗口之外的建议', async () => {
    const prompt = vi.fn(async (_payload: string) => '{"kind":"review","action":"log-work-sets"}');
    const port = createBrowserCoach(() => ({
      availability: async () => 'available', create: async () => ({ prompt, destroy() {} }),
    }));
    const { runner } = setup(port);
    await runner.check();
    const context = { facts: { recordedDays: 1, days: 7 }, advice: [['check-portions', '核对单位']] } as const;
    expect(await runner.run(basis, { intent: 'nutrition-review', context })).toMatchObject({ ok: false });
    expect(prompt).toHaveBeenCalledOnce();
    expect(JSON.parse(prompt.mock.calls[0]![0])).toEqual({ intent: 'nutrition-review', context });
  });
});

describe('饮食请求跟随本轮明确范围，不跟随上轮回复或模型选择', () => {
  it.each([
    ['protein', 'formula', false], ['formula', 'protein', false],
    ['protein', 'protein', true], ['formula', 'formula', true],
  ] as const)('请求 %s，收到 %s，接受：%s', async (requestedBasis, returned, allowed) => {
    const complete = vi.fn<LocalCoachPort['complete']>().mockResolvedValue({
      ok: true, text: JSON.stringify({ kind: 'nutrition', basis: returned, text: '合成估算' }),
    });
    const { runner } = setup({ complete });
    await runner.check();
    const input = {
      intent: 'nutrition', context: { facts: {}, requestedBasis },
      question: requestedBasis === 'protein' ? '只调整蛋白目标' : '估算热量和蛋白',
      history: [{ user: '旧请求', answer: '之前的建议不应决定本轮范围' }],
    } as const;
    expect(await runner.run(basis, input)).toMatchObject({ ok: allowed });
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it('旧式请求缺少范围必须澄清，不能默认为同时改两项', async () => {
    const { runner, complete } = setup();
    await runner.check();
    const missing = { intent: 'nutrition', context: { facts: {} }, question: '待确认', history: [] };
    // 模拟升级前构造或未经类型检查的输入，避免丢字段时静默扩大范围。
    const reply = await runner.run(basis, missing as unknown as Parameters<typeof runner.run>[1]);
    expect(reply).toMatchObject({ ok: false });
    expect(complete).not.toHaveBeenCalled();
  });
});
