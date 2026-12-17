import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installNativeAppLifecycle } from './nativeAppLifecycle';

const native = vi.hoisted(() => ({
  isNativePlatform: vi.fn(), getPlatform: vi.fn(), addListener: vi.fn(), minimizeApp: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({ Capacitor: native }));
vi.mock('@capacitor/app', () => ({ App: native }));

const events = { resume: vi.fn(), pause: vi.fn(), back: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  native.isNativePlatform.mockReturnValue(true);
  native.getPlatform.mockReturnValue('android');
});

describe('原生 App 生命周期（模拟桥，不依赖设备）', () => {
  it('Web 不注册，iOS 只订阅前后台', () => {
    native.isNativePlatform.mockReturnValueOnce(false);
    expect(installNativeAppLifecycle(events)).toBeUndefined();
    expect(native.addListener).not.toHaveBeenCalled();
    native.getPlatform.mockReturnValue('ios');
    native.addListener.mockResolvedValue({ remove: vi.fn() });
    installNativeAppLifecycle(events)?.();
    expect(native.addListener).toHaveBeenCalledExactlyOnceWith('appStateChange', expect.any(Function));
  });

  it('一条订阅失败不阻塞启动或另一条事件，卸载后迟到的句柄也会被清理', async () => {
    const remove = vi.fn();
    let finish!: () => void;
    native.addListener.mockImplementation((name) => {
      if (name === 'backButton') throw new Error('not supported');
      return new Promise((resolve) => { finish = () => resolve({ remove }); });
    });
    const stop = installNativeAppLifecycle(events);
    expect(typeof stop).toBe('function');
    const onState = native.addListener.mock.calls[0]![1];
    onState({ isActive: true });
    onState({ isActive: false });
    stop?.();
    onState({ isActive: true });
    finish();
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    expect(events.resume).toHaveBeenCalledOnce();
    expect(events.pause).toHaveBeenCalledOnce();
  });

  it('Android 返回优先关闭浮层，只有未消费才最小化；重复卸载不重复释放', async () => {
    const remove = vi.fn().mockRejectedValue(new Error('already closed'));
    native.addListener.mockRejectedValueOnce(new Error('app state unsupported')).mockResolvedValue({ remove });
    const stop = installNativeAppLifecycle(events);
    const back = native.addListener.mock.calls[1]![1];
    events.back.mockReturnValueOnce(true).mockReturnValue(false);
    await back();
    expect(native.minimizeApp).not.toHaveBeenCalled();
    await back();
    expect(native.minimizeApp).toHaveBeenCalledOnce();
    stop?.();
    stop?.();
    await back();
    expect(remove).toHaveBeenCalledOnce();
    expect(events.back).toHaveBeenCalledTimes(2);
  });
});
