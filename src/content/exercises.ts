import type { LoadConvention, MuscleGroup, TrackingMode } from '../domain/types';
import type { Exercise, Template } from './types';
import { EXERCISE_PACKS, packExercisesToLibrary } from './packs';

export type { Exercise, Template } from './types';

export const MUSCLES: Array<{ id: MuscleGroup; label: string; short: string }> = [
  { id: 'chest', label: '胸部', short: '胸' },
  { id: 'back', label: '背部', short: '背' },
  { id: 'legs', label: '腿部', short: '腿' },
  { id: 'glutes', label: '臀部', short: '臀' },
  { id: 'shoulders', label: '肩部', short: '肩' },
  { id: 'arms', label: '手臂', short: '臂' },
  { id: 'core', label: '核心', short: '核' },
  { id: 'cardio', label: '有氧', short: '氧' },
];

interface ExerciseOptions {
  mode?: TrackingMode;
  load?: LoadConvention;
  implementCount?: number;
  mistakes?: string[];
  breathing?: string;
  alias?: string[];
  secondaryGroups?: MuscleGroup[];
}

const e = (
  id: string,
  name: string,
  group: MuscleGroup,
  equipment: string,
  cues: string[],
  alternatives: string[] = [],
  options: ExerciseOptions = {},
): Exercise => ({
  id,
  name,
  group,
  equipment,
  mode: options.mode ?? 'load_reps',
  load: options.load ?? 'totalExternal',
  ...(options.implementCount ? { implementCount: options.implementCount } : {}),
  ...(options.alias ? { alias: options.alias } : {}),
  ...(options.secondaryGroups?.length ? { secondaryGroups: options.secondaryGroups } : {}),
  cues,
  ...(options.mistakes ? { mistakes: options.mistakes } : {}),
  ...(options.breathing ? { breathing: options.breathing } : {}),
  alternatives,
});

