/**
 * 模板编辑与版本化：按 11:51 与 09:25。
 *
 * 关键约束：
 * - 模板是版本化实体；改动生成新版本，不原地修改历史。
 * - 换版只影响生效日后未开始的项目；已开始/完成项目和历史会话保持。
 * - 版本号参与 planVersionId，因此新版本自然产生新的发生项身份。
 */

import type { PlanDay, PlanExercise, Template } from '../content/types';
import { lookupExercise } from '../content/exercises';
import { allocateSupersetId, pruneSupersets, toggleSupersetWithNeighbor } from './supersets';

export interface TemplateIssue {
  path: string;
  message: string;
}

export function isPlaceholderDay(day: PlanDay): boolean {
  return day.placeholder === true || day.exercises.length === 0;
}

export function weekdaySlotOf(date: string): number {
  const d = new Date(`${date}T12:00:00`);
  return (d.getDay() + 6) % 7;
}

/** 严格日历日期：拒绝 2026-02-31 这类会被 Date 归一化成 3 月的值。 */
export function isCalendarDate(value: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function startBlockReason(day: PlanDay): string | null {
  if (isPlaceholderDay(day)) {
    return `${day.title} 还没有动作清单，等补充后再开始。不能开一场空课。`;
  }
  return null;
}

const MAX_SETS = 10;
const MIN_REPS = 1;
const MAX_REPS = 100;
const MIN_REST = 0;
const MAX_REST = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 模板结构校验（导入与云端快照共用）。
 *
 * 只保证运行期访问安全：顶层身份字段、训练日/动作数组及其数值字段可用。
 * 允许空 days（兼容旧存档），业务规则仍由 validateTemplate 在编辑器保存时校验。
 */
export function templateShapeIssue(raw: unknown): string | null {
  if (!isRecord(raw)) return '模板不是对象';
  if (typeof raw.id !== 'string' || !raw.id.trim()) return '模板缺少编号';
  if (typeof raw.title !== 'string') return '模板缺少名称';
  if (!Number.isInteger(raw.version) || (raw.version as number) < 1) return '模板版本号无效';
  if (raw.daysPerWeek !== undefined && (!Number.isInteger(raw.daysPerWeek)
      || (raw.daysPerWeek as number) < 0 || (raw.daysPerWeek as number) > 7)) return '模板每周训练天数无效';
  if (!Array.isArray(raw.days)) return '模板训练日不是数组';
  if (raw.days.length > 7) return '一周最多 7 个训练日';
  for (const key of ['subtitle', 'progression', 'effectiveFrom', 'effectiveTo'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return '模板说明或日期字段无效';
  }
  for (const key of ['effectiveFrom', 'effectiveTo'] as const) {
    const value = raw[key];
    if (typeof value === 'string' && value && !isCalendarDate(value)) {
      return key === 'effectiveFrom' ? '模板起始日期无效' : '模板截止日期无效';
    }
  }
  if (typeof raw.effectiveFrom === 'string' && typeof raw.effectiveTo === 'string'
      && raw.effectiveFrom && raw.effectiveTo && raw.effectiveFrom > raw.effectiveTo) {
    return '模板截止日期不能早于起始日';
  }
  for (const rawDay of raw.days) {
    if (!isRecord(rawDay)) return '模板训练日格式无法识别';
    const dayLabel = typeof rawDay.title === 'string' && rawDay.title.trim() ? rawDay.title : String(rawDay.id ?? '训练日');
    if (typeof rawDay.id !== 'string' || !rawDay.id.trim()) return '模板训练日缺少编号';
    if (typeof rawDay.title !== 'string') return `训练日「${dayLabel}」缺少名称`;
    if (!Number.isInteger(rawDay.slot) || (rawDay.slot as number) < 0 || (rawDay.slot as number) > 6) {
      return `训练日「${dayLabel}」的星期无效`;
    }
    if (rawDay.date !== undefined && typeof rawDay.date !== 'string') return `训练日「${dayLabel}」日期无效`;
    if (typeof rawDay.date === 'string' && rawDay.date) {
      if (!isCalendarDate(rawDay.date)) return `训练日「${dayLabel}」日期无效`;
      if (weekdaySlotOf(rawDay.date) !== rawDay.slot) return `训练日「${dayLabel}」的星期与日期不一致`;
    }
    if (rawDay.placeholder !== undefined && typeof rawDay.placeholder !== 'boolean') {
      return `训练日「${dayLabel}」占位标记无效`;
    }
    if (!Array.isArray(rawDay.exercises)) return `训练日「${dayLabel}」动作列表不是数组`;
    for (const rawEx of rawDay.exercises) {
      if (!isRecord(rawEx)) return `训练日「${dayLabel}」含无法识别的动作`;
      if (typeof rawEx.exerciseId !== 'string' || !rawEx.exerciseId) return `训练日「${dayLabel}」动作缺少编号`;
      for (const key of ['sets', 'repMin', 'repMax', 'restSeconds', 'incrementGrams'] as const) {
        if (typeof rawEx[key] !== 'number' || !Number.isFinite(rawEx[key])) {
          return `动作 ${rawEx.exerciseId} 的数值字段无效`;
        }
      }
      for (const key of ['prescribedLoadGrams', 'prescribedDurationSeconds', 'nextTargetLoadGrams', 'nextTargetDurationSeconds'] as const) {
        if (rawEx[key] !== undefined && rawEx[key] !== null
            && (typeof rawEx[key] !== 'number' || !Number.isFinite(rawEx[key]))) {
          return `动作 ${rawEx.exerciseId} 的重量或时长无效`;
        }
      }
      for (const key of ['supersetId', 'loadNote', 'nextTargetNote', 'skipNote'] as const) {
        if (rawEx[key] !== undefined && typeof rawEx[key] !== 'string') return `动作 ${rawEx.exerciseId} 的说明字段无效`;
      }
      for (const key of ['perSide', 'skip'] as const) {
        if (rawEx[key] !== undefined && typeof rawEx[key] !== 'boolean') return `动作 ${rawEx.exerciseId} 的标记字段无效`;
      }
    }
  }
  return null;
}

export function validateTemplate(t: Template): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  if (!isRecord(t)) return [{ path: 'title', message: '模板格式无法识别' }];
  const title = typeof t.title === 'string' ? t.title : '';
  if (!title.trim()) issues.push({ path: 'title', message: '模板需要一个名称' });
  if (!Array.isArray(t.days)) {
    issues.push({ path: 'days', message: '模板训练日格式无法识别' });
    return issues;
  }
  if (!t.days.length) issues.push({ path: 'days', message: '至少需要一个训练日' });
  if (t.days.length > 7) issues.push({ path: 'days', message: '一周最多 7 个训练日' });

  const slots = new Set<number>();
  for (const rawDay of t.days) {
    if (!isRecord(rawDay)) {
      issues.push({ path: 'day.?', message: '训练日格式无法识别' });
      continue;
    }
    const day = rawDay as unknown as PlanDay;
    const dayId = typeof day.id === 'string' ? day.id : '?';
    const dayTitle = typeof day.title === 'string' ? day.title : dayId;
    if (!Number.isInteger(day.slot) || day.slot < 0 || day.slot > 6) {
      issues.push({ path: `day.${dayId}.slot`, message: '训练日必须在周一到周日之间' });
    }
    if (slots.has(day.slot)) {
      issues.push({ path: `day.${dayId}.slot`, message: '同一天不能有两个训练日' });
    }
    slots.add(day.slot);

    if (day.date) {
      if (!isCalendarDate(day.date)) {
        issues.push({ path: `day.${dayId}.date`, message: `${dayTitle} 的日期不合法` });
      } else if (weekdaySlotOf(day.date) !== day.slot) {
        issues.push({ path: `day.${dayId}.slot`, message: `${dayTitle} 的星期与日期不一致` });
      }
    }
    const exercises = Array.isArray(day.exercises) ? day.exercises : [];
    if (!Array.isArray(day.exercises)) {
      issues.push({ path: `day.${dayId}.exercises`, message: `${dayTitle} 的动作列表格式无法识别` });
    } else if (day.placeholder) {
      if (!dayTitle.trim()) {
        issues.push({ path: `day.${dayId}.title`, message: '占位课需要一个名称' });
      }
      if (exercises.length) {
        issues.push({ path: `day.${dayId}.exercises`, message: `${dayTitle} 已标为占位课，不应再填写动作；动作清单未提供前请留空` });
      }
    } else if (!exercises.length) {
      issues.push({ path: `day.${dayId}.exercises`, message: `${dayTitle} 至少需要一个动作` });
    }
    if (exercises.length > 12) {
      issues.push({ path: `day.${dayId}.exercises`, message: `${dayTitle} 动作过多，建议不超过 12 个` });
    }

    for (const rawEx of exercises) {
      if (!isRecord(rawEx)) {
        issues.push({ path: `day.${dayId}.?`, message: '动作格式无法识别' });
        continue;
      }
      const ex = rawEx as unknown as PlanExercise;
      const exerciseId = typeof ex.exerciseId === 'string' ? ex.exerciseId : '';
      const name = exerciseId ? (lookupExercise(exerciseId)?.name ?? '未知动作') : '未知动作';
      if (!exerciseId || !lookupExercise(exerciseId)) {
        issues.push({ path: `day.${dayId}.${exerciseId}`, message: `动作不存在：${exerciseId}` });
      }
      if (!Number.isInteger(ex.sets) || ex.sets < 1 || ex.sets > MAX_SETS) {
        issues.push({ path: `day.${dayId}.${exerciseId}.sets`, message: `${name} 的组数需在 1–${MAX_SETS} 之间` });
      }
      if (!Number.isInteger(ex.repMin) || ex.repMin < MIN_REPS || ex.repMin > MAX_REPS) {
        issues.push({ path: `day.${dayId}.${exerciseId}.repMin`, message: `${name} 的次数下限不合法` });
      }
      if (!Number.isInteger(ex.repMax) || ex.repMax < ex.repMin || ex.repMax > MAX_REPS) {
        issues.push({ path: `day.${dayId}.${exerciseId}.repMax`, message: `${name} 的次数上限必须不小于下限` });
      }
      if (!Number.isInteger(ex.restSeconds) || ex.restSeconds < MIN_REST || ex.restSeconds > MAX_REST) {
        issues.push({ path: `day.${dayId}.${exerciseId}.rest`, message: `${name} 的休息需在 0–${MAX_REST} 秒之间` });
      }
      if (!Number.isInteger(ex.incrementGrams) || ex.incrementGrams < 0) {
        issues.push({ path: `day.${dayId}.${exerciseId}.incrementGrams`, message: `${name} 的递增重量不合法` });
      }
    }
  }

  const dates = t.days
    .filter(isRecord)
    .map((d) => d.date)
    .filter((d): d is string => typeof d === 'string' && Boolean(d));
  if (new Set(dates).size !== dates.length) {
    issues.push({ path: 'days', message: '同一日期不能安排两节课' });
  }
  if (t.effectiveFrom && !isCalendarDate(t.effectiveFrom)) {
    issues.push({ path: 'effectiveFrom', message: '计划起始日期不合法' });
  }
  if (t.effectiveTo && !isCalendarDate(t.effectiveTo)) {
    issues.push({ path: 'effectiveTo', message: '计划截止日期不合法' });
  }
  if (t.effectiveFrom && t.effectiveTo && isCalendarDate(t.effectiveFrom) && isCalendarDate(t.effectiveTo) &&
      t.effectiveFrom > t.effectiveTo) {
    issues.push({ path: 'effectiveTo', message: '计划截止日期不能早于起始日' });
  }
  return issues;
}

export function cloneTemplate(t: Template): Template {
  return {
    ...t,
    days: t.days.map((d) => ({
      ...d,
      exercises: d.exercises.map((e) => ({ ...e })),
    })),
  };
}

/** 生成新版本：版本号 +1，其余内容不变。 */
export function bumpVersion(t: Template): Template {
  return { ...cloneTemplate(t), version: t.version + 1 };
}

export function blankTemplate(id: string, title = '我的计划'): Template {
  return {
    id,
    title,
    subtitle: '自建计划',
    daysPerWeek: 1,
    level: 'beginner',
    equipment: 'gym',
    version: 1,
    progression: '达到重复区间上限后加最小配重；达不到下限则保持重量',
    days: [
      {
        id: `${id}-d0`,
        title: '训练日 1',
        slot: 0,
        exercises: [],
      },
    ],
  };
}

export function addDay(t: Template, id: string, slot: number): Template {
  const next = cloneTemplate(t);
  next.days.push({
    id,
    title: `训练日 ${next.days.length + 1}`,
    slot: Math.min(6, Math.max(0, slot)),
    exercises: [],
  });
  next.daysPerWeek = next.days.length;
  return next;
}

export function removeDay(t: Template, dayId: string): Template {
  const next = cloneTemplate(t);
  next.days = next.days.filter((d) => d.id !== dayId);
  next.daysPerWeek = Math.max(1, next.days.length);
  return next;
}

export function updateDay(t: Template, dayId: string, patch: Partial<Pick<PlanDay, 'title' | 'slot' | 'date' | 'placeholder'>>): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  if (day) Object.assign(day, patch);
  return next;
}

