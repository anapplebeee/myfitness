import { parseCoachReply, type Parsed } from '../domain/coach-conversation';
import type { CoachBasis, CoachRequest, DeviceCapability, LocalCoachPort } from '../domain/coach-protocol';
import type { Profile } from '../domain/types';

export const unavailableMessage = '本机中文模型不可用，未自动切换。';
export interface InferenceState { capability: DeviceCapability; working: boolean }
export type RunDeviceCoach = (basis: CoachBasis, request: CoachRequest) => Promise<Parsed | null>;
const deadline = Symbol('coach-deadline');

async function bounded<T>(
  controller: AbortController, limit: number, operation: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const { signal } = controller;
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  const timer = setTimeout(() => controller.abort(deadline), limit);
  try {
    return await Promise.race([stopped, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return operation(signal);
    })]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

/** One workspace owns one runner. Capability detection is advisory; the adapter rechecks before create. */
export function createCoachInference(
  port: LocalCoachPort,
  access: { profileWhenCurrent: (basis: CoachBasis) => Profile | null; staleMessage: string },
  change: (state: InferenceState) => void,
  limits = { probeMs: 3000, generateMs: 60000 },
) {
  let capability: DeviceCapability = 'checking';
  let probe: AbortController | undefined;
  let generation: AbortController | undefined;
  let disposed = false;
  const publish = () => { if (!disposed) change({ capability, working: !!generation }); };
  const fail = (error: string): Parsed => ({ ok: false, error });

  async function check(): Promise<void> {
    if (disposed) return;
    probe?.abort();
    const controller = new AbortController();
    probe = controller;
    let status: DeviceCapability;
    try {
      status = await bounded(controller, limits.probeMs, signal => port.probe(signal));
    } catch (error) {
      status = error === deadline ? 'probe-timeout' : 'unavailable';
    }
    if (probe !== controller) return;
    probe = undefined;
    capability = status;
    publish();
  }

  const run: RunDeviceCoach = async (basis, request) => {
    if (disposed || generation) return null;
    if (capability !== 'ready') return fail(unavailableMessage);
    if (!access.profileWhenCurrent(basis)) return fail(access.staleMessage);
    if (request.intent === 'nutrition' && request.context.requestedBasis !== 'protein' &&
        request.context.requestedBasis !== 'formula') return fail('请先选择要估算的目标。');
    // Capture this request's scope before handing it to the adapter or yielding to another turn.
    const guard = request.intent === 'training' ? { training: request.context.constraints }
      : request.intent === 'nutrition' ? { proteinOnly: request.context.requestedBasis === 'protein' }
      : { review: request.context.advice.map(([id]) => id) };
    const controller = new AbortController();
    generation = controller;
    publish();
    try {
      const reply = await bounded(controller, limits.generateMs, signal => port.complete(request, signal));
      if (generation !== controller) return null;
      const profile = access.profileWhenCurrent(basis);
      if (!profile) return fail(access.staleMessage);
      if (!reply.ok) {
        // A probe started before this revocation must not overwrite it.
        probe?.abort();
        probe = undefined;
        capability = reply.capability;
        return fail(unavailableMessage);
      }
      return parseCoachReply(reply.text, request.intent, profile, guard);
    } catch (error) {
      if (generation !== controller) return null;
      return fail(error === deadline ? '本机模型响应超时，未保存。' : '本机模型暂时无法完成，请重试或选择本机规则。');
    } finally {
      if (generation === controller) { generation = undefined; publish(); }
    }
  };

  function cancel(): void {
    const active = generation;
    generation = undefined;
    active?.abort();
    publish();
  }

  function dispose(): void {
    disposed = true;
    probe?.abort();
    probe = undefined;
    cancel();
  }

  return { check, run, cancel, dispose };
}
