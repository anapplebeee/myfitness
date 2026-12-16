import { stableHash } from './transfer';

/**
 * 旧版曾附带两条固定的参考场次。仅在计算教练摘要时按兼容指纹排除，
 * 不改写存档，也不把同前缀的自建记录当成示例。指纹只作匹配，不用于认证。
 */
const previousSamples = new Set(['6fa522febd3003cd-18', 'bb18b4e6f12809b2-18']);

export function isLegacyReference(id: string): boolean {
  return /^s_ref_\d{4}-\d{2}-\d{2}_[ac]-lower$/.test(id) && previousSamples.has(stableHash(id));
}
