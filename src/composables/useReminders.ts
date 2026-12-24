/**
 * 本地提醒适配层。
 *
 * 两条通路分开实现，不再共用一套 schedule 参数：
 * - 原生（Android/iOS）：Capacitor Local Notifications，在系统允许自启动 /
 *   后台运行（部分机型还要允许后台弹出）时，才可能在切到后台后送达；
 *   用 `schedule.on` 按每天固定时刻重复。这不是「关闭也能提醒」的保证。
 * - 网页/PWA：插件 Web 实现并不按 `on` 延时（实测 23:59 的计划会立即触发），
 *   这里改为前台按分钟轮询 + Notification API，页面开着才生效。
 */

import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue';
import type { LocalNotificationSchema } from '@capacitor/local-notifications';
import { store } from '../store/appStore';
import { dueReminders, normalizeReminders, waterTimes } from '../domain/reminders';

export type NotificationPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

const permission = ref<NotificationPermission>('prompt');
const busy = ref(false);
const error = ref<string | null>(null);
let started = false;
let pollTimer: number | null = null;
let permissionProbe = 0;
let requesting = false;

/** 已触发记录：key = 日期-类型-时刻，避免同一分钟重复弹。 */
const FIRED_KEY = 'lianji.reminder.fired';

const permissionLabel = computed(() => {
  switch (permission.value) {
    case 'granted':
      return '已允许';
    case 'denied':
      return '已拒绝（需在系统设置里改）';
    case 'unsupported':
      return '当前环境不支持';
    default:
      return '未授权';
  }
});

function isNative(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

async function loadPlugin() {
  return import('@capacitor/local-notifications');
}

/**
 * Android 12+ 的每日定时通知使用 allowWhileIdle（精确闹钟）。
 * Android 14+ 新装应用默认不授予 SCHEDULE_EXACT_ALARM，排程会失败或不准时。
 * 返回 true 表示缺少该特殊权限；非 Android 或插件不支持检查时按可用处理。
 */
async function androidExactAlarmMissing(LocalNotifications: Awaited<ReturnType<typeof loadPlugin>>['LocalNotifications']): Promise<boolean> {
  const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  if (cap?.getPlatform?.() !== 'android') return false;
  const check = (LocalNotifications as unknown as {
    checkExactNotificationSetting?: () => Promise<{ exact_alarm?: string }>;
  }).checkExactNotificationSetting;
  if (typeof check !== 'function') return false;
  try {
    const res = await check.call(LocalNotifications);
    return res?.exact_alarm !== 'granted';
  } catch {
    return false;
  }
}

function webPermission(): NotificationPermission {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission === 'default' ? 'prompt' : Notification.permission;
}

async function refreshPermission(): Promise<boolean> {
  if (requesting) return false;
  const probe = ++permissionProbe;
  if (!isNative()) {
    permission.value = webPermission();
    return true;
  }
  try {
    const { LocalNotifications } = await loadPlugin();
    const res = await LocalNotifications.checkPermissions();
    if (probe === permissionProbe) permission.value = (res.display as NotificationPermission) ?? 'prompt';
  } catch {
    if (probe === permissionProbe) permission.value = 'unsupported';
  }
  return probe === permissionProbe;
}

async function requestPermission(): Promise<void> {
  if (requesting) return;
  const probe = ++permissionProbe;
  requesting = true;
  busy.value = true;
  error.value = null;
  try {
    if (!isNative()) {
      if (typeof Notification === 'undefined') {
        permission.value = 'unsupported';
        return;
      }
      await Notification.requestPermission();
      if (probe === permissionProbe) permission.value = webPermission();
      return;
    }
    const { LocalNotifications } = await loadPlugin();
    const res = await LocalNotifications.requestPermissions();
    if (probe === permissionProbe) permission.value = (res.display as NotificationPermission) ?? 'prompt';
  } catch {
    if (probe === permissionProbe) permission.value = isNative() ? 'unsupported' : webPermission();
  } finally {
    if (probe === permissionProbe) {
      busy.value = false;
      requesting = false;
    }
  }
}

/* ---------- 网页：前台轮询 ---------- */

function firedMap(): Record<string, number> {
  try {
    const map = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '{}');
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  } catch {
    return {};
  }
}

