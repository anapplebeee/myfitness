import { describe, expect, it, vi } from 'vitest';
import { installPersistLifecycle } from './persistLifecycle';

function fakeDoc(visibility: DocumentVisibilityState) {
  const listeners = new Map<string, Set<EventListener>>();
  const doc = {
    visibilityState: visibility,
    addEventListener(type: string, fn: EventListener) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of listeners.get(type) ?? []) fn(new Event(type));
    },
  };
  return doc;
}

function fakeWin() {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    addEventListener(type: string, fn: EventListener) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: EventListener) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string) {
      for (const fn of listeners.get(type) ?? []) fn(new Event(type));
    },
  };
}

describe('installPersistLifecycle', () => {
  it('页面隐藏时才会 flush', () => {
    const flush = vi.fn();
    const doc = fakeDoc('visible');
    const win = fakeWin();
    installPersistLifecycle(() => true, flush, { document: doc as unknown as Document, window: win as unknown as Window });

    doc.dispatch('visibilitychange');
    expect(flush).not.toHaveBeenCalled();

    doc.visibilityState = 'hidden';
    doc.dispatch('visibilitychange');
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('pagehide 也会 flush（有的 WebView 只可靠这个事件）', () => {
    const flush = vi.fn();
    const doc = fakeDoc('visible');
    const win = fakeWin();
    installPersistLifecycle(() => true, flush, { document: doc as unknown as Document, window: win as unknown as Window });

    win.dispatch('pagehide');
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it('shouldFlush 为 false 时不写盘（例如尚未 init 完成）', () => {
    const flush = vi.fn();
    const doc = fakeDoc('hidden');
    const win = fakeWin();
    installPersistLifecycle(() => false, flush, { document: doc as unknown as Document, window: win as unknown as Window });

    doc.dispatch('visibilitychange');
    win.dispatch('pagehide');
    expect(flush).not.toHaveBeenCalled();
  });

  it('卸载后不再响应事件', () => {
    const flush = vi.fn();
    const doc = fakeDoc('hidden');
    const win = fakeWin();
    const uninstall = installPersistLifecycle(() => true, flush, {
      document: doc as unknown as Document,
      window: win as unknown as Window,
    });

    uninstall();
    doc.dispatch('visibilitychange');
    win.dispatch('pagehide');
    expect(flush).not.toHaveBeenCalled();
  });
});
