import { describe, expect, it } from 'vitest';
import {
  AUTOSTART_GUIDE_KEY,
  isAutostartGuideShown,
  markAutostartGuideShown,
  shouldShowAutostartGuide,
} from './autostart-guide';

describe('shouldShowAutostartGuide', () => {
  it('仅在 Android 原生、正在打开提醒、且尚未引导过时出现', () => {
    expect(
      shouldShowAutostartGuide({ isAndroidNative: true, enabling: true, alreadyShown: false }),
    ).toBe(true);
  });

  it('网页端不出现', () => {
    expect(
      shouldShowAutostartGuide({ isAndroidNative: false, enabling: true, alreadyShown: false }),
    ).toBe(false);
  });

  it('关闭提醒时不出现', () => {
    expect(
      shouldShowAutostartGuide({ isAndroidNative: true, enabling: false, alreadyShown: false }),
    ).toBe(false);
  });

  it('已经引导过就不再出现', () => {
    expect(
      shouldShowAutostartGuide({ isAndroidNative: true, enabling: true, alreadyShown: true }),
    ).toBe(false);
  });
});

describe('引导标记存储', () => {
  it('写入后视为已引导', () => {
    const mem = new Map<string, string>();
    const storage = {
      getItem: (key: string) => mem.get(key) ?? null,
      setItem: (key: string, value: string) => {
        mem.set(key, value);
      },
    };
    expect(isAutostartGuideShown(storage)).toBe(false);
    markAutostartGuideShown(storage);
    expect(mem.get(AUTOSTART_GUIDE_KEY)).toBe('1');
    expect(isAutostartGuideShown(storage)).toBe(true);
  });

  it('存储抛错时按未引导处理，且标记时不向外抛', () => {
    expect(
      isAutostartGuideShown({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe(false);
    expect(() =>
      markAutostartGuideShown({
        setItem: () => {
          throw new Error('blocked');
        },
      }),
    ).not.toThrow();
  });
});