function markFired(key: string): void {
  const map = firedMap();
  map[key] = Date.now();
  const cutoff = Date.now() - 3 * 86_400_000;
  for (const k of Object.keys(map)) {
    if ((map[k] ?? 0) < cutoff) delete map[k];
  }
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(map));
  } catch {
    /* 存不下只影响去重，不影响提醒本身 */
  }
}

/** 检查"现在这一分钟"是否有提醒要弹；纯判断在 domain/reminders.ts。 */
function pollWeb(): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const settings = normalizeReminders(store.state.reminders);
  const now = new Date();
  const due = dueReminders(now, settings, store.waterTotalFor());
  if (!due.length) return;
  const fired = firedMap();
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  for (const item of due) {
    const key = `${day}-${item.kind}-${item.time}`;
    if (fired[key]) continue;
    try {
      new Notification(item.title, { body: item.body, tag: key });
      markFired(key);
    } catch {
      /* 某些环境不允许直接构造通知 */
    }
  }
}

function startWebLoop(): void {
  if (pollTimer !== null) return;
  pollWeb();
  pollTimer = window.setInterval(pollWeb, 20_000);
  document.addEventListener('visibilitychange', pollOnReturn);
}

function pollOnReturn(): void {
  if (!document.hidden) pollWeb();
}

/* ---------- 原生：系统级排程 ---------- */

// 每天最密 30 分钟一次，共 48 个饮水时刻，再加 1 个训练提醒。
// 组间倒计时（9101）与其他功能的队列不属于本模块。
const DAILY_START = 1000;
const DAILY_END = DAILY_START + 48;
let lastSettings: string | null = null;
let queuedSettings: string | null = null;
let scheduled = Promise.resolve();
let revision = 0;

function settingsKey(): string {
  return JSON.stringify(normalizeReminders(store.state.reminders));
}

function applySchedule(): Promise<void> {
  // 跳过排队中的旧请求；已进入桥接的请求串行收尾，再应用最新设置。
  const version = ++revision;
  queuedSettings = settingsKey();
  const run = async () => {
    try { await scheduleLatest(version); }
    finally { if (version === revision) queuedSettings = null; }
  };
  scheduled = scheduled.then(run, run);
  return scheduled;
}

async function scheduleLatest(version: number): Promise<void> {
  if (!store.ready.value || version !== revision) return;
  const settings = normalizeReminders(store.state.reminders);
  let exactAlarmMissing = false;
  busy.value = true;
  error.value = null;
  try {
    if (permission.value !== 'granted') {
      error.value = isNative()
        ? '请先在本机允许通知。'
        : '网页版需要允许通知，且页面保持打开才能提醒。';
      return;
    }
    if (!isNative()) {
      startWebLoop();
      lastSettings = JSON.stringify(settings);
      return;
    }

    lastSettings = null;
    const { LocalNotifications } = await loadPlugin();
    exactAlarmMissing = await androidExactAlarmMissing(LocalNotifications);
    const pending = await LocalNotifications.getPending();
    if (version !== revision || permission.value !== 'granted') return;
    const daily = pending.notifications
      .filter(({ id }) => id >= DAILY_START && id <= DAILY_END)
      .map(({ id }) => ({ id }));
    if (daily.length) await LocalNotifications.cancel({ notifications: daily });
    if (version !== revision || permission.value !== 'granted') return;

    const notifications: LocalNotificationSchema[] = [];
    let id = DAILY_START;

    if (settings.waterEnabled) {
      for (const t of waterTimes(settings)) {
        const [hour, minute] = t.split(':').map(Number);
        notifications.push({
          id: id++,
          title: '该喝水了',
          // 系统会跨天重复同一条文案，不能把排程那刻的摄入量当成明天的实时值。
          body: '补一杯水，别等渴了才喝',
          schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: true },
        });
      }
    }

    if (settings.workoutEnabled) {
      const [hour, minute] = settings.workoutTime.split(':').map(Number);
      notifications.push({
        id: id++,
        title: '该训练了',
        body: '打开 MyFit，看一眼今天练什么',
        schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: true },
      });
    }

    if (notifications.length) {
      await LocalNotifications.schedule({ notifications });
      if (exactAlarmMissing && version === revision) {
        // 仍保留已发出的排程；提醒用户缺的是特殊权限，不是通知权限。
        // 不记录 lastSettings：从系统设置返回后 resumeReminders 会重新排程并刷新提示。
        error.value = '缺少「闹钟和提醒」权限，每日提醒可能不准时或不触发。请到系统设置 → 应用 → 特殊应用权限中允许。';
        return;
      }
    }
    if (version === revision) lastSettings = JSON.stringify(settings);
  } catch {
    if (version !== revision) return;
    error.value = isNative()
      ? (exactAlarmMissing
        ? '缺少「闹钟和提醒」权限，无法安排每日提醒。请到系统设置 → 应用 → 特殊应用权限中允许后重试。'
        : '系统通知不可用，请在系统设置里允许通知后重试。')
      : '网页版需要允许通知，且页面保持打开才能提醒。';
  } finally {
    if (version === revision && !requesting) busy.value = false;
  }
}

