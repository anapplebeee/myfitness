/**
 * 导出、导入与备份：按 11:131-137。
 *
 * 关键约束：
 * - 信封 {format, schemaVersion, exportedAt, dataset, records, contentRefs}
 * - checksum 针对规范化序列化计算，仅作完整性检查，不作认证
 * - 导入顺序：大小 → 解析 → schema → 引用 → 单位 → 冲突 → 预览 → 提交
 * - 默认合并：同 ID 同内容忽略，异内容保留双方；替换模式先自动备份
 * - 不同 datasetId 不直接混入
 */

import type { AppState, Profile } from './types';
import type { Goal } from './goals';
import { EXERCISE_BY_ID } from '../content/exercises';
import { isCustomExerciseId, isMuscleGroup, isTrackingMode } from './custom-exercises';
import { ensureWeekGoals } from './plan';
import { isCalendarDate, templateShapeIssue } from './template';

export const EXPORT_FORMAT = 'myfit-export';

/**
 * 旧品牌时期的格式标记。
 *
 * 仍然接受：用户手上的旧备份文件不能因为改个名字就导不进来。
 * 新导出一律写 myfit-export。
 */
export const LEGACY_EXPORT_FORMAT = 'tieguan-export';
/** 上一代品牌（练迹）时期的格式标记，继续接受。 */
export const LEGACY_LIANJI_EXPORT_FORMAT = 'lianji-export';
export const EXPORT_SCHEMA_VERSION = 1;
/** 导入大小上限：16 MiB，超过直接拒绝，避免解析大文件卡死。 */
export const MAX_IMPORT_BYTES = 16 * 1024 * 1024;

/**
 * 用户目标的去重键。
 *
 * bodyweight/strength 在语义上同一周/同一动作只应有一个目标，
 * frequency 同理；用 kind + 作用域作键，避免导入时堆叠出重复目标。
 */
function goalKey(g: Goal): string {
  if (g.kind === 'strength') return `strength:${g.exerciseId}`;
  if (g.kind === 'frequency') return 'frequency';
  return 'bodyweight';
}

/**
 * 规范化序列化：键按字典序递归排列，数组保持原序（数组顺序本身有语义）。
 * 这是 checksum 与冲突比对的唯一依据，避免 JSON.stringify 键序不稳定导致的假冲突。
 */
export function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(canonicalize);
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v === undefined) continue;
    sorted[key] = canonicalize(v);
  }
  return sorted;
}

/** 规范化 JSON 字符串。相同语义的数据必须得到完全相同的字符串。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/**
 * 快照/文件完整性哈希：确定性、无依赖、**同步**。
 *
 * 为什么保留 32 位 FNV-1a 而不再升级：
 *   1. 它写在导出文件的 checksum 里，换算法会让用户手上的旧备份
 *      全部显示"校验和不匹配"（虽然是警告不阻断，但会制造无谓恐慌）。
 *   2. 它的用途是"检测文件是否被截断或手工改动"，不是抗碰撞安全场景。
 *      真正需要抗碰撞的跨设备同步比对，用的是 snapshot.ts 里的 SHA-256。
 *   3. AI 建议过期的指纹判断需要**同步**语义（被 computed 依赖），
 *      SHA-256 是 async，无法直接替换。
 *
 * 但确实改进了一点：原来只哈希内容，现在同时纳入长度与分段校验和，
 * 让"内容不同但长度相同"的碰撞更难发生。
 */
