/**
 * 本地提醒的时间计算（纯函数）。
 *
 * 这里只算"什么时候该提醒"，不碰通知通道：
 * 原生端交给 Capacitor Local Notifications，网页端交给系统通知 + 前台计时。
 */

import type { ReminderSettings } from './types';

export const DEFAULT_REMINDERS: ReminderSettings = {
  workoutEnabled: true,
  workoutTime: '19:00',
  waterEnabled: true,
  waterIntervalMin: 120,
  waterStart: '09:00',
  waterEnd: '21:00',
};

export function validTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** 间隔限制在 30–360 分钟，避免用户填 0 造成死循环或 1 分钟骚扰。 */
export function clampInterval(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_REMINDERS.waterIntervalMin;
  return Math.min(360, Math.max(30, Math.round(value)));
}

/** 把可能残缺的持久化数据补成完整设置。 */
export function normalizeReminders(input?: Partial<ReminderSettings> | null): ReminderSettings {
  const base = { ...DEFAULT_REMINDERS, ...(input ?? {}) };
  let waterStart = validTime(base.waterStart) ? base.waterStart : DEFAULT_REMINDERS.waterStart;
  let waterEnd = validTime(base.waterEnd) ? base.waterEnd : DEFAULT_REMINDERS.waterEnd;
  // 跨午夜区间不支持，开始晚于结束时交换为合法顺序，避免开关开着却永远不提醒。
  if (minutesOf(waterStart) > minutesOf(waterEnd)) {
    [waterStart, waterEnd] = [waterEnd, waterStart];
  }
  return {
    workoutEnabled: Boolean(base.workoutEnabled),
    workoutTime: validTime(base.workoutTime) ? base.workoutTime : DEFAULT_REMINDERS.workoutTime,
    waterEnabled: Boolean(base.waterEnabled),
    waterIntervalMin: clampInterval(base.waterIntervalMin),
    waterStart,
    waterEnd,
  };
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function toHhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export interface DueReminder {
  kind: 'water' | 'workout';
  time: string;
  title: string;
  body: string;
}

/**
 * 判断"现在这一分钟"该触发哪些提醒（纯函数）。
 *
 * 网页端没有可靠的系统级定时器，只能前台轮询；把"该不该响"抽成纯函数，
 * 避免把时间判断散落在适配层里无法测试。
 */
export function dueReminders(
  now: Date,
  settings: ReminderSettings,
  waterTotal = 0,
): DueReminder[] {
  const hhmm = toHhmm(now.getHours() * 60 + now.getMinutes());
  const out: DueReminder[] = [];
  if (settings.waterEnabled && waterTimes(settings).includes(hhmm)) {
    out.push({
      kind: 'water',
      time: hhmm,
      title: '该喝水了',
      body: waterTotal > 0 ? `今天已喝 ${waterTotal} ml，再补一杯` : '补一杯水，别等渴了才喝',
    });
  }
  if (settings.workoutEnabled && settings.workoutTime === hhmm) {
    out.push({
      kind: 'workout',
      time: hhmm,
      title: '该训练了',
      body: '打开 MyFit，看一眼今天练什么',
    });
  }
  return out;
}

/** [start, end] 内每 interval 分钟一次的时刻（含 start，不超过 end）。 */
export function waterTimes(settings: ReminderSettings): string[] {
  const start = minutesOf(settings.waterStart);
  const end = minutesOf(settings.waterEnd);
  const step = clampInterval(settings.waterIntervalMin);
  if (end < start) return [];
  const out: string[] = [];
  for (let t = start; t <= end; t += step) out.push(toHhmm(t));
  return out;
}

/** 从 now 起下一个喝水提醒；当天已过完返回 null。 */
export function nextWaterAt(now: Date, settings: ReminderSettings): Date | null {
  if (!settings.waterEnabled) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const next = waterTimes(settings).find((t) => minutesOf(t) > nowMin);
  if (!next) return null;
  const at = new Date(now);
  at.setHours(Math.floor(minutesOf(next) / 60), minutesOf(next) % 60, 0, 0);
  return at;
}

/** 下一次训练提醒：今天的时刻还没过就是今天，否则明天。 */
export function nextWorkoutAt(now: Date, settings: ReminderSettings): Date | null {
  if (!settings.workoutEnabled) return null;
  const minutes = minutesOf(settings.workoutTime);
  const at = new Date(now);
  at.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at;
}
