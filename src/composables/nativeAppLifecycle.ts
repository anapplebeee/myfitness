import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';

/** Optional OS events must never block loading the local diary, even if a bridge is slow or missing. */
export function installNativeAppLifecycle(events: {
  back: () => boolean;
  resume: () => void;
  pause: () => void;
}): (() => void) | undefined {
  if (!Capacitor.isNativePlatform()) return;
  let stopped = false;
  const listeners: PluginListenerHandle[] = [];

  async function remove(handle: PluginListenerHandle) {
    try { await handle.remove(); } catch { /* The OS may already have torn down the bridge. */ }
  }

  async function listen(register: () => Promise<PluginListenerHandle>) {
    try {
      const handle = await register();
      if (stopped) await remove(handle);
      else listeners.push(handle);
    } catch {
      // The web lifecycle and persistence listeners are independent fallbacks.
    }
  }

  void listen(() => NativeApp.addListener('appStateChange', ({ isActive }) => {
    if (!stopped) (isActive ? events.resume : events.pause)();
  }));
  if (Capacitor.getPlatform() === 'android') {
    void listen(() => NativeApp.addListener('backButton', async () => {
      if (stopped || events.back()) return;
      try { await NativeApp.minimizeApp(); } catch { /* Already backgrounded or unsupported. */ }
    }));
  }
  return () => {
    stopped = true;
    for (const handle of listeners.splice(0)) void remove(handle);
  };
}