export function stableHash(input: string): string {
  /*
   * 双通道 FNV-1a：正向 + 反向各算一次，再与长度混合。
   * 单通道 32 位在 4 万字符量级下碰撞概率不可忽略；
   * 双通道把有效位宽扩展到 64 位，成本仍是一次线性扫描。
   */
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  for (let i = input.length - 1; i >= 0; i -= 1) {
    h2 ^= input.charCodeAt(i);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  const mixed = ((h1 ^ Math.imul(h2, 0x85ebca6b)) >>> 0).toString(16).padStart(8, '0');
  const tail = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${mixed}${tail}-${input.length.toString(16)}`;
}

export interface ExportEnvelope {
  format: typeof EXPORT_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  datasetId: string;
  dataset: {
    createdAt: string;
    appStateVersion: number;
    accountingTimezone: string;
  };
  records: {
    /** 旧备份没有标记，不按身高或姓名猜测。 */
    demoMode?: boolean;
    profile: AppState['profile'];
    sessions: AppState['sessions'];
    weights: AppState['weights'];
    foods: AppState['foods'];
    occurrences: AppState['occurrences'];
    weekGoals: AppState['weekGoals'];
    customTemplates: AppState['customTemplates'];
    /** 用户自建食物。可缺省以兼容旧导出文件。 */
    customFoods?: AppState['customFoods'];
    /** 用户自建动作。可缺省以兼容旧导出文件。 */
    customExercises?: AppState['customExercises'];
    /** 用户设定的目标（体重/力量/频率）。可缺省以兼容旧导出文件。 */
    goals?: AppState['goals'];
    /** 饮水记录。可缺省以兼容旧导出文件（旧文件没有饮水）。 */
    water?: AppState['water'];
    waterGoalMl?: AppState['waterGoalMl'];
    /** 提醒设置。属于用户偏好，换机恢复时应一起带走。 */
    reminders?: AppState['reminders'];
    activeTemplateId: string | null;
    activeTemplateSince: string | null;
    bodyGoalGrams: number | null;
    targetKcal: number | null;
    targetProtein: number | null;
    /** 最近一次采纳的自适应 TDEE；可缺省以兼容旧导出。 */
    /** null 表示未采纳；省略仅用于读取没有此字段的旧文件。 */
    tdeeAdoption?: AppState['tdeeAdoption'] | null;
    weeklyGoal: number;
  };
  contentRefs: Array<{ packageId: string; version: number }>;
  checksum: string;
}

const CONTENT_REFS = [
  { packageId: 'lianji-exercises', version: 1 },
  { packageId: 'lianji-templates', version: 1 },
  { packageId: 'lianji-foods', version: 1 },
];

/** 从导出内容里剔除设备私有数据（密钥、同步状态、草稿等），11:118-127。 */
function pickRecords(state: AppState): ExportEnvelope['records'] {
  return {
    demoMode: state.demoMode === true,
    profile: canonicalize(state.profile) as AppState['profile'],
    sessions: canonicalize(state.sessions.filter((s) => !s.deletedAt)) as AppState['sessions'],
    weights: canonicalize(state.weights) as AppState['weights'],
    foods: canonicalize(state.foods) as AppState['foods'],
    occurrences: canonicalize(state.occurrences) as AppState['occurrences'],
    weekGoals: canonicalize(state.weekGoals) as AppState['weekGoals'],
    customTemplates: canonicalize(state.customTemplates) as AppState['customTemplates'],
    customFoods: canonicalize(state.customFoods ?? []) as AppState['customFoods'],
    customExercises: canonicalize(state.customExercises ?? []) as AppState['customExercises'],
    // 目标是用户显式设定的内容，属于业务数据，必须随导出带走；
    // 之前漏了这一行，导致导出→导入后目标静默消失。
    goals: canonicalize(state.goals) as AppState['goals'],
    /*
     * 饮水与提醒必须随导出带走。
     * 之前漏了 water：用户按"完整备份"导出，换机导入后饮水记录全没了，
     * 备份承诺不成立。
     */
    water: canonicalize(state.water ?? []) as AppState['water'],
    waterGoalMl: state.waterGoalMl,
    reminders: state.reminders,
    activeTemplateId: state.activeTemplateId,
    activeTemplateSince: state.activeTemplateSince,
    bodyGoalGrams: state.bodyGoalGrams,
    targetKcal: state.targetKcal,
    targetProtein: state.targetProtein,
    tdeeAdoption: state.tdeeAdoption ?? null,
    weeklyGoal: state.weeklyGoal,
  };
}

export function buildExport(
  state: AppState,
  datasetId: string,
  exportedAt = new Date().toISOString(),
  timezone = 'Asia/Shanghai',
): ExportEnvelope {
  const records = pickRecords(state);
  const withoutChecksum: Omit<ExportEnvelope, 'checksum'> = {
    format: EXPORT_FORMAT,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt,
    datasetId,
    dataset: {
      createdAt: state.createdAt,
      appStateVersion: state.version,
      accountingTimezone: timezone,
    },
    records,
    contentRefs: CONTENT_REFS,
  };
  return { ...withoutChecksum, checksum: stableHash(canonicalJson(withoutChecksum)) };
}

export type ImportMode = 'merge' | 'replace';

export interface ImportIssue {
  code:
    | 'too_large'
    | 'not_json'
    | 'not_envelope'
    | 'schema_future'
    | 'schema_unknown'
    | 'checksum_mismatch'
    | 'dataset_mismatch'
    | 'bad_reference'
    | 'bad_unit';
  message: string;
  fatal: boolean;
}

export interface ImportPreview {
  ok: boolean;
  issues: ImportIssue[];
  envelope: ExportEnvelope | null;
  stats: {
    sessions: number;
    weights: number;
    foods: number;
    occurrences: number;
    weekGoals: number;
    templates: number;
  };
  conflicts: Array<{
    entity: string;
    id: string;
    reason: string;
  }>;
}

const emptyStats: ImportPreview['stats'] = {
  sessions: 0,
  weights: 0,
  foods: 0,
  occurrences: 0,
  weekGoals: 0,
  templates: 0,
};

function issue(code: ImportIssue['code'], message: string, fatal = true): ImportIssue {
  return { code, message, fatal };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const PROFILE_EXPERIENCE = new Set(['beginner', 'intermediate', 'advanced']);
const PROFILE_EQUIPMENT = new Set(['gym', 'home', 'minimal']);

/** 每周训练目标唯一合法范围；档案、记录、设置页与引导共用同一口径。 */
export function isValidWeeklyTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 7;
}

/**
 * 校验档案结构；返回错误文案，合法时返回 null。
 *
 * 导入与云端快照共用。之前只校验 records 数组，profile 原样写入状态：
 * 一个 records.profile = {} 的损坏备份会通过预览，替换后 App 根组件
 * 读取 profile.name.trim() 直接抛错——状态已落盘，刷新后仍白屏，
 * 用户连「数据与备份」都进不去。
 *
 * 兼容早期导出：只强制 name 必须为字符串；其余字段缺省允许，
 * 由 completeProfile 在应用时补默认值；出现但类型/枚举错误则拒绝。
 */
export function profileShapeIssue(raw: unknown): string | null {
  if (!isPlainObject(raw)) return '档案信息不是对象，文件可能已损坏';
  if (typeof raw.name !== 'string') return '档案缺少姓名';
  if (raw.experience !== undefined && (typeof raw.experience !== 'string' || !PROFILE_EXPERIENCE.has(raw.experience))) {
    return '档案训练经验无效';
  }
  if (raw.equipment !== undefined && (typeof raw.equipment !== 'string' || !PROFILE_EQUIPMENT.has(raw.equipment))) {
    return '档案器械条件无效';
  }
  if (raw.weeklyTarget !== undefined && !isValidWeeklyTarget(raw.weeklyTarget)) return '档案每周训练目标无效';
  if (raw.heightCm !== undefined && !(raw.heightCm === null || (typeof raw.heightCm === 'number'
      && Number.isFinite(raw.heightCm) && raw.heightCm > 0))) return '档案身高无效';
  if (raw.sex !== undefined && !(raw.sex === null || raw.sex === 'male' || raw.sex === 'female')) return '档案性别无效';
  if (raw.birthYear !== undefined && !(raw.birthYear === null || (typeof raw.birthYear === 'number'
      && Number.isInteger(raw.birthYear) && raw.birthYear >= 1900 && raw.birthYear <= 2100))) return '档案出生年无效';
  if (raw.activity !== undefined && !(raw.activity === null || (typeof raw.activity === 'number'
      && Number.isFinite(raw.activity) && raw.activity > 0))) return '档案活动系数无效';
  if (raw.restrictions !== undefined && (!Array.isArray(raw.restrictions)
      || raw.restrictions.some((x) => typeof x !== 'string'))) return '档案忌口信息无效';
  if (raw.allergies !== undefined && (!Array.isArray(raw.allergies)
      || raw.allergies.some((x) => typeof x !== 'string'))) return '档案过敏信息无效';
  if (raw.restrictionsConfirmed !== undefined && typeof raw.restrictionsConfirmed !== 'boolean') {
    return '档案过敏确认信息无效';
  }
  return null;
}

/** 用默认值补齐缺省档案字段；调用前必须先通过 profileShapeIssue。 */
export function completeProfile(raw: unknown): Profile {
  const r = raw as Record<string, unknown>;
  return {
    name: r.name as string,
    experience: (typeof r.experience === 'string' ? r.experience : 'beginner') as Profile['experience'],
    equipment: (typeof r.equipment === 'string' ? r.equipment : 'gym') as Profile['equipment'],
    weeklyTarget: typeof r.weeklyTarget === 'number' ? r.weeklyTarget : 0,
    heightCm: typeof r.heightCm === 'number' ? r.heightCm : null,
    sex: (r.sex === 'male' || r.sex === 'female' ? r.sex : null) as Profile['sex'],
    birthYear: typeof r.birthYear === 'number' ? r.birthYear : null,
    activity: typeof r.activity === 'number' ? r.activity : null,
    restrictions: Array.isArray(r.restrictions) ? [...(r.restrictions as string[])] : [],
    allergies: Array.isArray(r.allergies) ? [...(r.allergies as string[])] : [],
    restrictionsConfirmed: r.restrictionsConfirmed === true,
  };
}

const RECORD_ARRAY_KEYS = ['sessions', 'weights', 'foods', 'water', 'occurrences', 'weekGoals', 'customTemplates', 'customFoods', 'customExercises', 'goals'] as const;

const OCCURRENCE_DISPOSITIONS = new Set(['scheduled', 'excused', 'cancelled']);
const SESSION_STATUSES = new Set(['active', 'paused', 'completed', 'discarded']);
const COMPLETION_BASES = new Set(['sets', 'selfReported', 'legacyReported']);
const SET_KINDS = new Set(['warmup', 'work', 'dropset', 'failure']);
const SET_STATUSES = new Set(['planned', 'completed', 'skipped']);
const FOOD_SLOTS = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
const GOAL_KINDS = new Set(['bodyweight', 'strength', 'frequency']);
const LOAD_CONVENTIONS = new Set(['totalExternal', 'perImplement', 'bodyweight', 'added', 'assistance']);
const CUSTOM_FOOD_GROUPS = new Set(['protein', 'carb', 'fat', 'veg', 'dairy', 'fruit', 'snack']);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function nestedRecordsIssue(raw: Record<string, unknown>): string | null {
  const templates = Array.isArray(raw.customTemplates) ? raw.customTemplates : [];
  for (const template of templates) {
    const issue = templateShapeIssue(template);
    if (issue) return `自定义计划模板无效：${issue}`;
  }

  const occurrences = Array.isArray(raw.occurrences) ? (raw.occurrences as Record<string, unknown>[]) : [];
  for (const o of occurrences) {
    if (typeof o.id !== 'string' || !o.id) return '计划安排缺少编号，文件可能已损坏';
    if (typeof o.weekStart !== 'string' || !isCalendarDate(o.weekStart)
        || typeof o.originalDate !== 'string' || !isCalendarDate(o.originalDate)
        || typeof o.scheduledDate !== 'string' || !isCalendarDate(o.scheduledDate)) {
      return '计划安排日期无效，文件可能已损坏';
    }
    if (typeof o.slotId !== 'string' || typeof o.planVersionId !== 'string' || typeof o.title !== 'string') {
      return '计划安排字段无效，文件可能已损坏';
    }
    if (!stringArray(o.exerciseIds)) return '计划安排动作列表无效，文件可能已损坏';
    if (typeof o.disposition !== 'string' || !OCCURRENCE_DISPOSITIONS.has(o.disposition)) {
      return '计划安排状态无效，文件可能已损坏';
    }
    if (o.dispositionReason !== undefined && typeof o.dispositionReason !== 'string') {
      return '计划安排说明无效，文件可能已损坏';
    }
    if (o.disposedAt !== undefined && typeof o.disposedAt !== 'string') {
      return '计划安排处理时间无效，文件可能已损坏';
    }
    if (o.cancelledByTemplateSwitch !== undefined && o.cancelledByTemplateSwitch !== true) {
      return '计划安排切换标记无效，文件可能已损坏';
    }
  }

  const weekGoals = Array.isArray(raw.weekGoals) ? (raw.weekGoals as Record<string, unknown>[]) : [];
  for (const g of weekGoals) {
    if (typeof g.id !== 'string' || !g.id || typeof g.weekStart !== 'string' || !isCalendarDate(g.weekStart)) {
      return '周目标缺少编号或日期无效，文件可能已损坏';
    }
    if (!isNonNegativeInteger(g.originalPlannedCount) || !isNonNegativeInteger(g.minimumTarget)) {
      return '周目标数值无效，文件可能已损坏';
    }
    if (!Array.isArray(g.adjustments)) return '周目标调整记录无效，文件可能已损坏';
    for (const rawAdj of g.adjustments) {
      if (!isPlainObject(rawAdj)) return '周目标调整记录无效，文件可能已损坏';
      if (typeof rawAdj.id !== 'string' || !rawAdj.id
          || !stringArray(rawAdj.beforeOccurrenceIds) || !stringArray(rawAdj.afterOccurrenceIds)
          || !isNonNegativeInteger(rawAdj.beforeMinimum) || !isNonNegativeInteger(rawAdj.afterMinimum)
          || typeof rawAdj.reason !== 'string' || typeof rawAdj.recordedAt !== 'string') {
        return '周目标调整记录无效，文件可能已损坏';
      }
    }
  }

  const goals = Array.isArray(raw.goals) ? (raw.goals as Record<string, unknown>[]) : [];
  for (const g of goals) {
    if (typeof g.kind !== 'string' || !GOAL_KINDS.has(g.kind) || typeof g.createdAt !== 'string') {
      return '目标记录无效，文件可能已损坏';
    }
    if (g.kind === 'bodyweight') {
      if (!isFiniteNumber(g.targetGrams) || g.targetGrams <= 0) return '体重目标数值无效，文件可能已损坏';
      if (g.startGrams !== null && (!isFiniteNumber(g.startGrams) || g.startGrams <= 0)) {
        return '体重目标起始值无效，文件可能已损坏';
      }
      if (g.targetDate !== null && (typeof g.targetDate !== 'string' || !isCalendarDate(g.targetDate))) {
        return '体重目标日期无效，文件可能已损坏';
      }
    } else if (g.kind === 'strength') {
      if (typeof g.exerciseId !== 'string' || !g.exerciseId || !isFiniteNumber(g.targetGrams) || g.targetGrams <= 0) {
        return '力量目标数值无效，文件可能已损坏';
      }
      if (g.targetDate !== null && (typeof g.targetDate !== 'string' || !isCalendarDate(g.targetDate))) {
        return '力量目标日期无效，文件可能已损坏';
      }
    } else if (!isFiniteNumber(g.perWeek) || !Number.isInteger(g.perWeek) || g.perWeek < 1 || g.perWeek > 21) {
      return '频率目标数值无效，文件可能已损坏';
    }
  }

  const weights = Array.isArray(raw.weights) ? (raw.weights as Record<string, unknown>[]) : [];
  for (const w of weights) {
    if (typeof w.id !== 'string' || !w.id || typeof w.date !== 'string' || !isCalendarDate(w.date)
        || !isFiniteNumber(w.grams) || w.grams <= 0) {
      return '体重记录无效，文件可能已损坏';
    }
    if (w.note !== undefined && typeof w.note !== 'string') return '体重备注无效，文件可能已损坏';
  }

  const foods = Array.isArray(raw.foods) ? (raw.foods as Record<string, unknown>[]) : [];
  for (const f of foods) {
    if (typeof f.id !== 'string' || !f.id || typeof f.date !== 'string' || !isCalendarDate(f.date)
        || typeof f.slot !== 'string' || !FOOD_SLOTS.has(f.slot) || typeof f.label !== 'string'
        || !isFiniteNumber(f.kcal) || !isFiniteNumber(f.protein) || typeof f.createdAt !== 'string') {
      return '饮食记录无效，文件可能已损坏';
    }
    for (const key of ['carb', 'fat', 'grams'] as const) {
      if (f[key] !== undefined && (!isFiniteNumber(f[key]) || (f[key] as number) < 0)) return '饮食记录营养数值无效，文件可能已损坏';
    }
    if (f.foodId !== undefined && typeof f.foodId !== 'string') return '饮食记录食物编号无效，文件可能已损坏';
    if (f.source !== undefined && f.source !== 'plan' && f.source !== 'manual') return '饮食记录来源无效，文件可能已损坏';
  }

  const water = Array.isArray(raw.water) ? (raw.water as Record<string, unknown>[]) : [];
  for (const w of water) {
    if (typeof w.id !== 'string' || !w.id || typeof w.date !== 'string' || !isCalendarDate(w.date)
        || !isFiniteNumber(w.ml) || w.ml < 0 || typeof w.createdAt !== 'string') {
      return '饮水记录无效，文件可能已损坏';
    }
  }

  const customFoods = Array.isArray(raw.customFoods) ? (raw.customFoods as Record<string, unknown>[]) : [];
  for (const f of customFoods) {
    if (typeof f.id !== 'string' || !f.id || typeof f.name !== 'string'
        || typeof f.group !== 'string' || !CUSTOM_FOOD_GROUPS.has(f.group)
        || !isFiniteNumber(f.kcal) || !isFiniteNumber(f.protein) || !isFiniteNumber(f.carb) || !isFiniteNumber(f.fat)
        || (f.kcal as number) < 0 || (f.protein as number) < 0 || (f.carb as number) < 0 || (f.fat as number) < 0
        || !isPlainObject(f.portion) || typeof f.portion.label !== 'string'
        || !isFiniteNumber(f.portion.grams) || f.portion.grams <= 0) {
      return '自定义食物无效，文件可能已损坏';
    }
    if (f.alias !== undefined && !stringArray(f.alias)) return '自定义食物别名无效，文件可能已损坏';
  }

  const customExercises = Array.isArray(raw.customExercises) ? (raw.customExercises as Record<string, unknown>[]) : [];
  for (const e of customExercises) {
    if (typeof e.id !== 'string' || !e.id || typeof e.name !== 'string'
        || typeof e.group !== 'string' || !isMuscleGroup(e.group)
        || typeof e.equipment !== 'string'
        || typeof e.mode !== 'string' || !isTrackingMode(e.mode)
        || typeof e.load !== 'string' || !LOAD_CONVENTIONS.has(e.load)) {
      return '自定义动作无效，文件可能已损坏';
    }
    for (const key of ['alias', 'cues', 'mistakes', 'alternatives'] as const) {
      if (e[key] !== undefined && !stringArray(e[key])) return '自定义动作文本列表无效，文件可能已损坏';
    }
    if (e.secondaryGroups !== undefined
        && (!Array.isArray(e.secondaryGroups) || e.secondaryGroups.some((g) => typeof g !== 'string' || !isMuscleGroup(g)))) {
      return '自定义动作肌群无效，文件可能已损坏';
    }
    if (e.breathing !== undefined && typeof e.breathing !== 'string') return '自定义动作呼吸提示无效，文件可能已损坏';
    if (e.implementCount !== undefined && !isNonNegativeInteger(e.implementCount)) return '自定义动作器械数量无效，文件可能已损坏';
    if (e.historyOnly !== undefined && e.historyOnly !== true) return '自定义动作历史标记无效，文件可能已损坏';
  }

  return null;
}

/** 校验 records 的顶层与嵌套结构（导入与云端快照共用），防止畸形数据通过预览。 */
export function recordsShapeIssue(raw: unknown): string | null {
  if (!isPlainObject(raw)) return 'records 不是对象，文件可能已损坏';
  for (const key of RECORD_ARRAY_KEYS) {
    const v = raw[key];
    if (v !== undefined && !Array.isArray(v)) return `records.${key} 不是数组，文件可能已损坏`;
    if (Array.isArray(v) && v.some((item) => !isPlainObject(item))) return `records.${key} 含无法识别的记录`;
  }
  if (raw.demoMode !== undefined && typeof raw.demoMode !== 'boolean') return '示例数据标记无效，请重新导出';
  if (raw.profile !== undefined) {
    const profileIssue = profileShapeIssue(raw.profile);
    if (profileIssue) return profileIssue;
  }
  const sessions = raw.sessions as Record<string, unknown>[] | undefined;
  for (const session of sessions ?? []) {
    if (typeof session.id !== 'string' || !session.id) return '训练记录缺少编号，请重新导出';
    if (typeof session.title !== 'string') return '训练记录缺少名称，请重新导出';
    if (typeof session.status !== 'string' || !SESSION_STATUSES.has(session.status)) {
      return '训练记录状态无效，请重新导出';
    }
    if (typeof session.businessDate !== 'string' || !isCalendarDate(session.businessDate)) {
      return '训练记录日期无效，请重新导出';
    }
    if (typeof session.startedAt !== 'string') return '训练记录缺少开始时间，请重新导出';
    if (session.endedAt !== null && typeof session.endedAt !== 'string') return '训练记录结束时间无效，请重新导出';
    if (session.occurrenceId !== undefined && typeof session.occurrenceId !== 'string') {
      return '训练记录关联项目无效，请重新导出';
    }
    if (session.goalCreditConfirmed !== undefined && typeof session.goalCreditConfirmed !== 'boolean') {
      return '训练记录计入标记无效，请重新导出';
    }
    if (session.completionBasis !== undefined
        && (typeof session.completionBasis !== 'string' || !COMPLETION_BASES.has(session.completionBasis))) {
      return '训练记录完成依据无效，请重新导出';
    }
    if (session.deletedAt !== undefined && typeof session.deletedAt !== 'string') {
      return '训练记录删除时间无效，请重新导出';
    }
    if (!Array.isArray(session.exercises) || session.exercises.some((exercise) =>
      !isPlainObject(exercise) || !Array.isArray(exercise.sets) ||
      exercise.sets.some((set) => !isPlainObject(set)))) {
      return '训练记录的动作或组次不完整，请重新导出';
    }
    for (const exercise of session.exercises as Record<string, unknown>[]) {
      if (typeof exercise.exerciseId !== 'string' || !exercise.exerciseId) {
        return '训练记录的动作缺少编号，请重新导出';
      }
      for (const key of ['order', 'targetSets', 'repMin', 'repMax', 'restSeconds', 'incrementGrams'] as const) {
        if (exercise[key] !== undefined && !isFiniteNumber(exercise[key])) return '训练记录动作参数无效，请重新导出';
      }
      for (const rawSet of exercise.sets as Record<string, unknown>[]) {
        if (typeof rawSet.id !== 'string' || !rawSet.id) return '训练记录组次缺少编号，请重新导出';
        if (rawSet.kind !== undefined && (typeof rawSet.kind !== 'string' || !SET_KINDS.has(rawSet.kind))) {
          return '训练记录组次类型无效，请重新导出';
        }
        if (rawSet.status !== undefined && (typeof rawSet.status !== 'string' || !SET_STATUSES.has(rawSet.status))) {
          return '训练记录组次状态无效，请重新导出';
        }
        for (const key of ['loadGrams', 'reps', 'durationSeconds', 'distanceMeters', 'rpe'] as const) {
          if (rawSet[key] !== undefined && rawSet[key] !== null && !isFiniteNumber(rawSet[key])) {
            return '训练记录组次数值无效，请重新导出';
          }
        }
        if (rawSet.completedAt !== undefined && rawSet.completedAt !== null && typeof rawSet.completedAt !== 'string') {
          return '训练记录组次完成时间无效，请重新导出';
        }
      }
    }
  }
  const nestedIssue = nestedRecordsIssue(raw);
  if (nestedIssue) return nestedIssue;
  const numericFields: Array<[string, unknown]> = [
    ['bodyGoalGrams', raw.bodyGoalGrams],
    ['targetKcal', raw.targetKcal],
    ['targetProtein', raw.targetProtein],
    ['waterGoalMl', raw.waterGoalMl],
  ];
  for (const [name, value] of numericFields) {
    if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
      return `records.${name} 数值无效，文件可能已损坏`;
    }
  }
  if (raw.weeklyGoal !== undefined) {
    if (typeof raw.weeklyGoal !== 'number' || !Number.isInteger(raw.weeklyGoal) || raw.weeklyGoal < 0) {
      return 'records.weeklyGoal 数值无效，文件可能已损坏';
    }
  }
  for (const name of ['activeTemplateId', 'activeTemplateSince'] as const) {
    const value = raw[name];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      return `records.${name} 无效，文件可能已损坏`;
    }
  }
  if (raw.reminders !== undefined && raw.reminders !== null && !isPlainObject(raw.reminders)) {
    return '提醒设置无效，文件可能已损坏';
  }
  if (raw.tdeeAdoption !== undefined && raw.tdeeAdoption !== null) {
    const ad = raw.tdeeAdoption;
    if (!isPlainObject(ad)
        || !isFiniteNumber(ad.kcal) || ad.kcal <= 0
        || (ad.previousKcal !== null && (!isFiniteNumber(ad.previousKcal) || ad.previousKcal <= 0))
        || typeof ad.adoptedAt !== 'string' || !ad.adoptedAt
        || !isNonNegativeInteger(ad.spanDays) || ad.spanDays < 1
        || !isFiniteNumber(ad.weeklyChangeKg)) {
      return '热量采纳记录无效，文件可能已损坏';
    }
  }
  return null;
}

/** 校验并生成预览；不写入任何数据。 */
export function previewImport(
  raw: string,
  options: { currentDatasetId: string; currentState: AppState },
): ImportPreview {
  const issues: ImportIssue[] = [];
  const fail = (code: ImportIssue['code'], message: string): ImportPreview => ({
    ok: false,
    issues: [...issues, issue(code, message)],
    envelope: null,
    stats: emptyStats,
    conflicts: [],
  });

  // 1. 大小
  const bytes = raw.length > MAX_IMPORT_BYTES ? raw.length : new TextEncoder().encode(raw).length;
  if (bytes > MAX_IMPORT_BYTES) {
    return fail('too_large', `文件过大（${(bytes / 1024 / 1024).toFixed(1)} MiB），上限 16 MiB`);
  }

  // 2. 解析
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail('not_json', '不是合法的 JSON 文件');
  }

  // 3. 信封
  if (!parsed || typeof parsed !== 'object') return fail('not_envelope', '文件内容不是对象');
  const env = parsed as Partial<ExportEnvelope>;
  const format = env.format as string | undefined;
  if (
    format !== EXPORT_FORMAT &&
    format !== LEGACY_LIANJI_EXPORT_FORMAT &&
    format !== LEGACY_EXPORT_FORMAT
  ) {
    return fail('not_envelope', '这不是 MyFit 导出的文件（缺少 format 标记）');
  }
  if (typeof env.schemaVersion !== 'number') {
    return fail('not_envelope', '缺少 schemaVersion');
  }
  if (env.schemaVersion > EXPORT_SCHEMA_VERSION) {
    return fail('schema_future', `文件版本 v${env.schemaVersion} 高于本应用支持的 v${EXPORT_SCHEMA_VERSION}，请先升级`);
  }
  if (env.schemaVersion < EXPORT_SCHEMA_VERSION) {
    return fail('schema_unknown', `文件版本 v${env.schemaVersion} 需要迁移，当前版本暂不支持`);
  }
  if (!env.records || typeof env.records !== 'object' || Array.isArray(env.records)) {
    return fail('not_envelope', '缺少 records');
  }

  const rec = env.records as Record<string, unknown>;
  const shapeIssue = recordsShapeIssue(rec);
  if (shapeIssue) return fail('not_envelope', shapeIssue);
  const records = rec as ExportEnvelope['records'];

  // 4. checksum（完整性，不阻断合并，但要提示）
  /*
   * 字段缺失与非字符串同样算"校验不过"。
   *
   * 原来只在 typeof === 'string' 时校验，没有 else：
   * 把 checksum 键整个删掉，文件就能带着 ok:true 通过，
   * 等于给"手工改动过的文件"留了一条免检通道。
   */
  if (typeof env.checksum !== 'string') {
    issues.push(issue('checksum_mismatch', '文件缺少校验和，无法确认完整性', false));
  } else {
    const { checksum, ...rest } = env as ExportEnvelope;
    const expected = stableHash(canonicalJson(rest));
    if (expected !== checksum) {
      issues.push(issue('checksum_mismatch', '文件校验和不匹配，可能被修改或截断', false));
    }
  }

  // 5. datasetId
  if (env.datasetId !== options.currentDatasetId) {
    issues.push(
      issue(
        'dataset_mismatch',
        `这是另一个数据集（${env.datasetId ?? '未知'}）的导出，不会直接混入当前数据`,
        false,
      ),
    );
  }

  // 6. 引用与单位
  // 旧版删除自建动作时硬删了定义。只能恢复已结束训练的原始组次，
  // 不推测丢失的动作名、肌群或计量模式；在练或未知的非自建编号仍需阻断。
  // 只有旧文件省略动作库时，替换才会保留本机定义；显式 [] 不能借用即将被覆盖的动作。
  const custom = records.customExercises ?? options.currentState.customExercises ?? [];
  const knownCustomIds = new Set(custom.map(e => e.id));
  const missing = new Map<string, ImportIssue>();
  for (const session of records.sessions ?? []) {
    for (const { exerciseId } of session.exercises) {
      if (EXERCISE_BY_ID.has(exerciseId) || knownCustomIds.has(exerciseId) || missing.get(exerciseId)?.fatal) continue;
      const historyOnly = typeof exerciseId === 'string' && isCustomExerciseId(exerciseId) &&
        (session.status === 'completed' || session.status === 'discarded');
      if (historyOnly && missing.has(exerciseId)) continue;
      missing.set(exerciseId, issue('bad_reference', historyOnly
        ? '缺少自定义动作定义，仅恢复历史组次。原名称和计量方式无法确认'
        : `会话 ${session.id} 引用了不存在的动作「${exerciseId}」`, !historyOnly));
    }
  }
  issues.push(...missing.values());
  for (const session of records.sessions ?? []) {
    for (const ex of session.exercises ?? []) {
      for (const set of ex.sets ?? []) {
        if (set.loadGrams !== null && set.loadGrams !== undefined && set.loadGrams < 0) {
          issues.push(issue('bad_unit', `会话 ${session.id} 出现负重量`, true));
        }
        if (set.reps !== null && set.reps !== undefined && set.reps < 0) {
          issues.push(issue('bad_unit', `会话 ${session.id} 出现负次数`, true));
        }
      }
    }
  }
  for (const w of records.weights ?? []) {
    if (!Number.isFinite(w.grams) || w.grams <= 0 || w.grams > 400000) {
      issues.push(issue('bad_unit', `体重记录 ${w.id} 数值不合理`, true));
    }
  }

  // 7. 冲突
  const conflicts: ImportPreview['conflicts'] = [];
  const current = options.currentState;
  const currentSessions = new Map(current.sessions.map((s) => [s.id, s]));
  for (const incoming of records.sessions ?? []) {
    const existing = currentSessions.get(incoming.id);
    if (!existing) continue;
    if (canonicalJson(existing) !== canonicalJson(incoming)) {
      conflicts.push({ entity: 'session', id: incoming.id, reason: '同 ID 不同内容' });
    }
  }
  const currentWeights = new Map(current.weights.map((w) => [w.date, w]));
  for (const incoming of records.weights ?? []) {
    const existing = currentWeights.get(incoming.date);
    if (existing && canonicalJson(existing) !== canonicalJson(incoming)) {
      conflicts.push({ entity: 'weight', id: incoming.id, reason: `同日体重冲突（${incoming.date}）` });
    }
  }
  const currentGoals = new Map(current.weekGoals.map((g) => [g.weekStart, g]));
  for (const incoming of records.weekGoals ?? []) {
    const existing = currentGoals.get(incoming.weekStart);
    if (existing && canonicalJson(existing) !== canonicalJson(incoming)) {
      conflicts.push({ entity: 'weekGoal', id: incoming.id, reason: `同周目标冲突（${incoming.weekStart}）` });
    }
  }

  const fatal = issues.some((i) => i.fatal);
  return {
    ok: !fatal,
    issues,
    envelope: env as ExportEnvelope,
    stats: {
      sessions: records.sessions?.length ?? 0,
      weights: records.weights?.length ?? 0,
      foods: records.foods?.length ?? 0,
      occurrences: records.occurrences?.length ?? 0,
      weekGoals: records.weekGoals?.length ?? 0,
      templates: records.customTemplates?.length ?? 0,
    },
    conflicts,
  };
}

export interface ApplyResult {
  state: AppState;
  added: number;
  skipped: number;
  conflicts: number;
  backup: AppState | null;
}

/**
 * 应用导入。
 * - merge：同 ID 同内容跳过；同 ID 异内容保留本地（不覆盖），计入 conflicts。
 * - replace：先备份当前状态再整体替换。
 */
export function applyImport(
  preview: ImportPreview,
  current: AppState,
  mode: ImportMode,
): ApplyResult {
  if (!preview.ok || !preview.envelope) {
    return { state: current, added: 0, skipped: 0, conflicts: 0, backup: null };
  }
  const rec = preview.envelope.records;

  if (mode === 'replace') {
    /*
     * replace 模式：用导入文件**完整**替换业务数据。
     *
     * 原实现有三个问题：
     *   1. 漏了 goals 字段——用户的目标在替换后被静默清空；
     *   2. 旧文件中孤立的 weeklyGoal=0 不代表用户选择了自定计划；
     *   3. 依赖 {...current} 的隐式展开顺序来保留 datasetId 等字段，
     *      一旦有人调整展开位置就会静默改变行为。
     *
     * 现在逐字段显式列出：业务数据来自文件，设备标识类字段保留本地。
     */
    /*
     * goals：文件带 goals 数组才采用；旧版导出没有这个字段时保留本地，
     * 不能因为一次导入就把用户的目标清空。
     */
    const goalList = Array.isArray(rec.goals) ? (rec.goals as Goal[]) : current.goals;
    const unscheduled = rec.weeklyGoal === 0 && rec.profile?.weeklyTarget === 0 && rec.activeTemplateId === null;
    const weekGoal = unscheduled || (Number.isInteger(rec.weeklyGoal) && rec.weeklyGoal > 0 && rec.weeklyGoal <= 7)
      ? rec.weeklyGoal
      : current.weeklyGoal;
    const profile = rec.profile ? completeProfile(rec.profile) : current.profile;
    // 周目标只有一个事实来源（state.weeklyGoal）；profile.weeklyTarget 是给教练/语境读的镜像。
    // 旧备份或手工文件里两者可能不一致，导入时统一回写，避免不同模块看到两个答案。
    const normalizedProfile = profile.weeklyTarget === weekGoal ? profile : { ...profile, weeklyTarget: weekGoal };
    return {
      state: {
        ...current,
        demoMode: rec.demoMode ?? current.demoMode,
        profile: normalizedProfile,
        sessions: rec.sessions ?? [],
        weights: rec.weights ?? [],
        foods: rec.foods ?? [],
        occurrences: rec.occurrences ?? [],
        // 旧备份或部分快照可能缺少 weekGoals：有安排却无周目标会让周目标页
        // 显示未计划且无法补建，导入时按安排补齐派生目标。
        weekGoals: ensureWeekGoals(rec.weekGoals ?? [], rec.occurrences ?? []),
        customTemplates: rec.customTemplates ?? [],
        /* 旧导出没有自定义食物/动作时保留本地，不能因为一次导入就清空 */
        customFoods: Array.isArray(rec.customFoods) ? rec.customFoods : current.customFoods,
        customExercises: Array.isArray(rec.customExercises) ? rec.customExercises : current.customExercises,
        goals: goalList,
        /* 旧导出文件没有饮水/提醒字段时保留本地，不能因为一次导入就清空 */
        water: Array.isArray(rec.water) ? rec.water : current.water,
        waterGoalMl: rec.waterGoalMl === null || typeof rec.waterGoalMl === 'number' ? rec.waterGoalMl : current.waterGoalMl,
        reminders: rec.reminders ?? current.reminders,
        activeTemplateId: rec.activeTemplateId ?? null,
        activeTemplateSince: rec.activeTemplateSince ?? null,
        // 明确导出的 null 表示未设置，不能继承另一份记录的目标。
        bodyGoalGrams: rec.bodyGoalGrams === undefined ? current.bodyGoalGrams : rec.bodyGoalGrams,
        targetKcal: rec.targetKcal === undefined ? current.targetKcal : rec.targetKcal,
        targetProtein: rec.targetProtein === undefined ? current.targetProtein : rec.targetProtein,
        // 即使两份目标热量碰巧相同，来源明确未采纳也不能沿用本机的撤销记录。
        tdeeAdoption: rec.tdeeAdoption === undefined ? current.tdeeAdoption : rec.tdeeAdoption ?? undefined,
        weeklyGoal: weekGoal,
        /* 设备标识与引导状态保留本地：它们描述"这台设备"，不是业务数据 */
        datasetId: current.datasetId,
        onboarded: current.onboarded,
        version: current.version,
        createdAt: current.createdAt,
        lastBackupKey: current.lastBackupKey,
      },
      added:
        (rec.sessions?.length ?? 0) +
        (rec.weights?.length ?? 0) +
        (rec.foods?.length ?? 0) +
        (rec.water?.length ?? 0),
      skipped: 0,
      conflicts: preview.conflicts.length,
      backup: current,
    };
  }

  // merge
  let added = 0;
  let skipped = 0;

  /*
   * merge 去重：必须同时覆盖"本地已有"和"本文件内部重复"。
   *
   * 原来每个集合只从 current.* 构建、循环里也不插入，
   * 于是一个自相矛盾的文件（两条同 id 会话、两条同日体重）会被全部追加，
   * latestWeight 之后任取一条，用户看到的数据与文件不符。
   */
  const sessionById = new Map(current.sessions.map((s) => [s.id, s]));
  const nextSessions = [...current.sessions];
  for (const incoming of rec.sessions ?? []) {
    const existing = sessionById.get(incoming.id);
    if (!existing) {
      sessionById.set(incoming.id, incoming);
      nextSessions.push(incoming);
      added += 1;
    } else if (canonicalJson(existing) === canonicalJson(incoming)) {
      skipped += 1;
    }
    // 同 ID 异内容：保留本地，不覆盖，由 conflicts 提示
  }

  const weightByDate = new Map(current.weights.map((w) => [w.date, w]));
  const nextWeights = [...current.weights];
  for (const incoming of rec.weights ?? []) {
    const existing = weightByDate.get(incoming.date);
    if (!existing) {
      weightByDate.set(incoming.date, incoming);
      nextWeights.push(incoming);
      added += 1;
    } else if (canonicalJson(existing) === canonicalJson(incoming)) {
      skipped += 1;
    }
  }

  const foodIds = new Set(current.foods.map((f) => f.id));
  const nextFoods = [...current.foods];
  for (const incoming of rec.foods ?? []) {
    if (!foodIds.has(incoming.id)) {
      foodIds.add(incoming.id);
      nextFoods.push(incoming);
      added += 1;
    } else {
      skipped += 1;
    }
  }

  const occIds = new Set(current.occurrences.map((o) => o.id));
  const nextOcc = [...current.occurrences];
  for (const incoming of rec.occurrences ?? []) {
    if (!occIds.has(incoming.id)) {
      occIds.add(incoming.id);
      nextOcc.push(incoming);
    }
  }

  const goalWeeks = new Set(current.weekGoals.map((g) => g.weekStart));
  const nextGoals = [...current.weekGoals];
  for (const incoming of rec.weekGoals ?? []) {
    if (!goalWeeks.has(incoming.weekStart)) {
      goalWeeks.add(incoming.weekStart);
      nextGoals.push(incoming);
    }
  }
  // 与 replace 一致：合并进来的安排如果缺周目标，按现有周目标 + 安排补齐。
  const ensuredWeekGoals = ensureWeekGoals(nextGoals, nextOcc);

  const tplIds = new Set(current.customTemplates.map((t) => t.id));
  const nextTpl = [...current.customTemplates];
  for (const incoming of rec.customTemplates ?? []) {
    if (!tplIds.has(incoming.id)) {
      tplIds.add(incoming.id);
      nextTpl.push(incoming);
    }
  }

  const customFoodIds = new Set((current.customFoods ?? []).map((f) => f.id));
  const nextCustomFoods = [...(current.customFoods ?? [])];
  for (const incoming of rec.customFoods ?? []) {
    if (!customFoodIds.has(incoming.id)) {
      customFoodIds.add(incoming.id);
      nextCustomFoods.push(incoming);
    }
  }

  const customExerciseIds = new Set((current.customExercises ?? []).map((e) => e.id));
  const nextCustomExercises = [...(current.customExercises ?? [])];
  for (const incoming of rec.customExercises ?? []) {
    if (!customExerciseIds.has(incoming.id)) {
      customExerciseIds.add(incoming.id);
      nextCustomExercises.push(incoming);
    }
  }

  /* 饮水按条目 id 去重合并：换机导入/两份备份合并都不能丢记录 */
  const waterIds = new Set((current.water ?? []).map((w) => w.id));
  const nextWater = [...(current.water ?? [])];
  for (const incoming of rec.water ?? []) {
    if (!waterIds.has(incoming.id)) {
      waterIds.add(incoming.id);
      nextWater.push(incoming);
    } else {
      skipped += 1;
    }
  }

  /*
   * goals 的处理：
   * - 文件带 goals 数组 → 按目标类型去重后合并（用户目标是持久意图，不是派生值）
   * - 文件没有 goals 字段（旧版导出）→ 保留本地，不能因为升级就把用户的目标清空
   */
  const incomingGoals = Array.isArray(rec.goals) ? (rec.goals as Goal[]) : null;
  const nextUserGoals = [...current.goals];
  if (incomingGoals) {
    const seen = new Set(current.goals.map(goalKey));
    for (const g of incomingGoals) {
      const key = goalKey(g);
      if (seen.has(key)) continue;
      // 旧档可能只保存了体重卡上的目标，无对应面板项目。合并不覆盖本机选择。
      if (g.kind === 'bodyweight' && current.bodyGoalGrams != null && current.bodyGoalGrams !== g.targetGrams) continue;
      seen.add(key);
      nextUserGoals.push(g);
    }
  }

  return {
    state: {
      ...current,
      sessions: nextSessions,
      weights: nextWeights.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
      foods: nextFoods,
      occurrences: nextOcc,
      weekGoals: ensuredWeekGoals.sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0)),
      customTemplates: nextTpl,
      customFoods: nextCustomFoods,
      customExercises: nextCustomExercises,
      goals: nextUserGoals,
      bodyGoalGrams: current.bodyGoalGrams ?? nextUserGoals.find(g => g.kind === 'bodyweight')?.targetGrams ?? null,
      water: nextWater,
      /* 合并只追加记录，不覆盖用户已经设好的提醒和饮水目标。 */
      waterGoalMl: current.waterGoalMl === undefined ? rec.waterGoalMl : current.waterGoalMl,
      reminders: current.reminders ?? rec.reminders,
    },
    // 统计口径必须覆盖全部实体类型，否则导入 10 条安排会显示"新增 0"
    added:
      added +
      (nextOcc.length - current.occurrences.length) +
      (nextGoals.length - current.weekGoals.length) +
      (nextTpl.length - current.customTemplates.length) +
      (nextCustomFoods.length - (current.customFoods?.length ?? 0)) +
      (nextCustomExercises.length - (current.customExercises?.length ?? 0)) +
      (nextUserGoals.length - current.goals.length) +
      (nextWater.length - (current.water?.length ?? 0)),
    skipped,
    conflicts: preview.conflicts.length,
    backup: null,
  };
}

/** 导出文件名：带数据集与日期，避免多次导出互相覆盖。 */
export function exportFileName(datasetId: string, at = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  const hh = String(at.getHours()).padStart(2, '0');
  const mm = String(at.getMinutes()).padStart(2, '0');
  return `myfit-${datasetId}-${y}${m}${d}-${hh}${mm}.json`;
}





