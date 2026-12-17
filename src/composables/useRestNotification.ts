import { ref } from 'vue';
/**
 * 组间休息通知。
 *
 * 为什么需要：休息时锁屏看手机是常态。现在的休息计时只活在页面里，
 * 一锁屏就看不到，回来发现早就该开始下一组了。
 *
 * 两条通路，和 reminders 保持一致的分工：
 * - 原生：Capacitor Local Notifications，按结束时间戳排一条一次性通知。
 *   切到后台后能否出现在通知栏，取决于系统是否允许自启动 / 后台运行
 *   （部分机型如 Redmi / HyperOS 还要允许后台弹出）。不是关闭也能响的保证。
 * - 网页：页面开着时才有效，用 setTimeout + Notification API，
 *   且只在页面不可见时弹（页面上本来就有倒计时，再弹一次是骚扰）。
 *
 * 固定使用同一个通知 id：同一时刻只应该有一条"休息结束"待触发，
 * 换 id 会在改时间后留下孤儿通知。
 */

const NOTIFY_ID = 9101;

/** 最近一次排程/权限问题，设置页与真机验收可读；null 表示正常。 */
export const lastRestNotifyError = ref<string | null>(null);
const PREF_KEY = 'lianji.restNotify';
export const restPreferenceError = ref<string | null>(null);
let disabledForSession = false;

/** 用户是否开启组间提醒。默认开：这是"该开始下一组了"的提示，不是营销推送。 */
export function restNotifyEnabled(): boolean {
  if (disabledForSession) return false;
  try {
    return localStorage.getItem(PREF_KEY) !== 'off';
  } catch {
    return false;
  }
}

export function setRestNotifyEnabled(on: boolean): void {
  lastRestNotifyError.value = null;
  if (!on && typeof window !== 'undefined') void disarmRestNotification();
  try {
    localStorage.setItem(PREF_KEY, on ? 'on' : 'off');
    disabledForSession = false;
    restPreferenceError.value = null;
  } catch {
    // A failed opt-out must not silently arm the next alarm in this session.
    if (!on) disabledForSession = true;
    restPreferenceError.value = on
      ? '休息提醒偏好未保存，请检查本机存储后重试'
      : '休息提醒已临时关闭，偏好未保存，请在重启后重新检查';
  }
}

function isNative(): boolean {
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

async function loadPlugin() {
  return import('@capacitor/local-notifications');
}

let webTimer: number | null = null;
let revision = 0;
let pending = Promise.resolve();

function clearWebTimer(): void {
  if (webTimer !== null) {
    window.clearTimeout(webTimer);
    webTimer = null;
  }
}

/**
 * 排一条"休息结束"通知。
 *
 * @param endAtMs 休息结束的绝对时间戳（与持久化的 restEndsAt 同源）
 */
export function armRestNotification(endAtMs: number | null): Promise<void> {
  clearWebTimer();
  const version = ++revision;
  // Capacitor calls are asynchronous. Serialise cancel → schedule so a slow earlier
  // schedule cannot resurrect an alarm after skip, finish or a rapid +30 / −15.
  const run = () => replaceRestNotification(endAtMs, version);
  pending = pending.then(run, run);
  return pending;
}

async function replaceRestNotification(endAtMs: number | null, version: number): Promise<void> {
  if (version !== revision) return;
  await cancelNative();
  if (version !== revision || endAtMs === null || !Number.isFinite(endAtMs)) return;
  if (!restNotifyEnabled()) return;

  const delay = endAtMs - Date.now();
  // 已经到点或已过：不排。补一条"现在就去练"的通知没有意义。
  if (delay <= 0) return;

  if (isNative()) {
    /*
     * 精确闹钟权限单独检查。
     *
     * Android 12+ 把 SCHEDULE_EXACT_ALARM 做成了特殊权限，
     * 清单里声明了也**不等于**已授予；HyperOS 上默认就没有。
     * 没有它时 schedule() 会失败（或被降级成非精确闹钟），
     * 而下面原来是空 catch —— 真机上表现为"什么都没发生"。
     */
    let exactAllowed = true;
    try {
      const { LocalNotifications: LN } = await loadPlugin();
      const st = await LN.checkExactNotificationSetting();
      exactAllowed = st.exact_alarm === 'granted';
      lastRestNotifyError.value = exactAllowed ? null : '缺少「闹钟和提醒」权限，休息通知可能不准时';
    } catch {
      // 老系统没有这个 API，按可用处理
    }
    try {
      const { LocalNotifications } = await loadPlugin();
      const perm = await LocalNotifications.checkPermissions();
      if (version !== revision || !restNotifyEnabled() || endAtMs <= Date.now()) return;
      if (perm.display !== 'granted') {
        lastRestNotifyError.value = '请先在「我的」中开启本机通知';
        return;
      }
      await LocalNotifications.schedule({
        notifications: [
          {
            id: NOTIFY_ID,
            title: '休息结束',
            body: '可以开始下一组了',
            /*
             * allowWhileIdle 不能省。
             * 不设它，插件排的是 RTC（非唤醒）闹钟且不带 ALLOW_WHILE_IDLE：
             * 真机实测「按 Home 切后台后到点完全收不到」——而这正是这个功能
             * 唯一的目标场景（锁屏休息）。提醒类通知一直是这么传的，这里漏了。
             *
             * 代价：Doze 下系统限制每个应用 9 分钟最多一次。休息间隔通常 1–3
             * 分钟，最坏情况是连续两组之间少响一次，但不会像原来那样一次都不响。
             */
            schedule: { at: new Date(endAtMs), allowWhileIdle: true },
          },
        ],
      });
    } catch (err) {
      /*
       * 失败不阻断训练，但**不能静默**：
       * 之前这里是空 catch，真机上通知没排进去也没有任何痕迹，
       * 只能靠 dumpsys 才看得出系统里根本没有 alarm。
       */
      lastRestNotifyError.value = err instanceof Error ? err.message : String(err);
      console.warn('[rest-notify] 排程失败', err);
    }
    return;
  }

  // 网页：只在页面不可见时弹，避免和页面内倒计时重复
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'denied') return;

  webTimer = window.setTimeout(() => {
    webTimer = null;
    if (Notification.permission !== 'granted') return;
    if (!document.hidden) return;
    try {
      // eslint-disable-next-line no-new
      new Notification('休息结束', { body: '可以开始下一组了' });
    } catch (err) {
      /* 某些浏览器在非 SW 上下文禁用构造器，静默失败 */
    }
  }, delay);
}

/** 取消待触发的休息通知（跳过休息、改时间、结束训练时调用）。 */
export function disarmRestNotification(): Promise<void> {
  return armRestNotification(null);
}

async function cancelNative(): Promise<void> {
  if (!isNative()) return;
  try {
    const { LocalNotifications } = await loadPlugin();
    await LocalNotifications.cancel({ notifications: [{ id: NOTIFY_ID }] });
    await LocalNotifications.removeDeliveredNotificationsById({ ids: [NOTIFY_ID] });
  } catch {
    lastRestNotifyError.value = '未能清除之前的休息提醒，请检查系统通知';
  }
}

/** 网页端首次需要请求权限；原生只从设置页显式申请，不在记录一组时弹窗。 */
export async function ensureRestNotifyPermission(): Promise<void> {
  if (isNative() || !restNotifyEnabled()) return;
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'default') return;
  try {
    await Notification.requestPermission();
    } catch (err) {
    /* 用户拒绝就静默，不弹二次请求 */
  }
}