export function addExercise(t: Template, dayId: string, ex: PlanExercise): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  if (day) day.exercises.push({ ...ex });
  return next;
}

export function removeExercise(t: Template, dayId: string, index: number): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  if (day && index >= 0 && index < day.exercises.length) {
    day.exercises.splice(index, 1);
    day.exercises = pruneSupersets(day.exercises);
  }
  return next;
}

export function updateExercise(
  t: Template,
  dayId: string,
  index: number,
  patch: Partial<PlanExercise>,
): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  const ex = day?.exercises[index];
  if (ex) Object.assign(ex, patch);
  return next;
}

export function moveExercise(t: Template, dayId: string, index: number, delta: number): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  if (!day) return next;
  const target = index + delta;
  if (target < 0 || target >= day.exercises.length) return next;
  const [item] = day.exercises.splice(index, 1);
  if (item) day.exercises.splice(target, 0, item);
  return next;
}

export function toggleDaySuperset(t: Template, dayId: string, index: number): Template {
  const next = cloneTemplate(t);
  const day = next.days.find((d) => d.id === dayId);
  if (!day) return next;
  const used = day.exercises.map((e) => e.supersetId).filter((id): id is string => Boolean(id));
  day.exercises = toggleSupersetWithNeighbor(day.exercises, index, allocateSupersetId(used));
  return next;
}

export function defaultPlanExercise(exerciseId: string): PlanExercise {
  const timed = lookupExercise(exerciseId)?.mode === 'duration';
  return {
    exerciseId,
    sets: 3,
    repMin: timed ? 30 : 8,
    repMax: timed ? 45 : 12,
    restSeconds: 90,
    incrementGrams: 2500,
  };
}

/** 简述模板规模，用于列表展示。 */
export function templateSummary(t: Template): string {
  const total = t.days.reduce((s, d) => s + d.exercises.length, 0);
  return `${t.days.length} 天 · ${total} 个动作`;
}

/** 改动是否会影响未来安排（有内容变化才值得升版本）。 */
export function isSameTemplate(a: Template, b: Template): boolean {
  const strip = (t: Template) => JSON.stringify({ ...t, version: 0 });
  return strip(a) === strip(b);
}
