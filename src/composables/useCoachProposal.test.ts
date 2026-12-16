import { describe, expect, it, vi } from 'vitest';
import { useCoachProposal, type CoachProposal } from './useCoachProposal';

const basis = { dataset: 'synthetic', date: '2026-12-16', generation: 3 };
const training = (): CoachProposal => ({
  kind: 'training', basis, id: 'tpl_ai_test', constraints: { allowedDays: [3] },
  plan: {
    kind: 'training', title: '合成草稿', text: '核对后保存',
    days: [{ weekday: 3, name: '示例', movements: [{ id: 'pushup', sets: 2, low: 6, high: 8, rest: 90 }] }],
  },
});
const nutrition: CoachProposal = {
  kind: 'nutrition', basis, target: { ok: true, revision: 'test-frozen', kcal: null, protein: 100, basis: '合成', choice: 'protein' },
};
const setup = () => {
  const isCurrent = vi.fn(() => true);
  const commit = vi.fn(async (_: CoachProposal): Promise<{ ok: true; message: string } | { ok: false; error: string }> =>
    ({ ok: true, message: '落盘后回执' }));
  return { commit, isCurrent, flow: useCoachProposal({ commit, isCurrent, staleMessage: '过期' }) };
};

describe('教练确认与事务端口', () => {
  it('草稿与查看都不会写入，退回对话后仍须再次核对', async () => {
    const { commit, flow } = setup();
    flow.offer(training());
    expect(await flow.confirm()).toBeNull();
    flow.review();
    expect(flow.checking.value).toBe(true);
    flow.back();
    expect(await flow.confirm()).toBeNull();
    expect(commit).not.toHaveBeenCalled();
    flow.review();
    expect(await flow.confirm()).toEqual({ ok: true, message: '落盘后回执' });
    expect(commit).toHaveBeenCalledOnce();
    expect(flow.receipt.value).toBe('落盘后回执');
  });

  it('不接受未经范围确认的饮食；过期后不提交也不保留确认状态', async () => {
    const { commit, flow, isCurrent } = setup();
    flow.offer(nutrition);
    flow.review();
    expect(await flow.confirm()).toMatchObject({ ok: false, error: '请先核对适用范围。' });
    flow.accepted.value = true;
    isCurrent.mockReturnValue(false);
    expect(await flow.confirm()).toEqual({ ok: false, error: '过期' });
    expect(flow.target.value).toBeUndefined();
    expect(flow.accepted.value).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });

  it('写入中重复操作不重入，写入收到实际确认的快照；失败不显示已保存', async () => {
    const { commit, flow } = setup();
    let complete!: (value: { ok: false; error: string }) => void;
    commit.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    flow.offer(training());
    flow.review();
    const running = flow.confirm();
    flow.plan.value!.days[0]!.movements[0]!.sets = 3;
    expect(flow.saving.value).toBe(true);
    expect(await flow.confirm()).toBeNull();
    expect(commit.mock.calls[0]![0]).toMatchObject({ plan: { days: [{ movements: [{ sets: 2 }] }] } });
    expect(flow.receipt.value).toBe('');
    complete({ ok: false, error: '未成功' });
    expect(await running).toEqual({ ok: false, error: '未成功' });
    expect(flow.receipt.value).toBe('');
    expect(flow.checking.value).toBe(true);
    expect(await flow.confirm()).toMatchObject({ ok: true });
    expect(commit.mock.calls[1]![0]).toMatchObject({ plan: { days: [{ movements: [{ sets: 3 }] }] } });
  });

  it('保留已有草稿时更新其确认约束；新约束冲突时旧草稿退出预览', async () => {
    const { commit, flow } = setup();
    flow.offer(training());
    flow.refineConstraints({ allowedDays: [3], forbiddenDays: [6], setsPerMovement: 2 });
    expect(flow.planConstraints.value).toMatchObject({ forbiddenDays: [6], setsPerMovement: 2 });
    flow.review();
    expect(await flow.confirm()).toMatchObject({ ok: true });
    expect(commit.mock.calls[0]![0]).toMatchObject({ constraints: { forbiddenDays: [6], setsPerMovement: 2 } });
    flow.offer(training());
    flow.refineConstraints({ allowedDays: [6] });
    flow.review();
    expect(await flow.confirm()).toBeNull();
    expect(flow.plan.value).toBeUndefined();
    expect(commit).toHaveBeenCalledOnce();
  });
});
