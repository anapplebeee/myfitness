import type { Template } from '../content/types';
import { exerciseName } from '../content/exercises';
import { buildOccurrences, mondayOf } from './plan';
import { activeSession, hasSessionRecords, isValidCompleted } from './metrics';
import type { AppState, Session } from './types';

/** Work set statistics stay unchanged; an explicitly saved warm-up or note is still readable. */
export function isHistoryRecord(session: Session): boolean {
  return isValidCompleted(session) ||
    (session.status === 'completed' && !session.deletedAt && hasSessionRecords(session));
}

export type DaySchedule = ReturnType<typeof daySchedule>;

/** Derive a read-only template week using the same scheduling rules as real occurrences. */
export function previewTemplateWeek(weekStart: string, today: string, template: Template, activeSince: string | null) {
  let index = 0;
  return buildOccurrences({ template, fromWeekStart: weekStart, weeks: 1,
    today: activeSince && activeSince > today ? activeSince : today,
    idFactory: () => 'preview:' + weekStart + ':' + index++ });
}


export function daySchedule(
  date: string, today: string, state: Readonly<AppState>, template: Template | null,
) {
  const weekStart = mondayOf(date);
  const sessions = state.sessions.filter(s => s.businessDate === date && isHistoryRecord(s));
  const workout = activeSession(state.sessions, today);
  const live = date === today ? workout : activeSession(state.sessions, date);
  const canResume = !!live && (!workout || workout.id === live.id);
  // 先显示仍可执行的项目，模板替换留下的取消项仍可看，但不冒充当天的新课。
  const formal = state.occurrences.filter(o => o.scheduledDate === date)
    .sort((a, b) => Number(b.disposition === 'scheduled') - Number(a.disposition === 'scheduled'));
  const weekExists = state.weekGoals.some(g => g.weekStart === weekStart) ||
    state.occurrences.some(o => o.weekStart === weekStart);
  const canPreview = !weekExists && !formal.length && date > today && template !== null &&
    (!state.activeTemplateSince || date >= state.activeTemplateSince) &&
    (!template.effectiveFrom || date >= template.effectiveFrom) && (!template.effectiveTo || date <= template.effectiveTo);
  // 只投影到用户点击的日期，不建真实发生项、不改变周目标或可开练状态。
  const ahead = canPreview ? previewTemplateWeek(weekStart, today, template, state.activeTemplateSince)
    .filter(o => o.scheduledDate === date) : [];

  return {
    date, today, weekStart, sessions, live, canResume, ahead: canPreview,
    empty: date < today ? '当日没有计划或训练记录' : canPreview ? '按当前模板预计休息' :
      weekExists ? '休息日 · 没有计划安排' :
      template === null ? '未启用训练计划' : '这天尚未排期',
    items: (formal.length ? formal : ahead).map(o => {
      const completed = state.sessions.find(s => s.occurrenceId === o.id && s.goalCreditConfirmed && isValidCompleted(s));
      const day = template && o.planVersionId === `${template.id}@v${template.version}`
        ? template.days.find(d => `${template.id}-${d.id}` === o.slotId) : undefined;
      const stateLabel = o.disposition === 'cancelled' ? '已取消' : o.disposition === 'excused' ? '已豁免' :
        completed ? '已完成' : live?.occurrenceId === o.id ? (date === today ? '进行中' : '未结束') :
        canPreview ? '模板预览' : date < today ? '未完成' : '待训练';
      const moves = day
        ? day.exercises.map(e => exerciseName(e.exerciseId) + (e.skip ? '（计划跳过）' : ''))
        : o.exerciseIds.map(id => exerciseName(id));
      return {
        occurrence: o, moves, stateLabel, completed,
        startDayId: !canPreview && date === today && !completed && !workout && o.disposition === 'scheduled'
          ? day?.id : undefined,
      };
    }),
  };
}
