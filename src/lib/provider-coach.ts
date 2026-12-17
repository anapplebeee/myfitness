import { parseCoachReply, type Parsed } from '../domain/coach-conversation';
import type { CoachBasis } from '../domain/coach-protocol';
import type { CoachProvider } from '../domain/coach-provider';
import { providerPacket, type ProviderPacket } from '../domain/coach-provider-packet';
import type { Profile } from '../domain/types';
import { bounded, requestGuard, type RunCoach } from './coach-inference';

export type ExternalPreview = ProviderPacket & { readonly usesKey: boolean };
export type ExternalState = { phase: 'idle' | 'sending' } | { phase: 'asking'; preview: ExternalPreview };
type Access = {
  provider: () => CoachProvider | null;
  key: () => string;
  profileWhenCurrent: (basis: CoachBasis) => Profile | null;
  matchesDisk: (basis: CoachBasis) => Promise<boolean>;
  staleMessage: string;
};

const failure = (error: string): Parsed => ({ ok: false, error });
const invalid = '自定义模型没有返回完整的单条回复，未采纳。';
const maxBytes = 96 * 1024;

async function readContent(response: Response, key: string): Promise<string | null> {
  if (!response.body || response.redirected || Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  const decode = new TextDecoder('utf-8', { fatal: true });
  let size = 0, raw = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) return null;
      raw += decode.decode(chunk.value, { stream: true });
    }
    const choices = JSON.parse(raw + decode.decode())?.choices;
    if (!Array.isArray(choices) || choices.length !== 1) return null;
    const choice = choices[0];
    const message = choice?.message;
    if (choice?.finish_reason !== 'stop' || message?.role !== 'assistant' ||
        message.tool_calls || message.function_call || message.refusal || typeof message.content !== 'string') return null;
    // Never display server diagnostics or allow a provider's credential echo to become a template name.
    if (key && message.content.includes(key)) return null;
    return message.content;
  } catch { return null; }
  finally { void reader.cancel().catch(() => {}); }
}

/** Per-workspace, per-click consent. One frozen body, no probe, retry, tools, fallback, storage or logging. */
export function createProviderCoach(
  access: Access, publish: (state: ExternalState) => void,
  send: typeof fetch = (url, options) => fetch(url, options), timeoutMs = 45000,
) {
  let pending: {
    controller: AbortController;
    approve?: () => void;
    finish: (result: Parsed | null) => void;
  } | undefined;

  const run: RunCoach = async (origin, request) => {
    const basis = { ...origin };
    if (pending) return null;
    const profile = access.provider();
    if (!profile) return failure('请先填写自定义模型地址和名称。');
    if (!access.profileWhenCurrent(basis)) return failure(access.staleMessage);
    const guard = requestGuard(request);
    if (!guard) return failure('请先选择要估算的目标。');
    const packet = providerPacket(profile, request);
    if (!packet) return failure('无法准备请求，请核对模型配置或缩短问题。');
    if (access.key() && (packet.question.includes(access.key()) || packet.body.includes(access.key()))) return failure('请求中出现了密钥，已阻止发送。');
    const preview = Object.freeze({ ...packet, usesKey: !!access.key() });
    const controller = new AbortController();
    const current = () => pending?.controller === controller && access.provider() === profile &&
      !!access.key() === preview.usesKey && !!access.profileWhenCurrent(basis);
    const fresh = async () => current() && await access.matchesDisk(basis) && current();

    const submit = async (signal: AbortSignal): Promise<Parsed> => {
      if (!await fresh()) return failure(access.staleMessage);
      signal.throwIfAborted();
      const key = access.key();
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (key) headers.Authorization = 'Bearer ' + key;
      const response = await send(preview.endpoint, {
        method: 'POST', body: preview.body, headers, signal, credentials: 'omit', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer', mode: 'cors',
      });
      signal.throwIfAborted();
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if ([401, 403].includes(response.status)) return failure('模型拒绝授权，请检查密钥和使用权限。');
        if (response.status === 429) return failure('服务商暂时限流或额度不足，未自动重试。');
        return failure('模型请求没有成功，请核对接口和模型名称。');
      }
      const text = await readContent(response, key);
      if (!text) return failure(invalid);
      if (!await fresh()) return failure(access.staleMessage);
      const user = access.profileWhenCurrent(basis);
      if (!user) return failure(access.staleMessage);
      const parsed = parseCoachReply(text, preview.intent, user, guard);
      if (key && parsed.ok && JSON.stringify(parsed.reply).includes(key)) return failure(invalid);
      return parsed;
    };

    return new Promise<Parsed | null>(resolve => {
      const finish = (result: Parsed | null) => {
        if (pending?.controller !== controller) return;
        pending = undefined;
        publish({ phase: 'idle' });
        resolve(result);
      };
      pending = { controller, finish, approve: () => {
        publish({ phase: 'sending' });
        void bounded(controller, timeoutMs, submit).then(finish, () => finish(failure(controller.signal.aborted
          ? '模型请求超时，未重试。服务商可能已收到请求。'
          : '未能完成请求。请检查网络、服务商和跨域权限，未自动重试。')));
      } };
      publish({ phase: 'asking', preview });
    });
  };

  function approve() {
    const operation = pending?.approve;
    if (!operation || !pending) return;
    pending.approve = undefined;
    operation();
  }

  function cancel() {
    const active = pending;
    active?.finish(null);
    active?.controller.abort();
  }
  return { run, approve, cancel };
}