const BUILTIN_EXERCISES: Exercise[] = [
  e('bb-squat', '杠铃深蹲', 'legs', '杠铃', ['脚掌三点着地', '下蹲至大腿平行', '核心持续收紧'], ['goblet-squat', 'leg-press']),
  e('goblet-squat', '高脚杯深蹲', 'legs', '哑铃',
    ['杯子状握住哑铃贴近胸前，肘尽量朝下', '脚约与肩同宽或略宽，下蹲时膝盖沿脚尖方向走、脚跟不离地', '背保持中立，蹲到大腿约平行或自己可控的深度'],
    ['bb-squat', 'leg-press'],
    { mistakes: ['腰塌', '膝内扣', '身体过度前倾', '用惯性甩起'], breathing: '下蹲吸气、起来呼气' }),
  e('leg-press', '腿举', 'legs', '器械', ['腰背贴紧靠垫', '不要锁死膝盖'], ['bb-squat']),
  e('rdl', '罗马尼亚硬拉', 'legs', '杠铃', ['髋后移', '背部中立', '杠贴腿'], ['db-rdl', 'hip-thrust']),
  e('db-rdl', '哑铃罗马尼亚硬拉', 'legs', '哑铃',
    ['微屈膝后保持膝角基本不变，髋主导向后坐', '杠铃或哑铃贴腿下滑，背中立，肩背收住', '在腘绳肌拉感到位处停，再髋伸回站立'],
    ['rdl'],
    { alias: ['哑铃硬拉'], mistakes: ['膝盖明显屈曲变成深蹲', '腰圆', '重量远离身体', '用背拉起'], breathing: '下放吸气、站起呼气' }),
  e('leg-curl', '腿弯举', 'legs', '器械',
    ['髋贴垫、活动只发生在膝关节', '脚背钩住，到顶时控制下放', '腰不要借力离开垫面'],
    [],
    { mistakes: ['重量过大甩起', '髋离开垫', '动作幅度过短'], breathing: '收缩呼气、下放吸气' }),
  e('leg-extension', '腿屈伸', 'legs', '器械', ['顶点停顿', '避免弹震'], []),
  e('calf-raise', '站姿提踵', 'legs', '器械', ['全幅度', '顶点收缩一秒'], ['bw-calf-raise']),
  e('bw-calf-raise', '自重提踵', 'legs', '自重',
    ['前脚掌发力，最高点停一下', '下放时脚跟有控制地低于台阶（若在台阶上）', '膝保持微锁但不反张'],
    ['calf-raise'],
    { mode: 'reps', load: 'bodyweight', mistakes: ['晃动借力', '幅度只有一半', '速度过快'], breathing: '起身呼气、下落吸气' }),
  e('bulgarian-split-squat', '保加利亚分腿蹲', 'legs', '哑铃',
    ['后脚放高处，前脚踩稳', '躯干略前倾但背直，重心在前腿', '前膝沿脚尖方向下降，后膝向地，前脚掌不离地'],
    ['goblet-squat', 'ext-dumbbell-lunges'],
    { mistakes: ['前膝内扣', '重心掉到后腿', '步距过短或过长导致站不稳', '耸肩'], breathing: '下放吸气、推起呼气' }),
  e('hack-squat', '哈克深蹲', 'legs', '器械', [], ['leg-press', 'goblet-squat']),
  e('walking-lunge', '弓步走', 'legs', '哑铃', [], ['ext-dumbbell-lunges', 'bulgarian-split-squat']),
  e('assisted-pullup', '辅助引体向上', 'back', '器械', [], ['pullup', 'lat-pulldown'], { load: 'assistance' }),

  e('hip-thrust', '杠铃臀推', 'glutes', '杠铃', ['下巴微收', '顶峰夹臀'], ['glute-bridge']),
  e('glute-bridge', '臀桥', 'glutes', '自重', ['脚跟发力', '肋骨下沉'], ['hip-thrust']),
  e('hip-abduction', '坐姿外展', 'glutes', '器械', ['控制回位', '不要借力'], []),

  e('bb-bench', '杠铃卧推', 'chest', '杠铃', ['肩胛后缩下沉', '杠落至胸线', '手腕中立'], ['db-bench', 'pushup']),
  e('db-bench', '哑铃卧推', 'chest', '哑铃', ['下放到肘略低于肩', '双脚踩实'], ['bb-bench', 'pushup']),
  e('incline-db', '上斜哑铃卧推', 'chest', '哑铃', ['30 度上斜', '推到锁骨上方'], ['bb-bench']),
  e('cable-fly', '绳索夹胸', 'chest', '器械', ['肘微屈固定', '顶峰挤压'], ['pushup']),
  e('pushup', '俯卧撑', 'chest', '自重', ['身体成一条线', '肘约 45 度'], ['db-bench'], { mode: 'reps', load: 'bodyweight' }),
  e('dip', '双杠臂屈伸', 'chest', '自重', ['肩不要耸', '下放到舒适深度'], ['pushup'], { mode: 'reps', load: 'bodyweight' }),

  e('pullup', '引体向上', 'back', '自重', ['先沉肩', '胸口靠近横杆'], ['lat-pulldown'], { mode: 'reps', load: 'bodyweight' }),
  e('lat-pulldown', '高位下拉', 'back', '器械', ['肘向下向后', '不要后仰过多'], ['pullup']),
  e('bb-row', '杠铃划船', 'back', '杠铃', ['髋铰链', '拉到下腹'], ['db-row']),
  e('db-row', '单臂哑铃划船', 'back', '哑铃', ['躯干稳定', '肘贴身体'], ['bb-row']),
  e('seated-row', '坐姿划船', 'back', '器械', ['肩胛后缩', '不要用腰甩'], ['cable-row']),
  e('cable-row', '绳索划船', 'back', '器械', ['核心稳定', '慢速回位'], ['seated-row']),
  e('face-pull', '面拉', 'back', '器械', ['拉向面部', '外旋收尾'], []),
  e('shrug', '耸肩', 'back', '哑铃', ['直上直下', '顶点停顿'], []),

  e('ohp', '站姿推举', 'shoulders', '杠铃', ['核心收紧', '杠过头顶'], ['db-shoulder-press']),
  e('db-shoulder-press', '哑铃肩推', 'shoulders', '哑铃', ['不要塌腰', '控制下放'], ['ohp']),
  e('lateral-raise', '侧平举', 'shoulders', '哑铃', ['小指略高', '不要耸肩'], ['cable-lateral']),
  e('cable-lateral', '绳索侧平举', 'shoulders', '器械', ['持续张力', '慢速'], ['lateral-raise']),
  e('rear-delt-fly', '俯身飞鸟', 'shoulders', '哑铃', ['肘微屈', '肩胛不夹紧'], []),

  e('bb-curl', '杠铃弯举', 'arms', '杠铃', ['肘固定', '不借力'], ['db-curl']),
  e('db-curl', '哑铃弯举', 'arms', '哑铃', ['顶点挤压', '慢速离心'], ['bb-curl']),
  e('hammer-curl', '锤式弯举', 'arms', '哑铃', ['掌心相对', '控制下放'], []),
  e('triceps-pushdown', '绳索下压', 'arms', '器械', ['肘贴身', '底部伸展'], ['skull-crusher']),
  e('skull-crusher', '仰卧臂屈伸', 'arms', '杠铃', ['上臂固定', '控制下放'], ['triceps-pushdown']),
  e('overhead-triceps', '过顶臂屈伸', 'arms', '哑铃', ['肘朝前', '全幅度'], []),

  e('plank', '平板支撑', 'core', '自重',
    ['肘在肩下，身体一条直线', '收腹、臀不要塌或过高', '头颈中立'],
    [],
    { mode: 'duration', mistakes: ['塌腰', '耸肩', '屁股抬太高', '憋气'], breathing: '全程均匀呼吸' }),
  e('hanging-leg-raise', '悬垂举腿', 'core', '自重', ['控制摆动', '骨盆后倾'], [], { mode: 'reps', load: 'bodyweight' }),
  e('cable-crunch', '绳索卷腹', 'core', '器械', ['脊柱屈曲', '不要用手拉'], []),
  e('ab-wheel', '健腹轮', 'core', '自重', ['核心收紧', '不要塌腰'], [], { mode: 'reps', load: 'bodyweight' }),

  e('incline-walk', '坡度快走', 'cardio', '跑步机', ['保持心率区间', '不要扶扶手'], [], { mode: 'distance_duration' }),
  e('rower', '划船机', 'cardio', '器械', ['腿-核心-手', '节奏稳定'], [], { mode: 'distance_duration' }),
];

