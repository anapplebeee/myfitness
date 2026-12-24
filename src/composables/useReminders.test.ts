import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { DEFAULT_REMINDERS } from '../domain/reminders';

const plugin = {
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  cancel: vi.fn(),
  schedule: vi.fn(),
  checkExactNotificationSetting: vi.fn(),
};

function fixture() {
  return {
    ready: ref(false),
    savedAt: ref<string | null>(null),
    state: { reminders: { ...DEFAULT_REMINDERS } },
    waterTotalFor: () => 1700,
  };
}
let store: ReturnType<typeof fixture>;
let scope = effectScope();

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  scope = effectScope();
  store = fixture();
  vi.doMock('../store/appStore', () => ({ store }));
  vi.doMock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }));
  vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true } });
  plugin.checkPermissions.mockResolvedValue({ display: 'granted' });
  plugin.getPending.mockResolvedValue({ notifications: [{ id: 9101 }, { id: 1001 }, { id: 6500 }] });
  plugin.checkExactNotificationSetting.mockResolvedValue({ exact_alarm: 'granted' });
});

afterEach(() => {
  scope.stop();
  vi.unstubAllGlobals();
  vi.doUnmock('../store/appStore');
  vi.doUnmock('@capacitor/local-notifications');
});

describe('每日提醒（模拟 Capacitor，不代表真机送达）', () => {
  it('从系统设置恢复时只刷新权限；权限重新允许后按最新偏好排一次', async () => {
    store.ready.value = true;
    plugin.checkPermissions.mockResolvedValueOnce({ display: 'denied' });
    const reminders = (await import('./useReminders')).useReminders();
    await scope.run(reminders.setupReminders);
    store.state.reminders = { ...DEFAULT_REMINDERS, workoutEnabled: false, waterEnabled: false };
    await reminders.resumeReminders();
    expect(reminders.permission.value).toBe('granted');
    expect(plugin.cancel).toHaveBeenCalledExactlyOnceWith({ notifications: [{ id: 1001 }] });
    expect(plugin.schedule).not.toHaveBeenCalled();
    await reminders.resumeReminders();
    expect(plugin.getPending).toHaveBeenCalledOnce();
    plugin.checkPermissions.mockResolvedValueOnce({ display: 'denied' });
    await reminders.resumeReminders();
    expect(reminders.permission.value).toBe('denied');
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
    expect(plugin.getPending).toHaveBeenCalledOnce();
  });

  it('首次读取系统队列仍在等待时，已落盘的新设置不被旧设置覆盖', async () => {
    store.ready.value = true;
    let release!: () => void;
    plugin.getPending.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ notifications: [{ id: 1001 }] });
    }));
    const reminders = (await import('./useReminders')).useReminders();
    const start = scope.run(reminders.setupReminders);
    await vi.waitFor(() => expect(plugin.getPending).toHaveBeenCalledOnce());
    store.state.reminders = { ...DEFAULT_REMINDERS, workoutEnabled: false, waterEnabled: false };
    store.savedAt.value = '2026-12-17T01:02:00Z';
    await nextTick();
    release();
    await start;
    await vi.waitFor(() => expect(plugin.cancel).toHaveBeenCalledOnce());
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it('卸载停止旧订阅；重装时能重新读取本机权限，旧异步结果不能倒灌', async () => {
    store.ready.value = true;
    let release!: () => void;
    plugin.checkPermissions.mockImplementationOnce(() => new Promise((resolve) => {
      release = () => resolve({ display: 'denied' });
    }));
    const reminders = (await import('./useReminders')).useReminders();
    const start = scope.run(reminders.setupReminders);
    await vi.waitFor(() => expect(plugin.checkPermissions).toHaveBeenCalledOnce());
    scope.stop();
    scope = effectScope();
    await scope.run(reminders.setupReminders);
    release();
    await start;
    expect(reminders.permission.value).toBe('granted');
    expect(plugin.schedule).toHaveBeenCalledOnce();
    store.state.reminders = { ...DEFAULT_REMINDERS, waterEnabled: false };
    store.savedAt.value = '2026-12-17T01:08:00Z';
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(2));
  });

  it('存储就绪前不发送种子设置，恢复后采用本机关闭的偏好且不取消休息计时', async () => {
    const { setupReminders } = (await import('./useReminders')).useReminders();
    const started = scope.run(setupReminders);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(plugin.getPending).not.toHaveBeenCalled();
    store.state.reminders = { ...DEFAULT_REMINDERS, workoutEnabled: false, waterEnabled: false };
    store.ready.value = true;
    await started;
    await vi.waitFor(() => expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1001 }] }));
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
  });

  it('仅重新排每日通知；重复喝水提醒不固化排程当天的饮水量', async () => {
    store.ready.value = true;
    store.state.reminders = { ...DEFAULT_REMINDERS, workoutTime: '07:45', waterStart: '06:30', waterEnd: '06:30' };
    const { setupReminders } = (await import('./useReminders')).useReminders();
    await scope.run(setupReminders);
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1001 }] });
    expect(plugin.schedule).toHaveBeenCalledExactlyOnceWith({
      notifications: [
        expect.objectContaining({
          id: 1000, body: expect.not.stringContaining('1700'),
          schedule: { on: { hour: 6, minute: 30 }, repeats: true, allowWhileIdle: true },
        }),
        expect.objectContaining({
          id: 1001, schedule: { on: { hour: 7, minute: 45 }, repeats: true, allowWhileIdle: true },
        }),
      ],
    });
    store.savedAt.value = '2026-12-16T01:00:00Z';
    await Promise.resolve();
    expect(plugin.schedule).toHaveBeenCalledTimes(1);
    // 备份/同步恢复设置只在成功落盘后重排。
    store.state.reminders = { ...store.state.reminders, workoutEnabled: false };
    store.savedAt.value = '2026-12-16T01:01:00Z';
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(2));
    expect(plugin.schedule.mock.calls[1]?.[0].notifications).toHaveLength(1);
  });

  it('本机未授权时，导入的设置和手动重排均不请求权限、取消或写入通知', async () => {
    store.ready.value = true;
    plugin.checkPermissions.mockResolvedValue({ display: 'denied' });
    const reminders = (await import('./useReminders')).useReminders();
    await scope.run(reminders.setupReminders);
    await reminders.applySchedule();
    expect(reminders.permission.value).toBe('denied');
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
    expect(plugin.cancel).not.toHaveBeenCalled();
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it('Android 缺少「闹钟和提醒」精确闹钟权限时给出明确提示，授权后恢复', async () => {
    store.ready.value = true;
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' } });
    plugin.checkExactNotificationSetting.mockResolvedValue({ exact_alarm: 'denied' });
    const reminders = (await import('./useReminders')).useReminders();
    await scope.run(reminders.setupReminders);
    // 仍然尝试排程，但明确告诉用户缺的是特殊权限
    expect(plugin.schedule).toHaveBeenCalledOnce();
    expect(reminders.error.value).toContain('闹钟和提醒');
    // 用户在系统设置授权后回到应用：重新排程并清除提示
    plugin.checkExactNotificationSetting.mockResolvedValue({ exact_alarm: 'granted' });
    await reminders.resumeReminders();
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(2));
    expect(reminders.error.value).toBeNull();
  });

  it('非 Android（iOS）不检查精确闹钟权限', async () => {
    store.ready.value = true;
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } });
    plugin.checkExactNotificationSetting.mockResolvedValue({ exact_alarm: 'denied' });
    const reminders = (await import('./useReminders')).useReminders();
    await scope.run(reminders.setupReminders);
    expect(plugin.checkExactNotificationSetting).not.toHaveBeenCalled();
    expect(plugin.schedule).toHaveBeenCalledOnce();
    expect(reminders.error.value).toBeNull();
  });
});
