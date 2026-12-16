import { startLive } from '../composables/useOverlay';
import { businessDate } from '../domain/units';
import { store } from '../store/appStore';

/** 休息日「自由训练」与训练页「空白训练」走完全相同的入口，不套用已挪走的课。 */
export function startBlankWorkout(): void {
  const session = store.createSession({
    id: store.newId('s'),
    templateId: null,
    dayId: null,
    title: '空白训练',
    status: 'active',
    startedAt: new Date().toISOString(),
    endedAt: null,
    businessDate: businessDate(),
    restEndsAt: null,
    note: '',
    exercises: [],
  });
  startLive(session.id);
}
