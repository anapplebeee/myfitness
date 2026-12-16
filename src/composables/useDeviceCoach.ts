import { computed, onBeforeUnmount, onDeactivated, shallowRef } from 'vue';
import type { LocalCoachPort } from '../domain/coach-protocol';
import { createCoachInference, type InferenceState } from '../lib/coach-inference';
import { current, staleMessage } from '../store/coach-write';
import { store } from '../store/appStore';

/** Glue for Vue lifecycle. Only CoachWorkspace selects the native implementation. */
export function useDeviceCoach(port: LocalCoachPort) {
  const state = shallowRef<InferenceState>({ capability: 'checking', working: false });
  const runner = createCoachInference(port, {
    profileWhenCurrent: basis => current(basis) ? store.state.profile : null, staleMessage,
  }, next => { state.value = next; });
  onDeactivated(runner.cancel);
  onBeforeUnmount(runner.dispose);
  return {
    capability: computed(() => state.value.capability),
    available: computed(() => state.value.capability === 'checking' ? null : state.value.capability === 'ready'),
    working: computed(() => state.value.working),
    check: runner.check,
    run: runner.run,
    cancel: runner.cancel,
  };
}
