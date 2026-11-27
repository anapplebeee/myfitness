/** Android 自启动引导：纯判断与存储，不依赖 Vue 组件。 */

export const AUTOSTART_GUIDE_KEY = 'lianji.autostartGuideShown';

export function isAutostartGuideShown(
  storage: { getItem(key: string): string | null } = localStorage,
): boolean {
  try {
    return storage.getItem(AUTOSTART_GUIDE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markAutostartGuideShown(
  storage: { setItem(key: string, value: string): void } = localStorage,
): void {
  try {
    storage.setItem(AUTOSTART_GUIDE_KEY, '1');
  } catch {
    /* 写不进去最多下次再引导一次 */
  }
}

/**
 * 首次打开训练 / 喝水 / 组间提醒时，是否弹出系统设置引导。
 * 只在 Android 原生、正在打开提醒、且还没引导过时出现；网页端不弹。
 */
export function shouldShowAutostartGuide(input: {
  isAndroidNative: boolean;
  enabling: boolean;
  alreadyShown: boolean;
}): boolean {
  return input.isAndroidNative && input.enabling && !input.alreadyShown;
}