/*
 * 内置动作 + 内容包动作。
 *
 * 去重规则：
 * - ID 相同 → 内置优先
 * - **名称相同 → 内置优先**（扩展包里有 24 个与内置同名的动作，
 *   其中 20 个连器械/肌群/模式都一致。不去重的话动作库会出现两个
 *   "杠铃深蹲"，而训练记录按 id 存储，历史最佳和肌群统计会被拆成两半。）
 *
 * 被去重掉的动作**仍然保留在查找表里**：老记录可能用了 ext- 前缀的 id，
 * 直接删掉会让那些历史动作名显示成"自定义动作"。
 */
const builtinNames = new Set(BUILTIN_EXERCISES.map((e) => e.name));
const shadowed: Exercise[] = [];


const COMPOUND_SECONDARIES: Record<string, MuscleGroup[]> = {
  'bb-squat': ['glutes', 'core'],
  'goblet-squat': ['glutes', 'core'],
  'leg-press': ['glutes'],
  'rdl': ['glutes', 'back'],
  'db-rdl': ['glutes', 'back'],
  'hip-thrust': ['legs'],
  'bb-bench': ['shoulders', 'arms'],
  'db-bench': ['shoulders', 'arms'],
  'incline-db': ['shoulders', 'arms'],
  'pushup': ['shoulders', 'arms', 'core'],
  'dip': ['arms', 'shoulders'],
  'pullup': ['arms'],
  'lat-pulldown': ['arms'],
  'bb-row': ['arms', 'core'],
  'db-row': ['arms'],
  'seated-row': ['arms'],
  'cable-row': ['arms'],
  'ohp': ['arms', 'core'],
  'db-shoulder-press': ['arms'],
};
for (const ex of BUILTIN_EXERCISES) {
  if (!ex.secondaryGroups && COMPOUND_SECONDARIES[ex.id]) {
    ex.secondaryGroups = COMPOUND_SECONDARIES[ex.id];
  }
}

