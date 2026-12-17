import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';
import type { Session } from '../domain/types';
import type { WorkoutSurfaceState } from './useWorkoutSurface';

const bridge = {
  getStatus: vi.fn(),
  sync: vi.fn<(state: WorkoutSurfaceState) => Promise<void>>(),
  openLiveUpdateSettings: vi.fn<() => Promise<void>>(),
};
const native = vi.fn();
const platform = vi.fn();
const available = vi.fn();
const register = vi.fn();
const live = ref<string | null>(null);
const ready = ref(false);
const initError = ref<string | null>(null);
const permission = ref('prompt');
let session: Session;
let stop: (() => void) | undefined;
const NOW = Date.parse('2026-12-17T01:00:00Z');
const allowed = { statusSupported: true, statusAllowed: true, widgetSupported: true };
const mem = new Map<string, string>();

async function flush() {
  await nextTick();
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mem.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => mem.set(key, value),
    removeItem: (key: string) => mem.delete(key),
  });
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  native.mockReset().mockReturnValue(true);
  platform.mockReset().mockReturnValue('android');
  available.mockReset().mockReturnValue(true);
  register.mockReset().mockReturnValue(bridge);
  bridge.sync.mockReset().mockResolvedValue(undefined);
  bridge.getStatus.mockReset().mockResolvedValue(allowed);
  bridge.openLiveUpdateSettings.mockReset().mockResolvedValue(undefined);
  live.value = 'private-session-id';
  ready.value = true;
  permission.value = 'prompt';
  initError.value = null;
  session = reactive({
    id: live.value, title: '个人训练计划', note: 'private note', status: 'active', endedAt: null,
    restEndsAt: new Date(NOW + 30_000).toISOString(),
    exercises: [{ exerciseId: 'personal', sets: [
      { status: 'completed', kind: 'warmup' },
      { status: 'completed', kind: 'work', loadGrams: 42500 },
      { status: 'planned', kind: 'work' },
      { status: 'skipped', kind: 'work', skippedByPlan: true },
    ] }],
  } as Session);
  vi.doMock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: native, getPlatform: platform, isPluginAvailable: available }, registerPlugin: register,
  }));
  vi.doMock('./useOverlay', () => ({ liveSessionId: live }));
  vi.doMock('./useReminders', () => ({ useReminders: () => ({ permission }) }));
  vi.doMock('../store/appStore', () => ({ store: { ready, initError, findSession: () => session } }));
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  await flush();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const key of ['@capacitor/core', './useOverlay', './useReminders', '../store/appStore']) vi.doUnmock(key);
});

async function setup() {
  const mod = await import('./useWorkoutSurface');
  const installed = mod.installWorkoutSurface();
  stop = installed?.stop;
  await flush();
  return { ...mod.useWorkoutSurface(), installed };
}

