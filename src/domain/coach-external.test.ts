import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProviderCoach, type ExternalState } from '../lib/provider-coach';
import { emptyState } from '../store/seed';
import { conversationRequest } from './coach-conversation';
import { providerPacket } from './coach-provider-packet';
import type { CoachRequest } from './coach-protocol';

const state = emptyState();
const date = '2026-12-17';
const basis = { dataset: state.datasetId, generation: 1, date };
const provider = { address: 'https://api.example.com/v1', model: 'demo-model' };
const key = 'SYNTHETIC-KEY-ONLY';
const request = () => conversationRequest(state, date, {
  intent: 'training', constraints: { scheduledDays: [3], equipment: 'bodyweight' },
}, '周三自重训练', [{ user: 'PRIV-旧话题', answer: 'PRIV-旧回复' }]);
const draft = {
  kind: 'training', title: '本周训练', text: '仅草稿',
  days: [{ weekday: 3, name: '训练', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] }],
};
const reply = (response: unknown = draft) => Response.json({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(response) } }],
});

function setup() {
  const send = vi.fn<typeof fetch>().mockImplementation(async () => reply());
  const publish = vi.fn<(s: ExternalState) => void>();
  const access = {
    provider: vi.fn(() => provider as typeof provider | null),
    key: vi.fn(() => key),
    profileWhenCurrent: vi.fn(() => state.profile as typeof state.profile | null),
    matchesDisk: vi.fn(async () => true),
    staleMessage: 'stale',
  };
  const runner = createProviderCoach(access, publish, send, 1000);
  return { runner, send, publish, access };
}
afterEach(() => vi.useRealTimers());