export const EXERCISES: Exercise[] = (() => {
  const builtinIds = new Set(BUILTIN_EXERCISES.map((e) => e.id));
  const fromPacks = packExercisesToLibrary(EXERCISE_PACKS).filter((e) => {
    if (builtinIds.has(e.id)) return false;
    if (builtinNames.has(e.name)) {
      shadowed.push(e);
      return false;
    }
    return true;
  });
  return [...BUILTIN_EXERCISES, ...fromPacks];
})();

/** 查表要包含被去重的影子条目，否则老记录的动作名会退化成"自定义动作"。 */
export const EXERCISE_BY_ID = new Map(
  [...EXERCISES, ...shadowed].map((x) => [x.id, x] as const),
);

// 课表里的「传统硬拉」对应扩展包杠铃硬拉，补别名方便搜索，不改上游名称。
{
  const conventional = EXERCISE_BY_ID.get('ext-barbell-deadlift');
  if (conventional && !(conventional.alias ?? []).includes('传统硬拉')) {
    conventional.alias = [...(conventional.alias ?? []), '传统硬拉'];
  }
}

/**
 * 当前会话里的自定义动作。由 store 在读写时同步到这里，
 * 这样 metrics / 名称查找不必把 catalog 传遍每一个纯函数。
 * 内置 ID 永远优先，避免自定义条目撞号后把库里的动作盖掉。
 */
let customExercises: readonly Exercise[] = [];

export function syncCustomExercises(list: readonly Exercise[] | undefined): void {
  customExercises = list ?? [];
}

export function lookupExercise(id: string, custom: readonly Exercise[] = customExercises): Exercise | undefined {
  const builtin = EXERCISE_BY_ID.get(id);
  if (builtin) return builtin;
  return custom.find((e) => e.id === id);
}

/** 自定义动作排在前面，与内置 ID 冲突的条目不会进入列表。 */
export function mergeExercises(custom: readonly Exercise[] = customExercises): Exercise[] {
  const extras = custom.filter((e) => !e.historyOnly && !EXERCISE_BY_ID.has(e.id));
  return [...extras, ...EXERCISES];
}

export function exerciseName(id: string, custom?: readonly Exercise[]): string {
  return lookupExercise(id, custom ?? customExercises)?.name ?? '自定义动作';
}

export function exerciseGroup(id: string, custom?: readonly Exercise[]): MuscleGroup {
  return lookupExercise(id, custom ?? customExercises)?.group ?? 'core';
}

const pe = (exerciseId: string, sets: number, repMin: number, repMax: number, restSeconds: number, incrementGrams = 2500) => ({
  exerciseId,
  sets,
  repMin,
  repMax,
  restSeconds,
  incrementGrams,
});

