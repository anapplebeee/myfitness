import { coachInstructions, coachPrompt } from '../domain/coach-prompt';
import { DEVICE_COACH, type LocalCoachPort, type NativeCapability } from '../domain/coach-protocol';

interface DeviceOptions {
  expectedInputs: { type: 'text'; languages: string[] }[];
  expectedOutputs: { type: 'text'; languages: string[] }[];
}
interface DeviceSession {
  prompt(input: string, options: { signal: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface DeviceModel {
  availability(options: DeviceOptions): Promise<string>;
  create(options: DeviceOptions & {
    initialPrompts: { role: 'system'; content: string }[];
    signal: AbortSignal;
  }): Promise<DeviceSession>;
}

const browserModel = () => (globalThis as typeof globalThis & { LanguageModel?: DeviceModel }).LanguageModel;
const options = (): DeviceOptions => ({
  expectedInputs: [{ type: 'text', languages: ['zh'] }],
  expectedOutputs: [{ type: 'text', languages: ['zh'] }],
});

async function capability(model: DeviceModel | undefined, signal: AbortSignal): Promise<NativeCapability> {
  signal.throwIfAborted();
  if (!model || typeof model.create !== 'function' || typeof model.availability !== 'function') return 'unsupported';
  try {
    const status = await model.availability(options());
    if (status === 'available') return 'ready';
    return status === 'downloadable' || status === 'downloading' ? 'not-installed' : 'unavailable';
  } catch { return 'unavailable'; }
  finally { signal.throwIfAborted(); }
}

/** Native-only adapter. A positive workspace probe never authorizes a later download. */
export function createBrowserCoach(modelAtCall: () => DeviceModel | undefined = browserModel): LocalCoachPort {
  return {
    ...DEVICE_COACH,
    probe: signal => capability(modelAtCall(), signal),
    async complete(input, signal) {
      const model = modelAtCall();
      if (!model) return { ok: false, capability: 'unsupported' };
      const result = await capability(model, signal);
      if (result !== 'ready') return { ok: false, capability: result };
      signal.throwIfAborted();
      const session = await model.create({
        ...options(), initialPrompts: [{ role: 'system', content: coachInstructions(input.intent) }], signal,
      });
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        try { session.destroy(); } catch { /* Native implementation may already have disposed the session. */ }
      };
      signal.addEventListener('abort', close, { once: true });
      try {
        signal.throwIfAborted();
        const text = await session.prompt(coachPrompt(input), { signal });
        signal.throwIfAborted();
        return { ok: true, text };
      } finally {
        signal.removeEventListener('abort', close);
        close();
      }
    },
  };
}