/** 从系统设置回来时只查权限，不主动申请；权限恢复或前次未完成才重排。 */
async function resumeReminders(): Promise<void> {
  if (!started || !store.ready.value || requesting) return;
  const wasAllowed = permission.value === 'granted';
  if (!await refreshPermission()) return;
  if (!started || !store.ready.value || requesting || permission.value !== 'granted') return;
  if (!wasAllowed || (queuedSettings ?? lastSettings) !== settingsKey()) await applySchedule();
}

/** App 启动时调用一次：读权限，已授权就按设置排好。 */
async function setupReminders(): Promise<void> {
  if (started) return;
  started = true;
  let disposed = false;
  let finishWaiting: (() => void) | undefined;
  if (getCurrentScope()) onScopeDispose(() => {
    disposed = true;
    started = false;
    finishWaiting?.();
    ++revision;
    ++permissionProbe;
    busy.value = false;
    requesting = false;
    permission.value = 'prompt';
    lastSettings = null;
    queuedSettings = null;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
      document.removeEventListener('visibilitychange', pollOnReturn);
    }
  });
  // 导入/恢复无需重新打开应用；仅在设置已落盘、且本机已授权时重排。
  watch(store.savedAt, () => {
    if (!store.ready.value || permission.value !== 'granted') return;
    if (settingsKey() !== (queuedSettings ?? lastSettings)) void applySchedule();
  });
  // App 先启动提醒，再异步读取本地库。读取失败时继续等重试，不拿默认值覆盖系统排程。
  if (!store.ready.value) {
    await new Promise<void>((resolve) => {
      finishWaiting = resolve;
      const stop = watch(store.ready, (ready) => {
        if (ready) { stop(); resolve(); }
      });
    });
    finishWaiting = undefined;
  }
  if (!disposed) await resumeReminders();
}

const ANDROID_PACKAGE = 'app.lianji.fit';
const APP_DETAILS_INTENT =
  'intent:#Intent;action=android.settings.APPLICATION_DETAILS_SETTINGS;data=package:' +
  ANDROID_PACKAGE +
  ';end';

export function isAndroidNative(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.() && cap.getPlatform?.() === 'android');
}

/** 尝试打开系统应用详情页（自启动 / 后台运行入口在那里）。不新增 Capacitor 插件。 */
export function openAndroidAppDetails(): boolean {
  try {
    const link = document.createElement('a');
    link.href = APP_DETAILS_INTENT;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return true;
  } catch {
    return false;
  }
}

export function useReminders() {
  return {
    permission,
    permissionLabel,
    busy,
    error,
    isNative,
    isAndroidNative,
    openAndroidAppDetails,
    refreshPermission,
    requestPermission,
    applySchedule,
    setupReminders,
    resumeReminders,
  };
}
