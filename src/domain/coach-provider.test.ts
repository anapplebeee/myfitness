import { describe, expect, it } from 'vitest';
import { previewCoachProvider, readCoachProvider, serializeCoachProvider } from './coach-provider';

const model = 'team/coach-v2:latest';
const profile = { address: 'https://example.com:8443/api/v1', model };

describe('教练模型的离线配置预览', () => {
  it('保留版本、端口与路径，完整接口不重复拼接', () => {
    const endpoint = profile.address + '/chat/completions';
    expect(previewCoachProvider('  https://EXAMPLE.COM:8443/api/v1/ ', ' ' + model + ' ')).toEqual({
      ok: true, profile, endpoint,
    });
    expect(previewCoachProvider(endpoint + '/', model)).toEqual({
      ok: true, profile: { address: endpoint, model }, endpoint,
    });
    expect(previewCoachProvider('https://example.com', model)).toMatchObject({
      ok: true, endpoint: 'https://example.com/chat/completions',
    });
  });

  it.each([
    '', 'http://example.com', 'https://localhost', 'https://a.local', 'https://127.0.0.1',
    'https://0x7f000001', 'https://[::1]', 'https://u:p@example.com', 'https://example.com:0',
    'https://example.com:123456', 'https://example.com?token=no', 'https://example.com#',
    'https://example.com/foo\\bar', 'https://example.com/foo/../v1', 'https://example.com/%2e%2e/v1',
    'https://example.com/\nv1', 'https://example.com//v1', 'https://example.com/v1/responses',
    'https://example.com/chat/completions/foo', 'https://example.com/sk-FIXTURE',
    'https://example.com/' + 'a'.repeat(512),
  ])('拒绝地址 %s', address => {
    expect(previewCoachProvider(address, model)).toMatchObject({ ok: false, field: 'address' });
  });

  it.each(['', 'sk-FAKE', 'https://example.com', 'model\n1', 'x'.repeat(129)])('拒绝无效模型 %s', id => {
    expect(previewCoachProvider(profile.address, id)).toMatchObject({ ok: false, field: 'model' });
  });

  it('独立的设备偏好不读取或写入其他字段，不信任损坏的缓存', () => {
    const extra = { ...profile, key: 'SYNTHETIC-ONLY', connected: true };
    expect(serializeCoachProvider(extra)).toEqual(JSON.stringify(profile));
    expect(readCoachProvider(JSON.stringify(extra))).toEqual(profile);
    for (const raw of [null, 'null', '{}', '{', '[]', '{"address":1}', '{"address":"http://invalid","model":"test"}']) {
      expect(readCoachProvider(raw)).toBeNull();
    }
  });
});