export const TEMPLATES: Template[] = [
  {
    id: 'full-2',
    title: '全身基础 · 每周 2 次',
    subtitle: '每次覆盖全身大肌群，适合刚开始规律训练的人',
    daysPerWeek: 2,
    level: 'beginner',
    equipment: 'gym',
    version: 1,
    progression: '全部工作组达到上限次数后，下次加 2.5kg；连续两次达不到下限则保持重量',
    days: [
      {
        id: 'full-2-a',
        title: '全身 A',
        slot: 0,
        exercises: [pe('bb-squat', 3, 6, 8, 150), pe('bb-bench', 3, 6, 8, 120), pe('bb-row', 3, 8, 10, 120), pe('plank', 3, 30, 45, 60)],
      },
      {
        id: 'full-2-b',
        title: '全身 B',
        slot: 1,
        exercises: [pe('rdl', 3, 6, 8, 150), pe('db-shoulder-press', 3, 8, 10, 120), pe('lat-pulldown', 3, 8, 10, 120), pe('calf-raise', 3, 12, 15, 60)],
      },
    ],
  },
  {
    id: 'full-3',
    title: '全身进阶 · 每周 3 次',
    subtitle: '推、拉、腿交替，训练频率与恢复的平衡点',
    daysPerWeek: 3,
    level: 'beginner',
    equipment: 'gym',
    version: 1,
    progression: '达到上限次数加 2.5kg；停滞两周减 10% 重量重新累积',
    days: [
      {
        id: 'full-3-a',
        title: '全身 A · 蹲主导',
        slot: 0,
        exercises: [pe('bb-squat', 4, 5, 8, 180), pe('bb-bench', 4, 6, 8, 150), pe('bb-row', 3, 8, 10, 120), pe('lateral-raise', 3, 12, 15, 60)],
      },
      {
        id: 'full-3-b',
        title: '全身 B · 髋主导',
        slot: 1,
        exercises: [pe('rdl', 4, 6, 8, 180), pe('ohp', 4, 6, 8, 150), pe('lat-pulldown', 3, 8, 12, 120), pe('hanging-leg-raise', 3, 8, 12, 60)],
      },
      {
        id: 'full-3-c',
        title: '全身 C · 混合',
        slot: 2,
        exercises: [pe('leg-press', 4, 10, 12, 150), pe('incline-db', 4, 8, 10, 120), pe('seated-row', 4, 8, 12, 120), pe('triceps-pushdown', 3, 10, 15, 60)],
      },
    ],
  },
  {
    id: 'upper-lower-4',
    title: '上下肢四分化 · 每周 4 次',
    subtitle: '上肢 / 下肢各两次，适合已有训练习惯的人',
    daysPerWeek: 4,
    level: 'intermediate',
    equipment: 'gym',
    version: 1,
    progression: '主项 5–8 次区间，达到上限加 2.5kg；辅助动作达到上限加最小配重',
    days: [
      {
        id: 'ul-upper-1',
        title: '上肢 A · 水平推拉',
        slot: 0,
        exercises: [pe('bb-bench', 4, 5, 8, 180), pe('bb-row', 4, 6, 8, 150), pe('incline-db', 3, 8, 10, 120), pe('lat-pulldown', 3, 8, 12, 90), pe('triceps-pushdown', 3, 10, 15, 60)],
      },
      {
        id: 'ul-lower-1',
        title: '下肢 A · 蹲主导',
        slot: 1,
        exercises: [pe('bb-squat', 5, 5, 6, 180), pe('rdl', 3, 8, 10, 150), pe('leg-curl', 3, 10, 12, 90), pe('calf-raise', 4, 12, 15, 60)],
      },
      {
        id: 'ul-upper-2',
        title: '上肢 B · 垂直推拉',
        slot: 2,
        exercises: [pe('ohp', 4, 5, 8, 150), pe('pullup', 4, 6, 10, 150), pe('db-shoulder-press', 3, 8, 10, 120), pe('db-row', 3, 10, 12, 90), pe('bb-curl', 3, 10, 12, 60)],
      },
      {
        id: 'ul-lower-2',
        title: '下肢 B · 髋主导',
        slot: 3,
        exercises: [pe('hip-thrust', 4, 8, 10, 150), pe('leg-press', 4, 10, 12, 150), pe('leg-extension', 3, 12, 15, 90), pe('ab-wheel', 3, 8, 12, 60)],
      },
    ],
  },
];

export const TEMPLATE_BY_ID = new Map(TEMPLATES.map((t) => [t.id, t]));





/**
 * 训练现场「换」：最多给出 limit 个同肌群、同跟踪模式的替代动作。
 *
 * 优先用动作自带的 alternatives（仍须同肌群同模式，且出现在可见库里），
 * 不足再从 EXERCISES 里按原顺序补齐。不建议本场已有的动作，也不用被去重的影子 id。
 */
export function suggestedAlternatives(
  exerciseId: string,
  excludeIds: Iterable<string> = [],
  limit = 3,
): Exercise[] {
  if (limit <= 0) return [];
  const current = EXERCISE_BY_ID.get(exerciseId);
  if (!current) return [];
  const excluded = new Set(excludeIds);
  excluded.add(exerciseId);
  const visible = new Map(EXERCISES.map((e) => [e.id, e] as const));
  const matches = (e: Exercise): boolean =>
    e.group === current.group && e.mode === current.mode && !excluded.has(e.id);

  const out: Exercise[] = [];
  const seen = new Set<string>();
  for (const id of current.alternatives ?? []) {
    const candidate = visible.get(id);
    if (!candidate || !matches(candidate) || seen.has(candidate.id)) continue;
    out.push(candidate);
    seen.add(candidate.id);
    if (out.length >= limit) return out;
  }
  for (const candidate of EXERCISES) {
    if (!matches(candidate) || seen.has(candidate.id)) continue;
    out.push(candidate);
    seen.add(candidate.id);
    if (out.length >= limit) return out;
  }
  return out;
}
