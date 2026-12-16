import { describe, expect, it } from 'vitest';
import { draftGrams, loadDraft, parseSetDraft, type DraftSet } from './liveDraft';

const draft: DraftSet = { load: '2,5', reps: '8', distance: '1500', duration: '60' };

describe('现场组录入', () => {
  it('切到 lb 时只舍入显示值，保存或切回 kg 仍是相同克数', () => {
    const lb = { ...draft, ...loadDraft(17250, 'lb') };
    expect(lb.load).toBe('38');
    expect(parseSetDraft(lb, 'load_reps', 'lb')).toMatchObject({ loadGrams: 17250, reps: 8 });
    expect(loadDraft(draftGrams(lb, 'lb')!, 'kg').load).toBe('17.25');
  });

  it('允许小数逗号、零重量，不把非法输入的一部分当成完整数据', () => {
    expect(parseSetDraft(draft, 'load_reps', 'kg')).toMatchObject({ loadGrams: 2500 });
    expect(parseSetDraft({ ...draft, load: '0' }, 'load_reps', 'kg')).toMatchObject({ loadGrams: 0 });
    for (const load of ['', '2.1.5', '4x', '-5', 'NaN', '1e3']) {
      expect(parseSetDraft({ ...draft, load }, 'load_reps', 'kg')).toBeNull();
    }
    for (const reps of ['8.5', '8次', '0', '-1', '9007199254740992']) {
      expect(parseSetDraft({ ...draft, reps }, 'reps', 'kg')).toBeNull();
    }
  });

  it('计时与距离不套用负重模式，拒绝无效距离和时长', () => {
    expect(parseSetDraft(draft, 'duration', 'kg')).toEqual({ durationSeconds: 60, rpe: null });
    expect(parseSetDraft(draft, 'distance_duration', 'kg')).toEqual({ durationSeconds: 60, distanceMeters: 1500, rpe: null });
    expect(parseSetDraft({ ...draft, duration: '0' }, 'duration', 'kg')).toBeNull();
    expect(parseSetDraft({ ...draft, distance: '0.1' }, 'distance_duration', 'kg')).toBeNull();
  });
});
