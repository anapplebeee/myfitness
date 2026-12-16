/**
 * AC-AI04: model proposals are read-only. This module checks whether a draft
 * still matches the local input and previews the single scope we can compare:
 * the minimum target of the current business week.
 */
import { buildAiContext, type AiContext } from './ai-context';
import { mondayOf } from './plan';
import { canonicalJson } from './transfer';
import { canSetMinimumTarget, computeWeek, RULE_VERSION } from './week';
import type { AppState } from './types';
import type { Draft } from './ai-draft';

/** Exact comparison of bounded, relevant local inputs; never part of the outbound request. */
export function stateFingerprint(state: Readonly<AppState>, today: string, context?: AiContext): string {
  const weekStart = mondayOf(today);
  const template = state.customTemplates.find((item) => item.id === state.activeTemplateId);
  const { equipment, experience, allergies, restrictions, restrictionsConfirmed } = state.profile;
  return canonicalJson({
    rules: RULE_VERSION,
    today,
    datasetId: state.datasetId,
    createdAt: state.createdAt,
    demoMode: state.demoMode,
    context: context ?? buildAiContext(state, today),
    equipment,
    experience,
    allergies,
    restrictions,
    restrictionsConfirmed,
    bodyGoalGrams: state.bodyGoalGrams,
    targetKcal: state.targetKcal,
    targetProtein: state.targetProtein,
    activeTemplateId: state.activeTemplateId,
    activeTemplateSince: state.activeTemplateSince,
    template,
    customExercises: state.customExercises,
    thisWeek: {
      goal: state.weekGoals.find((item) => item.weekStart === weekStart),
      occurrences: state.occurrences.filter((item) => item.weekStart === weekStart),
      sessionCredits: state.sessions
        .filter((session) => session.businessDate >= weekStart && session.businessDate <= today && !session.deletedAt)
        .map(({ id, occurrenceId, goalCreditConfirmed }) => ({ id, occurrenceId, goalCreditConfirmed })),
    },
  });
}

export type WeekTargetPreview =
  | { status: 'none' }
  | { status: 'unavailable'; message: string }
  | { status: 'same'; target: number }
  | { status: 'change'; weekStart: string; before: number; after: number; scheduled: number };

export function previewWeekTarget(
  draft: Pick<Draft, 'weeklyGoal'>,
  state: Readonly<AppState>,
  today: string,
): WeekTargetPreview {
  const next = draft.weeklyGoal;
  if (next == null) return { status: 'none' };
  if (!Number.isInteger(next) || next < 1) {
    return { status: 'unavailable', message: '本周最低目标建议必须是正整数。' };
  }
  const weekStart = mondayOf(today);
  const goal = state.weekGoals.find((item) => item.weekStart === weekStart);
  if (state.demoMode) return { status: 'unavailable', message: '当前是示例数据，不能据此建议修改实际计划。' };
  if (!goal) return { status: 'unavailable', message: '本周没有计划，不可调整本周最低目标。' };
  const check = canSetMinimumTarget(goal, state.occurrences, next);
  if (!check.ok) return { status: 'unavailable', message: check.reason ?? '本周计划无法调整。' };
  const result = computeWeek({ weekStart, goal, sessions: state.sessions, occurrences: state.occurrences, now: new Date(today + 'T12:00:00') });
  if (result.minimumTarget === next) return { status: 'same', target: next };
  return { status: 'change', weekStart, before: result.minimumTarget, after: next, scheduled: result.adjustedPlanned };
}
