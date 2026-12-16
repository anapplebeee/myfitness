/**
 * 只做 Chat Completions 配置预览，不是请求客户端。解析成功不代表该目的地可用、
 * 可信或已获授权。此模块没有网络、密钥或用户数据入口。
 */
export type CoachProvider = Readonly<{ address: string; model: string }>;
type Preview = { ok: true; profile: CoachProvider; endpoint: string }
  | { ok: false; field: 'address' | 'model'; error: string };

const addressError = '请填 HTTPS 域名地址，不含账号、密钥、查询参数或片段。';
const looksLikeKey = /(?:^|[./_-])(?:sk-|AIza|ghp_|Bearer[ _-])/i;
const completions = '/chat/completions';

export function previewCoachProvider(addressInput: string, modelInput: string): Preview {
  const address = addressInput.trim();
  const model = modelInput.trim();
  // 先核对原文，避免 URL 解析器自动丢弃换行、折叠相对路径或改写目的地。
  const invalid = { ok: false, field: 'address', error: addressError } as const;
  if (!address || address.length > 512 || looksLikeKey.test(address)
      || !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?(?:\/[a-z0-9._~-]+)*\/?$/i.test(address)
      || /\/\.{1,2}(?:\/|$)/.test(address)) return invalid;
  let url: URL;
  try { url = new URL(address); } catch { return invalid; }
  const host = url.hostname;
  if (url.port === '0' || host.length > 253 || !host.includes('.') || !/[a-z]$/i.test(host)
      || /\.(?:localhost|local|internal)$/i.test(host)
      || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return invalid;
  const path = url.pathname.replace(/\/$/, '');
  if (path.endsWith('/responses') || (path.includes(completions) && !path.endsWith(completions))) {
    return { ok: false, field: 'address', error: '仅支持兼容 Chat Completions 的基础地址或完整接口地址。' };
  }
  if (!/^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(model) || looksLikeKey.test(model)
      || model.includes('://') || model.includes('//')) {
    return { ok: false, field: 'model', error: '请填写服务商提供的模型 ID，不要填写链接或密钥。' };
  }
  const base = url.origin + path;
  return { ok: true, profile: { address: base, model }, endpoint: path.endsWith(completions) ? base : base + completions };
}

/** 只读取白名单字段，绝不把整份未知对象带进组件或回存。 */
export function readCoachProvider(raw: string | null): CoachProvider | null {
  if (!raw || raw.length > 1024) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.address !== 'string' || typeof value.model !== 'string') return null;
    const preview = previewCoachProvider(value.address, value.model);
    return preview.ok ? preview.profile : null;
  } catch { return null; }
}

export function serializeCoachProvider({ address, model }: CoachProvider): string {
  return JSON.stringify({ address, model });
}
