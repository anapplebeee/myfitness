import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * node 环境没有 localStorage / window。这里放最小内存实现，
 * 比引入 jsdom 轻，也足够验证"开关读写 + 默认值"与"不排程"的分支。
 */
const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
};
beforeEach(() => {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { setTimeout, clearTimeout });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * 组间休息通知的偏好读写。
 *
 * 原生排程用模拟插件验证调用顺序。真正的后台送达仍需在真机上验收。
 */

const KEY = 'lianji.restNotify';

describe('偏好', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('默认开启', async () => {
    const m = await import('./useRestNotification');
    expect(m.restNotifyEnabled()).toBe(true);
  });

  it('关闭后读到 off', async () => {
    const m = await import('./useRestNotification');
    m.setRestNotifyEnabled(false);
    expect(m.restNotifyEnabled()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('off');
  });

  it('重新打开', async () => {
    const m = await import('./useRestNotification');
    m.setRestNotifyEnabled(false);
    m.setRestNotifyEnabled(true);
    expect(m.restNotifyEnabled()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('on');
  });

  it('结束时间为 null 时不排程也不报错', async () => {
    const m = await import('./useRestNotification');
    await expect(m.armRestNotification(null)).resolves.toBeUndefined();
  });

  it('已过期的结束时间不排程', async () => {
    const m = await import('./useRestNotification');
    await expect(m.armRestNotification(Date.now() - 5000)).resolves.toBeUndefined();
  });

  it('关闭开关后即使有时间也不排程', async () => {
    const m = await import('./useRestNotification');
    m.setRestNotifyEnabled(false);
    await expect(m.armRestNotification(Date.now() + 60000)).resolves.toBeUndefined();
  });

  it('disarm 在没有任何待触发通知时也不抛错', async () => {
    const m = await import('./useRestNotification');
    await expect(m.disarmRestNotification()).resolves.toBeUndefined();
  });
});

describe('原生休息提醒隔离与竞态', () => {
  const plugin = {
    cancel: vi.fn(),
    removeDeliveredNotificationsById: vi.fn(),
    checkPermissions: vi.fn(),
    checkExactNotificationSetting: vi.fn(),
    requestPermissions: vi.fn(),
    schedule: vi.fn(),
  };

  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    localStorage.clear();
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } });
    vi.doMock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }));
    plugin.checkPermissions.mockResolvedValue({ display: 'granted' });
    plugin.checkExactNotificationSetting.mockResolvedValue({ exact_alarm: 'granted' });
  });

  afterEach(() => {
    vi.doUnmock('@capacitor/local-notifications');
  });

  it('通知未授权时不自行弹权限框，不误删训练进度或每日提醒', async () => {
    const m = await import('./useRestNotification');
    plugin.checkPermissions.mockResolvedValue({ display: 'prompt' });
    await m.armRestNotification(Date.now() + 30_000);
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
    expect(m.lastRestNotifyError.value).toContain('开启本机通知');
    expect(plugin.cancel).toHaveBeenCalledExactlyOnceWith({ notifications: [{ id: 9101 }] });
    expect(plugin.removeDeliveredNotificationsById).toHaveBeenCalledExactlyOnceWith({ ids: [9101] });
  });

  it('本地偏好写入失败，依然在当前会话尊重关闭选择且不会悄悄重启排程', async () => {
    const m = await import('./useRestNotification');
    vi.stubGlobal('localStorage', {
      ...storage, setItem: () => { throw new Error('storage unavailable'); },
    });
    m.setRestNotifyEnabled(false);
    await m.armRestNotification(Date.now() + 30_000);
    expect(m.restNotifyEnabled()).toBe(false);
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(m.restPreferenceError.value).toContain('未保存');
    m.setRestNotifyEnabled(true);
    expect(m.restNotifyEnabled()).toBe(false);
    vi.stubGlobal('localStorage', storage);
    m.setRestNotifyEnabled(true);
    expect(m.restPreferenceError.value).toBeNull();
    expect(m.restNotifyEnabled()).toBe(true);
  });

  it('加减时间与跳过发生在系统慢响应期间，最终取消而非重建旧闹钟', async () => {
    const m = await import('./useRestNotification');
    const sequence: string[] = [];
    plugin.cancel.mockImplementation(() => sequence.push('cancel'));
    let finish!: () => void;
    plugin.schedule.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finish = () => { sequence.push('posted'); resolve(); };
    }));
    const first = m.armRestNotification(Date.now() + 10_000);
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalledOnce());
    const adjustment = m.armRestNotification(Date.now() + 40_000);
    const skip = m.disarmRestNotification();
    finish();
    await Promise.all([first, adjustment, skip]);
    expect(sequence).toEqual(['cancel', 'posted', 'cancel']);
    expect(plugin.schedule).toHaveBeenCalledOnce();
  });

  it('延长后只排一次最新时间，关闭偏好会清掉待触发与已送达的提醒', async () => {
    const m = await import('./useRestNotification');
    const end = Date.now() + 60_000;
    await Promise.all([m.armRestNotification(end - 30_000), m.armRestNotification(end)]);
    expect(plugin.schedule).toHaveBeenCalledExactlyOnceWith({ notifications: [expect.objectContaining({
      id: 9101, schedule: { at: new Date(end), allowWhileIdle: true },
    })] });
    m.setRestNotifyEnabled(false);
    await vi.waitFor(() => expect(plugin.removeDeliveredNotificationsById).toHaveBeenCalledTimes(2));
    expect(plugin.cancel).toHaveBeenCalledTimes(2);
  });
});