describe('训练系统显示（模拟 Capacitor 桥，不代替系统验收）', () => {
  it('旧安装和 iOS 不打开安卓设置。受支持安卓仅在用户点击时打开，返回后重读资格', async () => {
    const { openLiveUpdateSettings, installed, capabilities } = await setup();
    expect(await openLiveUpdateSettings()).toBe(false);
    expect(bridge.openLiveUpdateSettings).not.toHaveBeenCalled();
    bridge.getStatus.mockResolvedValue({ ...allowed, liveUpdateSupported: true, liveUpdateAllowed: false });
    await installed?.resume();
    await flush();
    expect(capabilities.value?.liveUpdateAllowed).toBe(false);
    expect(bridge.openLiveUpdateSettings).not.toHaveBeenCalled();
    bridge.openLiveUpdateSettings.mockRejectedValueOnce(new Error('No OEM activity'));
    expect(await openLiveUpdateSettings()).toBe(false);
    expect(await openLiveUpdateSettings()).toBe(true);
    expect(bridge.openLiveUpdateSettings).toHaveBeenCalledTimes(2);
    platform.mockReturnValue('ios');
    expect(await openLiveUpdateSettings()).toBe(false);
    expect(bridge.openLiveUpdateSettings).toHaveBeenCalledTimes(2);
    platform.mockReturnValue('android');
    bridge.getStatus.mockResolvedValue({ ...allowed, liveUpdateSupported: true, liveUpdateAllowed: true });
    await installed?.resume();
    await flush();
    expect(capabilities.value?.liveUpdateAllowed).toBe(true);
  });
  it('Web 和没有真实插件的旧安装包不注册、不展示系统功能', async () => {
    native.mockReturnValue(false);
    const mod = await import('./useWorkoutSurface');
    expect(mod.installWorkoutSurface()).toBeUndefined();
    native.mockReturnValue(true);
    available.mockReturnValue(false);
    expect(mod.installWorkoutSurface()).toBeUndefined();
    expect(register).not.toHaveBeenCalled();
    expect(bridge.sync).not.toHaveBeenCalled();
  });

  it('默认两个入口都关闭；启用后传递工作组总数和截止时间，不发送个人信息', async () => {
    const { setPreference } = await setup();
    expect(register).toHaveBeenCalledWith('WorkoutSurface');
    expect(bridge.sync).toHaveBeenLastCalledWith({
      active: false, completedSets: 0, totalSets: 0, restEndsAtMs: 0, showStatus: false, showWidget: false,
    });
    setPreference('status', true);
    await flush();
    expect(bridge.sync).toHaveBeenLastCalledWith({
      active: true, completedSets: 1, totalSets: 2, restEndsAtMs: NOW + 30_000, showStatus: true, showWidget: false,
    });
    bridge.sync.mockClear();
    session.note = '也是私密的';
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bridge.sync).not.toHaveBeenCalled();
    session.restEndsAt = new Date(NOW + 60_000).toISOString();
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].restEndsAtMs).toBe(NOW + 60_000);
    await vi.advanceTimersByTimeAsync(49_999);
    expect(bridge.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(bridge.sync.mock.lastCall?.[0].restEndsAtMs).toBe(0);
    expect(bridge.sync.mock.lastCall?.[0].active).toBe(true);
  });

  it('通知权限撤销不影响用户选中的小组件；重新授权、跳过休息、关闭录制都刷新', async () => {
    const { setPreference, installed } = await setup();
    setPreference('status', true);
    setPreference('widget', true);
    await flush();
    bridge.getStatus.mockResolvedValue({ ...allowed, statusAllowed: false });
    await installed?.resume();
    await flush();
    expect(bridge.sync.mock.lastCall?.[0]).toMatchObject({ active: true, showStatus: false, showWidget: true });
    bridge.getStatus.mockResolvedValue(allowed);
    permission.value = 'granted';
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].showStatus).toBe(true);
    session.restEndsAt = null;
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].restEndsAtMs).toBe(0);
    live.value = null;
    await flush();
    expect(bridge.sync.mock.lastCall?.[0]).toMatchObject({ active: false, totalSets: 0, restEndsAtMs: 0 });
  });

  it('存储未就绪、加载失败、暂停、结束、删除和错误截止时间均不复用旧状态', async () => {
    const { setPreference } = await setup();
    ready.value = false;
    setPreference('widget', true);
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].active).toBe(false);
    ready.value = true;
    initError.value = 'read failed';
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].active).toBe(false);
    initError.value = null;
    session.restEndsAt = 'invalid';
    await flush();
    expect(bridge.sync.mock.lastCall?.[0]).toMatchObject({ active: true, restEndsAtMs: 0 });
    for (const status of ['paused', 'completed', 'discarded'] as const) {
      session.status = status;
      await flush();
      expect(bridge.sync.mock.lastCall?.[0].active).toBe(false);
    }
    session.status = 'active';
    session.deletedAt = new Date().toISOString();
    await flush();
    expect(bridge.sync.mock.lastCall?.[0].active).toBe(false);
  });

  it('延迟完成的启动不会覆盖关闭动作；桥失败可前台重试，销毁后不再同步', async () => {
    const { setPreference, installed, error } = await setup();
    let finish!: () => void;
    bridge.sync.mockClear().mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    setPreference('status', true);
    await flush();
    session.restEndsAt = new Date(NOW + 60_000).toISOString();
    await flush();
    setPreference('status', false);
    await flush();
    expect(bridge.sync).toHaveBeenCalledTimes(1);
    finish();
    await flush();
    expect(bridge.sync).toHaveBeenCalledTimes(2);
    expect(bridge.sync.mock.lastCall?.[0].active).toBe(false);
    bridge.sync.mockRejectedValueOnce(new Error('private'));
    setPreference('status', true);
    await flush();
    expect(error.value).toContain('未能同步');
    await installed?.resume();
    await flush();
    expect(error.value).toBe('');
    stop?.();
    stop = undefined;
    await flush();
    expect(bridge.sync.mock.lastCall?.[0]).toMatchObject({ active: false, showStatus: false, showWidget: false });
    bridge.sync.mockClear();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(bridge.sync).not.toHaveBeenCalled();
  });
});
