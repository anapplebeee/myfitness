import { describe, expect, it, vi } from 'vitest';
import { EXERCISES, EXERCISE_BY_ID, lookupExercise, TEMPLATES } from '../../content/exercises';
import type { Session, SetRecord } from '../../domain/types';
import { movement } from './poses';
import { previousEffort } from './previousEffort';

// 只模拟兼容指纹命中；不把历史样本标识或用户记录写入测试。
// Only exercise IDs, not user records, enter this coverage check.
vi.mock('../../domain/legacy-reference', () => ({ isLegacyReference: (id: string) => id === 'legacy-fixture' }));

describe('训练动作图解', () => {
  it('按 ID 覆盖所有默认模板和旧动作；不靠同名、前缀或近似器械猜测', () => {
    const planned = new Set(TEMPLATES.flatMap(t => t.days.flatMap(d => d.exercises.map(ex => ex.exerciseId))));
    expect(planned.size).toBeGreaterThanOrEqual(22);
    expect([...planned].filter(id => !movement(id))).toEqual([]);
    expect(movement('ext-barbell-squat')).toBe(movement('bb-squat'));
    for (const id of ['custom-ex-bb-bench', '卧推', 'ext-seated-leg-curl', '__proto__']) {
      expect(movement(id)).toBeUndefined();
    }
  });
  it('内置库全部有动画；只有动作相同的历史 ID 明确复用', () => {
    expect(EXERCISES.filter(ex => !ex.id.startsWith('ext-') && !movement(ex.id)).map(ex => ex.id)).toEqual([]);
    expect(movement('ext-standing-dumbbell-triceps-extension')).toBe(movement('overhead-triceps'));
    expect(movement('ext-rowing-stationary')).toBe(movement('rower'));
    expect(movement('ext-dips-triceps-version')).not.toBe(movement('dip'));
    expect(movement('ext-running-treadmill')).toBeUndefined();
  });
  it('外展、双杠、仰卧与过顶臂屈伸、走步、划船机保留各自动作特征', () => {
    const abduction = movement('hip-abduction')!, dip = movement('dip')!;
    const skull = movement('skull-crusher')!, overhead = movement('overhead-triceps')!;
    const walk = movement('incline-walk')!, rower = movement('rower')!;
    expect(abduction.at(1).leg[0][0]).toBeGreaterThan(abduction.at(0).leg[0][0]);
    expect(dip.at(0).arm[1]).toEqual(dip.at(1).arm[1]);
    expect(dip.at(1).shoulder[1]).toBeGreaterThan(dip.at(0).shoulder[1]);
    for (const demo of [skull, overhead]) {
      expect(demo.at(0).arm[0]).toEqual(demo.at(1).arm[0]);
      expect(demo.at(0).arm[1]).not.toEqual(demo.at(1).arm[1]);
    }
    expect(skull.at(0).bench).toBeDefined();
    expect(overhead.at(0).bench).toBeUndefined();
    expect(walk.at(0)).toEqual(walk.at(1));
    expect(walk.at(.25).leg[1][1]).toBeLessThan(walk.at(.25).farLeg![1][1]);
    expect(walk.at(.75).leg[1][1]).toBeGreaterThan(walk.at(.75).farLeg![1][1]);
    expect(rower.at(0).leg[1]).toEqual(rower.at(1).leg[1]);
    for (const t of [0, .25, .5, .75, 1]) {
      const pose = rower.at(t);
      const reach = Math.hypot(pose.arm[1][0] - pose.shoulder[0], pose.arm[1][1] - pose.shoulder[1]);
      if (t <= .5) expect(reach).toBeGreaterThan(57);
      if (t === 1) expect(reach).toBeLessThan(35);
      expect(pose.farArm?.[1]).toEqual(pose.arm[1]);
    }
    expect(rower.at(.65).hip).toEqual(rower.at(1).hip);
    expect(rower.at(.65).arm[1]).not.toEqual(rower.at(1).arm[1]);
  });
  it('快走时同侧手脚反向摆动，双哑铃跟随两只手而非镜像假设', () => {
    const walk = movement('incline-walk')!;
    const a = walk.at(0), b = walk.at(.5);
    expect((b.arm[1][0] - a.arm[1][0]) * (b.leg[1][0] - a.leg[1][0])).toBeLessThan(0);
    const fly = movement('rear-delt-fly')!.at(1);
    expect(fly.load).toBe('pair');
    expect(fly.farArm![1][1]).not.toBe(fly.arm[1][1]);
  });
  it('每个演示的运动范围可用，与起始姿势连续，兼顾静态支撑', () => {
    expect(EXERCISES.filter(ex => movement(ex.id)).length).toBeGreaterThanOrEqual(30);
    for (const id of EXERCISE_BY_ID.keys()) {
      const demo = movement(id);
      if (!demo) continue;
      const frames = Array.from({ length: 21 }, (_, i) => demo.at(i / 20));
      expect(new Set(frames.map(p => JSON.stringify(p))).size, id).toBe(demo.fullCycle ? 20 : 21);
      for (const pose of frames) {
        for (const [x, y] of [pose.hip, pose.shoulder, ...pose.arm, ...pose.leg,
          ...pose.farArm ?? [], ...pose.farLeg ?? [], ...(pose.cable ?? []), ...(pose.extraCables ?? []).flat()]) {
          expect(x > 0 && x < 320 && y > 0 && y < 208, id).toBe(true);
        }
      }
    }
  });
  it('卧推的脚、肩和凳不动；屈臂下放再推起。上斜和水平卧推各有姿态', () => {
    const bench = movement('bb-bench')!;
    const [top, bottom] = [bench.at(0), bench.at(1)];
    expect(top!.leg).toEqual(bottom!.leg);
    expect(top!.shoulder).toEqual(bottom!.shoulder);
    expect(top!.bench).toEqual(bottom!.bench);
    expect(top!.arm[1][1]).toBeLessThan(bottom!.arm[1][1]);
    expect(movement('incline-db')!.at(0).shoulder[1]).toBeLessThan(top!.shoulder[1]);
    expect(movement('db-bench')!.at(0).load).not.toBe(top!.load);
  });
  it('深蹲脚跟稳定；下拉动手，引体动身体，平板支撑只给呼吸提示', () => {
    const squat = movement('bb-squat')!, pull = movement('pullup')!, lat = movement('lat-pulldown')!;
    expect(squat.at(0).leg[1]).toEqual(squat.at(1).leg[1]);
    expect(squat.at(0).hip[1]).toBeLessThan(squat.at(1).hip[1]);
    expect(pull.at(0).arm[1]).toEqual(pull.at(1).arm[1]);
    expect(pull.at(0).shoulder[1]).toBeGreaterThan(pull.at(1).shoulder[1]);
    expect(lat.at(0).shoulder).toEqual(lat.at(1).shoulder);
    expect(lat.at(0).arm[1][1]).toBeLessThan(lat.at(1).arm[1][1]);
    const plank = movement('plank')!;
    expect(plank.at(1)).toEqual({ ...plank.at(0), breath: 1 });
  });
  it('保加利亚分腿蹲锁定两个不同高度的脚支点，面拉终点在面部', () => {
    const split = movement('bulgarian-split-squat')!, face = movement('face-pull')!;
    expect(split.at(0).leg[1]).toEqual(split.at(1).leg[1]);
    expect(split.at(0).farLeg?.[1]).toEqual(split.at(1).farLeg?.[1]);
    expect(split.at(1).farLeg![1][1]).toBeLessThan(split.at(1).leg[1][1]);
    expect(split.at(1).hip[1]).toBeGreaterThan(split.at(0).hip[1]);
    expect(face.at(1).cable?.[1]).toEqual(face.at(0).cable?.[1]);
    expect(face.at(1).arm[1][0]).toBeLessThan(face.at(0).arm[1][0]);
    expect(face.at(1).arm[1][1]).toBeLessThan(face.at(1).hip[1]);
    expect(face.at(1).arm).not.toEqual(movement('seated-row')!.at(1).arm);
  });
  it('哈克轨道、辅助引体固定握点，以及弓步走交替迈步都有独立几何', () => {
    const hack = movement('hack-squat')!, assisted = movement('assisted-pullup')!, walk = movement('walking-lunge')!;
    expect(hack.at(0).leg[1]).toEqual(hack.at(1).leg[1]);
    expect(hack.at(1).hip[1]).toBeGreaterThan(hack.at(0).hip[1]);
    expect(hack.at(1).bench?.[0]).not.toEqual(hack.at(0).bench?.[0]);
    expect(assisted.at(0).arm[1]).toEqual(assisted.at(1).arm[1]);
    expect(assisted.at(1).bench![0]![0][1]).toBeLessThan(assisted.at(0).bench![0]![0][1]);
    expect(assisted.at(1).bench![0]![0][1] - assisted.at(1).leg[0][1]).toBe(7);
    expect(walk.fullCycle).toBe(true);
    expect(walk.at(.32).farLeg![1][1]).toBeLessThan(walk.at(.32).leg[1][1]);
    expect(walk.at(.82).leg[1][1]).toBeLessThan(walk.at(.82).farLeg![1][1]);
    expect(walk.at(0)).toEqual(walk.at(1));
  });

  it('健腹轮跪姿保持膝盖固定、轮心等高、手臂伸展；硬拉差异不混淆', () => {
    const wheel = movement('ab-wheel')!;
    for (const t of [0, .25, .5, .75, 1]) {
      const { arm, leg, shoulder } = wheel.at(t);
      expect(leg[0]).toEqual(wheel.at(0).leg[0]);
      expect(arm[1][1]).toBe(wheel.at(0).arm[1][1]);
      expect(Math.hypot(arm[1][0] - shoulder[0], arm[1][1] - shoulder[1])).toBeCloseTo(58);
    }
    expect(movement('rdl')!.at(1).leg[0]).not.toEqual(movement('ext-barbell-deadlift')!.at(0).leg[0]);
  });
});

