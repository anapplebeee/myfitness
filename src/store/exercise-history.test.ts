import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupExercise, mergeExercises, TEMPLATES } from '../content/exercises';
import { createSessionExercise, createSet, sessionVolumeGrams } from '../domain/metrics';
import { buildExport, previewImport } from '../domain/transfer';
import { snapshotFor } from '../domain/sync';
import type { Session } from '../domain/types';
import { exerciseSlice } from './exerciseSlice';
import { cancelScheduledPersist, state } from './runtime';
import { emptyState } from './seed';

const id = 'custom-ex-archive';
const item = {
  id, name: '私人自建动作', mode: 'load_reps', group: 'legs', load: 'totalExternal',
  equipment: '私人器械', cues: ['私人要领'], mistakes: ['私人笔记'], breathing: '私人提示',
} as const;
function session(status: Session['status']): Session {
  const block = createSessionExercise('exercise', id, 0, 1, 6, 10, 90, 2500);
  block.sets = [{ ...createSet('set', 'work', 40000, 8), status: 'completed' }];
  return {
    id: 's-' + status, templateId: null, dayId: null, title: '训练', status,
    startedAt: '2026-12-10T10:00:00Z', endedAt: null, businessDate: '2026-12-10',
    restEndsAt: null, note: '', exercises: [block],
  };
}
function preview() {
  const backup = buildExport(state, state.datasetId);
  return previewImport(JSON.stringify(backup), { currentDatasetId: state.datasetId, currentState: emptyState() });
}

beforeEach(() => {
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  Object.assign(state, emptyState());
  expect(exerciseSlice.addCustomExercise({ ...item, cues: [...item.cues], mistakes: [...item.mistakes] }).ok).toBe(true);
});
afterEach(() => {
  cancelScheduledPersist();
  Object.assign(state, emptyState());
  vi.unstubAllGlobals();
});

describe('自建动作的引用完整性', () => {
  it('历史动作从库中消失且清除自由文本；保留计量定义，组数、容量和备份不损失', () => {
    state.sessions = [session('completed')];
    const before = JSON.stringify(state.sessions);
    exerciseSlice.removeCustomExercise(id);
    expect(preview().ok).toBe(true);
    expect(JSON.stringify(state.sessions)).toBe(before);
    expect(sessionVolumeGrams(state.sessions[0]!)).toBe(320000);
    expect(lookupExercise(id)).toMatchObject({ group: 'legs', name: '自定义动作', mode: 'load_reps' });
    expect(mergeExercises().some(ex => ex.id === id)).toBe(false);
    expect(JSON.stringify(snapshotFor(state))).not.toContain('私人');
    expect(exerciseSlice.updateCustomExercise(id, { name: '改名', mode: 'load_reps' }).ok).toBe(false);
  });

  it('未引用的动作直接移除', () => {
    exerciseSlice.removeCustomExercise(id);
    expect(state.customExercises).toEqual([]);
    expect(lookupExercise(id)).toBeUndefined();
  });

  it.each(['active', 'paused'] as const)('保留仍在 %s 中使用的动作', status => {
    state.sessions = [session(status)];
    expect(exerciseSlice.removeCustomExercise(id)).toContain('训练');
    expect(lookupExercise(id)?.name).toBe(item.name);
  });

  it('模板、力量目标仍引用时拒绝删除', () => {
    const copy = structuredClone(TEMPLATES[0]!);
    copy.days[0]!.exercises[0]!.exerciseId = id;
    state.customTemplates = [copy];
    expect(exerciseSlice.removeCustomExercise(id)).toContain('模板');
    state.customTemplates = [];
    state.goals = [{ kind: 'strength', exerciseId: id, targetGrams: 50000, createdAt: state.createdAt, targetDate: null }];
    expect(exerciseSlice.removeCustomExercise(id)).toContain('目标');
    expect(lookupExercise(id)?.name).toBe(item.name);
  });

  it('在练记录不能借用替换后将消失的本机动作；旧档省略定义时沿用本机库', () => {
    const incoming = { ...emptyState(), sessions: [session('active')] };
    const backup = buildExport(incoming, state.datasetId);
    const check = () => previewImport(JSON.stringify(backup), { currentDatasetId: state.datasetId, currentState: state });
    expect(check().ok).toBe(false);
    delete backup.records.customExercises;
    expect(check().ok).toBe(true);
  });

  it('旧版硬删动作的历史包可带警告恢复；相同编号的在练记录与非自建缺失引用仍然阻断', () => {
    state.customExercises = [];
    state.sessions = [session('completed')];
    expect(preview().ok).toBe(true);
    expect(preview().issues).toContainEqual(expect.objectContaining({ code: 'bad_reference', fatal: false }));
    state.sessions.push(session('active'));
    expect(preview().ok).toBe(false);
    state.sessions = [session('completed')];
    state.sessions[0]!.exercises[0]!.exerciseId = 'unknown';
    expect(preview().ok).toBe(false);
  });
});
