import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  backLayerCount,
  pushBackLayer,
  requestBack,
  resetBackLayers,
  setBackFallback,
} from './useBackLayer';

afterEach(() => {
  resetBackLayers();
  setBackFallback(null);
});

describe('全局返回栈 (useBackLayer)', () => {
  it('按 LIFO 顺序关闭最上层浮层，注销函数重复调用幂等', () => {
    const order: string[] = [];
    const r1 = pushBackLayer(() => order.push('first'));
    const r2 = pushBackLayer(() => order.push('second'));
    expect(backLayerCount()).toBe(2);

    expect(requestBack()).toBe(true);
    expect(order).toEqual(['second']);
    expect(backLayerCount()).toBe(1);

    // 已被弹出的层再调用 release 不误删下层
    r2();
    expect(backLayerCount()).toBe(1);

    r1();
    r1();
    expect(backLayerCount()).toBe(0);
  });

  it('无浮层时委托给兜底回调', () => {
    const fb = vi.fn(() => true);
    setBackFallback(fb);
    expect(requestBack()).toBe(true);
    expect(fb).toHaveBeenCalledTimes(1);
  });
});