describe('按次授权的外部教练', () => {
  it('正文只取领域白名单，本轮未要求查看当前计划时不传其动作', () => {
    const input = request();
    if (input.intent !== 'training') throw new Error();
    const data: CoachRequest = { ...input, context: { ...input.context,
      catalog: [['pushup','PRIV-不可信名称','次','PRIV-多余字段'], ['unknown','PRIV-自建动作','次','x']],
      active: [[1, 'pushup', 6, 10, 12, 90]],
      draft: [[3,'unknown', 1, 2, 3, 40], [3,'pushup', 4, 5, 6, 50]],
      facts: { birthYear: 1982, heightCm: 174, weight: 88, sessions: 2 },
    } };
    const packet = providerPacket(provider, data)!;
    expect(Object.isFrozen(packet)).toBe(true);
    expect(packet.body).not.toContain('PRIV-');
    const encoded = JSON.parse(JSON.parse(packet.body).messages[1].content);
    expect(encoded.context.facts).toEqual({ sessions: 2 });
    expect(encoded.context.active).toEqual([]);
    expect(encoded.context.draft).toEqual([[3,'pushup', 4, 5, 6, 50]]);
    expect(encoded.context.catalog).toHaveLength(1);
    expect(encoded.history).toBeUndefined();
    const current = providerPacket(provider, { ...data, question: '当前计划，每个动作两组' })!;
    expect(JSON.parse(JSON.parse(current.body).messages[1].content).context.active).toEqual(data.context.active);
    expect(providerPacket({ ...provider, address: 'http://127.0.0.1' }, data)).toBeNull();
  });

  it('授权前、拒绝后、重复提交及密钥出现在问题时均不联网', async () => {
    const { runner, send, publish } = setup();
    const pending = runner.run(basis, request());
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ phase: 'asking' }));
    expect(JSON.stringify(publish.mock.calls)).not.toContain(key);
    expect(await runner.run(basis, request())).toBeNull();
    expect(send).not.toHaveBeenCalled();
    runner.cancel();
    runner.approve();
    expect(await pending).toBeNull();
    const input = request();
    if (input.intent !== 'training') throw new Error();
    expect(await runner.run(basis, { ...input, question: key })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });

  it('只发一次原文，禁止重定向、Cookie 和来源页；在授权后再次检查数据', async () => {
    const { runner, send, publish, access } = setup();
    const pending = runner.run(basis, request());
    const first = publish.mock.calls[0]![0];
    if (first.phase !== 'asking') throw new Error();
    runner.approve();
    runner.approve();
    expect(await pending).toMatchObject({ ok: true, reply: draft });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(first.preview.endpoint, expect.objectContaining({
      method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      body: first.preview.body, headers: expect.objectContaining({ Authorization: 'Bearer ' + key }),
    }));
    expect(access.matchesDisk).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls.map(([s]) => s.phase)).toEqual(['asking','sending','idle']);
  });

  it.each(['切换服务商','移除密钥','内存修改','设备存储变化'])('授权前%s会拒绝旧预览', async kind => {
    const { runner, send, access } = setup();
    const pending = runner.run(basis, request());
    if (kind === '切换服务商') access.provider.mockReturnValue({ ...provider, address: 'https://other.example.org' });
    if (kind === '移除密钥') access.key.mockReturnValue('');
    if (kind === '内存修改') access.profileWhenCurrent.mockReturnValue(null);
    if (kind === '设备存储变化') access.matchesDisk.mockResolvedValue(false);
    runner.approve();
    expect(await pending).toEqual({ ok: false, error: 'stale' });
    expect(send).not.toHaveBeenCalled();
  });

  it('回包后不满足持久化版本即拒绝，不能凭旧数据出草稿', async () => {
    const { runner, send, access } = setup();
    access.matchesDisk.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const pending = runner.run(basis, request());
    runner.approve();
    expect(await pending).toMatchObject({ ok: false, error: 'stale' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('请求冻结时同时冻结限制，不能在等待时修改训练日以使错误回复通过', async () => {
    const { runner, send } = setup();
    const input = request();
    if (input.intent !== 'training') throw new Error();
    const pending = runner.run(basis, input);
    (input.context.constraints.scheduledDays as number[])[0] = 4;
    send.mockResolvedValueOnce(reply({ ...draft, days: [{ ...draft.days[0], weekday: 4 }] }));
    runner.approve();
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('训练日') });
  });

  it('口令、工具调用、截断、拒答、多结果、错误响应及超限回包均不泄露或被采纳', async () => {
    const message = { role: 'assistant', content: JSON.stringify(draft) };
    const good = { finish_reason: 'stop', message };
    const responses = [
      reply({ ...draft, title: key }),
      Response.json({ choices: [{ ...good, message: { ...message, tool_calls: [{}] } }] }),
      Response.json({ choices: [{ ...good, finish_reason: 'length' }] }),
      Response.json({ choices: [{ ...good, message: { ...message, refusal: 'no' } }] }),
      Response.json({ choices: [good, good] }),
      Response.json({ error: { message: key } }, { status: 401 }),
      Response.json({ error: { message: key } }, { status: 429 }),
      Response.json({ choices: [good], junk: 'a'.repeat(99 * 1024) }),
      reply({ ...draft, activate: true }),
    ];
    for (const response of responses) {
      const { runner, send } = setup();
      send.mockResolvedValueOnce(response);
      const pending = runner.run(basis, request());
      runner.approve();
      const result = await pending;
      expect(result).toMatchObject({ ok: false });
      expect(JSON.stringify(result)).not.toContain(key);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('超时与手动取消均中止，不重试；迟到的结果不能覆盖下一轮', async () => {
    vi.useFakeTimers();
    const { runner, send } = setup();
    let release!: (r: Response) => void;
    send.mockImplementationOnce(() => new Promise(() => {}))
      .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const slow = runner.run(basis, request());
    runner.approve();
    await vi.advanceTimersByTimeAsync(1001);
    expect(await slow).toMatchObject({ ok: false, error: expect.stringContaining('超时') });
    expect(send.mock.calls[0]![1]!.signal?.aborted).toBe(true);
    const cancelled = runner.run(basis, request());
    runner.approve();
    await vi.advanceTimersByTimeAsync(1);
    runner.cancel();
    expect(await cancelled).toBeNull();
    expect(send.mock.calls[1]![1]!.signal?.aborted).toBe(true);
    vi.useRealTimers();
    const next = runner.run(basis, request());
    release(reply({ ...draft, title: '旧回复' }));
    runner.approve();
    expect(await next).toEqual({ ok: true, reply: draft });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('营养与复盘均只接受选定范围，忽略私有额外字段', async () => {
    const input: CoachRequest = {
      intent: 'nutrition', context: { requestedBasis: 'protein', facts: {
        targetKcal: 1800, recordedKcal: 1200, recordedProteinG: 90, profileAge: 30,
      } }, question: '只调整蛋白目标', history: [],
    };
    const review: CoachRequest = {
      intent: 'nutrition-review', context: { facts: { entries: 3, weight: 70000 },
        advice: [['check-portions','PRIV-注入建议']] },
    };
    for (const request of [input, review]) {
      const { runner, send } = setup();
      const packet = providerPacket(provider, request)!;
      expect(packet.body).not.toMatch(/PRIV-|targetKcal|recordedKcal|profileAge|70000/);
      send.mockResolvedValueOnce(reply(request.intent === 'nutrition' ?
        { kind: 'nutrition', text: '修改两项', basis: 'formula' } : { kind: 'review', action: 'log-work-sets' }));
      const pending = runner.run(basis, request);
      runner.approve();
      expect(await pending).toMatchObject({ ok: false });
    }
  });
});
