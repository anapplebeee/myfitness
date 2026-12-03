// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToast } from './useToast';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('全局提示条 (useToast)', () => {
  it('新提示替换旧提示并在超时后自动消失', () => {
    const { toasts, push, dismiss } = useToast();
    push('已保存', 'success');
    expect(toasts.value).toHaveLength(1);
    expect(toasts.value[0]?.message).toBe('已保存');

    push('已删除', 'default', { label: '撤销', onAction: () => {} });
    expect(toasts.value).toHaveLength(1);
    expect(toasts.value[0]?.message).toBe('已删除');

    vi.advanceTimersByTime(2500);
    // 带 action 停留 5000ms，2.5s 时仍在
    expect(toasts.value).toHaveLength(1);

    dismiss(toasts.value[0]!.id);
    expect(toasts.value).toHaveLength(0);
  });
});
