/** 训练计划：模板、周目标、发生项与顺延。 */
import type { OverflowStrategy, ShiftPreview, ShiftScope } from '../domain/shift';
import { applyShift, previewShift } from '../domain/shift';
import { businessDate, weekStartOf } from '../domain/units';
import { TEMPLATE_BY_ID, TEMPLATES } from '../content/exercises';
import type { Template } from '../content/types';
import {
  blankTemplate,
  cloneTemplate,
  isSameTemplate,
  validateTemplate,
} from '../domain/template';
import {
  changeMinimumTarget,
  openOccurrencesForWeek,
  runOccurrenceCommand,
  switchTemplate,
  templateActivationIssue,
  templateSwitchEnd,
  type OccurrenceCommand,
} from '../domain/plan';
import { creditedSessionForOccurrence, type PlannedOccurrence, type WeekGoal } from '../domain/week';
import { activeSession, hasSessionRecords } from '../domain/metrics';
import { discardedSession } from '../domain/amend';
import {
  state,
  schedulePersist,
  uid,
  resolveTemplate,
  ensurePlanAheadImpl,
  planOccurrenceForDay,
} from './runtime';

function activationIssue(next: Template, today: string): string | null {
  const issue = templateActivationIssue(next, today);
  if (issue) return issue;
  const current = state.activeTemplateId ? resolveTemplate(state.activeTemplateId) : null;
  const end = templateSwitchEnd(next);
  const from = next.effectiveFrom ?? today;
  // 单一当前模板没有「临时替换、到期自动切回」的模型。不能留下不可开练的旧排期。
  if (end && current && templateSwitchEnd(current) === null) {
    return '已有常规计划，不能用限期模板覆盖；原计划及后续安排未改动';
  }
  if (state.occurrences.some((o) =>
    o.disposition === 'scheduled' && o.scheduledDate >= today &&
    !o.planVersionId.startsWith(`${next.id}@v`) &&
    (o.scheduledDate < from || (end !== null && o.scheduledDate > end)),
  )) return '这套模板不能覆盖现有排期的全部适用日期，原安排未改动';
  return null;
}

function activateTemplate(next: Template, today: string): void {
  const result = switchTemplate({
    occurrences: state.occurrences,
    goals: state.weekGoals,
    next,
    effectiveFrom: today,
    sessions: state.sessions,
    idFactory: uid,
    recordedAt: new Date().toISOString(),
  });
  const changed = state.activeTemplateId !== next.id || result.affectedWeeks.length > 0;
  if (!changed) return;
  state.occurrences = result.occurrences;
  state.weekGoals = result.goals;
  state.activeTemplateId = next.id;
  state.activeTemplateSince = next.effectiveFrom && next.effectiveFrom > today ? next.effectiveFrom : today;
  schedulePersist();
}