function history(exerciseId: string, patches: Partial<SetRecord>[]): Session {
  return {
    id: 'fixture', dayId: null, templateId: null, title: '测试', status: 'completed',
    startedAt: '2026-12-01T00:00:00Z', endedAt: '2026-12-01T01:00:00Z',
    restEndsAt: null, businessDate: '2026-12-01', note: '',
    exercises: [{ id: 'row', exerciseId, order: 0, targetSets: 3, repMin: 6, repMax: 8,
      incrementGrams: 0, restSeconds: 60, sets: patches.map((patch, index) => ({
        id: String(index), kind: 'work', status: 'completed', reps: null,
        loadGrams: null, distanceMeters: null, durationSeconds: null, rpe: null, completedAt: null, ...patch,
      })) }],
  };
}

describe('演示面板的历史摘要不改变全局指标', () => {
  it('与训练现场同样排除旧参考、自报、删除和热身；仅比较外部负荷', () => {
    const ex = lookupExercise('bb-bench');
    const session = history('bb-bench', [{ loadGrams: 80000, reps: 4, kind: 'warmup' },
      { loadGrams: 45000, reps: 6 }, { loadGrams: 35000, reps: 9 }]);
    const before = JSON.stringify(session);
    expect(previousEffort(ex, [session], 'kg')).toBe('上次最重 45 kg × 6');
    expect(JSON.stringify(session)).toBe(before);
    expect(previousEffort(ex, [{ ...session, id: 'legacy-fixture' }, { ...session, completionBasis: 'selfReported' },
      { ...session, deletedAt: '2026-12-03T00:00:00Z' }], 'kg')).toBeNull();
  });
  it('大配重不等于更强：辅助引体明确标注辅助并给出末组', () => {
    const session = history('assisted-pullup', [{ loadGrams: 40000, reps: 6 }, { loadGrams: 10000, reps: 4 }]);
    expect(previousEffort(lookupExercise('assisted-pullup'), [session], 'kg')).toBe('上次末组 辅助 10 kg × 4');
  });
  it('计时、距离、自重不冒充负荷纪录', () => {
    const timed = history('plank', [{ durationSeconds: 70 }]);
    expect(previousEffort(lookupExercise('plank'), [timed], 'kg')).toBe('上次末组 1:10');
    const row = history('rower', [{ distanceMeters: 525, durationSeconds: 122 }]);
    expect(previousEffort(lookupExercise('rower'), [row], 'kg')).toBe('上次末组 525 m · 2:02');
    const reps = history('pullup', [{ reps: 6 }]);
    expect(previousEffort(lookupExercise('pullup'), [reps], 'kg')).toBe('上次末组 6 次');
    expect(previousEffort(undefined, [reps], 'kg')).toBeNull();
  });
});