export const planSlice = {
  setTemplate(templateId: string | null): void {
    state.activeTemplateId = templateId;
    schedulePersist();
  },

  /**
   * 某个模板训练日在**今天**的状态。
   *
   * 训练页据此决定：能不能开始、要不要提示"已经完成/已经顺延"，
   * 避免同一项被重复练两遍还各自算一次。
   */
  planStateForDay(dayId: string): {
    status: 'open' | 'done' | 'moved' | 'later' | 'excused' | 'cancelled' | 'none';
    occurrenceId: string | null;
    movedTo: string | null;
    sessionId: string | null;
  } {
    const today = businessDate();
    const tplId = state.activeTemplateId;
    if (!tplId) return { status: 'none', occurrenceId: null, movedTo: null, sessionId: null };
    const occ = planOccurrenceForDay(state, tplId, dayId, today, {
      ignoreDate: true,
      includeDisposed: true,
    });
    if (!occ) return { status: 'none', occurrenceId: null, movedTo: null, sessionId: null };

    // 豁免/取消的项目仍要显示出来，否则用户会以为计划丢了
    if (occ.disposition === 'excused') {
      return { status: 'excused', occurrenceId: occ.id, movedTo: null, sessionId: null };
    }
    if (occ.disposition === 'cancelled') {
      return { status: 'cancelled', occurrenceId: occ.id, movedTo: null, sessionId: null };
    }

    const credited = creditedSessionForOccurrence(state.sessions, occ.id);
    if (credited) {
      return { status: 'done', occurrenceId: occ.id, movedTo: null, sessionId: credited.id };
    }
    if (occ.scheduledDate !== today) {
      // 只有 originalDate ≠ scheduledDate 才是"顺延"；
      // 正常排在别的日子的项目不该被说成顺延。
      if (occ.originalDate !== occ.scheduledDate) {
        return { status: 'moved', occurrenceId: occ.id, movedTo: occ.scheduledDate, sessionId: null };
      }
      return { status: 'later', occurrenceId: occ.id, movedTo: occ.scheduledDate, sessionId: null };
    }
    return { status: 'open', occurrenceId: occ.id, movedTo: null, sessionId: null };
  },

  // ---------- 周计划 ----------

  occurrencesForWeek(weekStart: string): PlannedOccurrence[] {
    return state.occurrences.filter((o) => o.weekStart === weekStart);
  },

  goalForWeek(weekStart: string): WeekGoal | null {
    return state.weekGoals.find((g) => g.weekStart === weekStart) ?? null;
  },

  runPlanCommand(command: OccurrenceCommand): string | null {
    const active = state.activeTemplateId ? resolveTemplate(state.activeTemplateId) : null;
    const result = runOccurrenceCommand({
      command,
      occurrences: [...state.occurrences],
      goals: [...state.weekGoals],
      sessions: [...state.sessions],
      recordedAt: new Date().toISOString(),
      idFactory: uid,
      currentPlanVersionId: active ? `${active.id}@v${active.version}` : null,
    });
    if (result.error) return result.error;
    state.occurrences = result.occurrences;
    state.weekGoals = result.goals;
    schedulePersist();
    return null;
  },

  /** 预览后移：不落库，用来判断是否需要让用户选"减少一天 / 加入下周"。 */
  previewPlanShift(scope: ShiftScope, date: string): ShiftPreview {
    return previewShift(state.occurrences, weekStartOf(date), scope, date, state.sessions);
  },

  applyPlanShift(scope: ShiftScope, date: string, strategy: OverflowStrategy): string | null {
    const result = applyShift({
      occurrences: [...state.occurrences],
      goals: [...state.weekGoals],
      weekStart: weekStartOf(date),
      scope,
      date,
      strategy,
      recordedAt: new Date().toISOString(),
      idFactory: uid,
      // 已完成的安排不能随计划移动，否则原周完成数会被改写
      sessions: [...state.sessions],
    });
    if (result.error) return result.error;
    state.occurrences = result.occurrences;
    state.weekGoals = result.goals;
    schedulePersist();
    return null;
  },

  setMinimumTarget(weekStart: string, next: number, reason: string): string | null {
    const result = changeMinimumTarget({
      goals: [...state.weekGoals],
      occurrences: [...state.occurrences],
      weekStart,
      next,
      reason,
      recordedAt: new Date().toISOString(),
      idFactory: uid,
    });
    if (result.error) return result.error;
    state.weekGoals = result.goals;
    schedulePersist();
    return null;
  },

  /**
   * 常规调用保留已开练的安排。面向用户的显式切换可要求当前无在练会话，
   * 或确认丢弃所指的空草稿，与新计划一起由 commitTransfer 落盘或回滚。
   */
  applyTemplate(nextId: string, options: { requireInactive?: boolean; discardDraftId?: string } = {}): string | null {
    const next = resolveTemplate(nextId);
    if (!next) return '模板不存在';
    const today = businessDate();
    const issue = activationIssue(next, today);
    if (issue) return issue;
    const { discardDraftId, requireInactive } = options;
    if (nextId !== state.activeTemplateId && (requireInactive || discardDraftId !== undefined)) {
      const live = activeSession(state.sessions, today);
      if (live || discardDraftId !== undefined) {
        if (!live || live.id !== discardDraftId || hasSessionRecords(live)) {
          return '还有未结束的训练，请继续训练，或确认放弃未记录的草稿后再使用新计划';
        }
        state.sessions = state.sessions.map(s => s.id === live.id ? discardedSession(s, new Date().toISOString()) : s);
      }
    }
    activateTemplate(next, today);
    return null;
  },

  creditSessionToOccurrence(sessionId: string, occurrenceId: string | null): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    s.occurrenceId = occurrenceId ?? undefined;
    s.goalCreditConfirmed = occurrenceId !== null;
    schedulePersist();
  },

  openOccurrences(weekStart: string, satisfiedIds: string[]): PlannedOccurrence[] {
    return openOccurrencesForWeek([...state.occurrences], weekStart, satisfiedIds);
  },

  ensurePlanAhead(): void {
    ensurePlanAheadImpl(state);
  },

  // ---------- 模板编辑 ----------

  /** 取模板：先查自建，再查内置。 */
  templateById(id: string): Template | null {
    return state.customTemplates.find((t) => t.id === id) ?? TEMPLATE_BY_ID.get(id) ?? null;
  },

  /** 列表：同一 ID 以自建/改版后的为最新，避免出现两个同名模板。 */
  allTemplates(): Template[] {
    const customIds = new Set(state.customTemplates.map((t) => t.id));
    const builtins = TEMPLATES.filter((t) => !customIds.has(t.id));
    return [...builtins, ...state.customTemplates];
  },

  /** 保存模板；若是已启用模板的内容改动，自动升版本并按新版本重排未来安排。 */
  saveTemplate(next: Template, options: { applyToPlan?: boolean } = {}): string | null {
    const issues = validateTemplate(next);
    if (issues.length) return issues[0]!.message;
    const applyToPlan = options.applyToPlan !== false && state.activeTemplateId === next.id;
    const today = businessDate();
    if (applyToPlan) {
      const issue = activationIssue(next, today);
      if (issue) return issue; // 先检查，不把部分保存的错误流程宣称「未改动」。
    }

    const existingIndex = state.customTemplates.findIndex((t) => t.id === next.id);
    const builtin = TEMPLATE_BY_ID.get(next.id);

    if (existingIndex >= 0) {
      state.customTemplates = state.customTemplates.map((t, i) => (i === existingIndex ? next : t));
    } else if (builtin && isSameTemplate(builtin, next)) {
      // 内置模板未改动，无需存副本
    } else {
      state.customTemplates = [...state.customTemplates, next];
    }

    if (applyToPlan) activateTemplate(next, today);
    schedulePersist();
    return null;
  },

  createTemplate(): Template {
    const t = blankTemplate(uid('tpl'));
    state.customTemplates = [...state.customTemplates, t];
    schedulePersist();
    return t;
  },

  /** 基于内置模板复制一份可编辑副本。 */
  duplicateTemplate(sourceId: string): Template | null {
    const source = planSlice.templateById(sourceId);
    if (!source) return null;
    const copy: Template = {
      ...cloneTemplate(source),
      id: uid('tpl'),
      title: `${source.title}（副本）`,
      version: 1,
    };
    // 训练日 ID 必须重新生成，避免与源模板 slotId 冲突
    copy.days = copy.days.map((d, i) => ({
      ...d,
      id: `${copy.id}-d${i}`,
      exercises: d.exercises.map((e) => ({ ...e })),
    }));
    state.customTemplates = [...state.customTemplates, copy];
    schedulePersist();
    return copy;
  },

  deleteTemplate(id: string): void {
    state.customTemplates = state.customTemplates.filter((t) => t.id !== id);
    if (state.activeTemplateId === id) state.activeTemplateId = null;
    schedulePersist();
  },
};
