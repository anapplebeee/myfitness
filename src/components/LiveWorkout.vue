<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { ExerciseWorkAction } from '../store/sessionSlice';
import { store } from '../store/appStore';
import LiveRestBar from './LiveRestBar.vue';
import LiveExerciseRail from './LiveExerciseRail.vue';
import LiveSetTable from './LiveSetTable.vue';
import { draftFromSet, draftGrams, loadDraft, parseSetDraft, type DraftSet } from './liveDraft';
import { workoutCursor } from './workoutCursor';
import { exerciseName, lookupExercise, mergeExercises, MUSCLES, suggestedAlternatives } from '../content/exercises';
import CustomExerciseSheet from './CustomExerciseSheet.vue';
import type { Exercise } from '../content/types';
import { formatLoad, formatRest, formatDuration, formatVolume, shortDate } from '../domain/units';
import { formatPlates, solvePlates } from '../domain/plates';
import { hasSessionRecords, lastExerciseSets } from '../domain/metrics';
import { evaluatePersonalRecord, formatPersonalRecordToast } from '../domain/personal-record';
import { completionSummary, shouldDefaultCredit } from '../domain/completion';
import { exerciseLoadGuidance, guidanceHistory } from '../domain/load-guidance';
import { sessionTargetHint } from '../domain/session-target';
import { cueSummaryLine, formCuesOf, hasStructuredCues } from '../domain/exercise-cues';
import { useRestTimer } from '../composables/useRestTimer';
import { armRestNotification, disarmRestNotification, ensureRestNotifyPermission } from '../composables/useRestNotification';
import { useLoadUnit } from '../composables/useLoadUnit';
import { useToast } from '../composables/useToast';
import ExerciseDemo from './ExerciseDemo.vue';
import ExerciseSheet from './ExerciseSheet.vue';
import { movement } from './movement/poses';
import MotionPlayer from './movement/MotionPlayer.vue';
import { setSummary, validateSetForExercise, workSetDefaults } from '../domain/tracking';
import { diffSessions, previousComparableSession, summarizeSession } from '../domain/goals';
import type { SetRecord } from '../domain/types';
import {
  canToggleSuperset,
  isInSuperset,
  nextExerciseIndexAfterSet,
  restSecondsAfterSet,
  shouldStartRestAfterSet,
  supersetHint,
} from '../domain/supersets';
import { setImmersive } from '../composables/useImmersive';
import { mondayOf } from '../domain/plan';
import { defaultPlanExercise } from '../domain/template';
import { computeWeek } from '../domain/week';
import { useBackLayer, useSheetBack } from '../composables/useBackLayer';

const props = defineProps<{ sessionId: string; today: string }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'finished'): void }>();

const { push } = useToast();

// 返回键/边缘返回：先关本场录制（会话保持未结束，可继续），
// 而不是把用户带回别的页面、让他以为训练丢了。
useBackLayer(() => { if (!saving.value) emit('close'); });

onMounted(() => {
  setImmersive(true);
  /*
   * 恢复休息计时：离开训练页时倒计时原本直接丢失（组件内 state），
   * 训练中切出去看一眼再回来节奏就断了。按 session.restEndsAt 接着走。
   */
  const endsAt = session.value?.restEndsAt;
  if (endsAt) {
    const ms = new Date(endsAt).getTime();
    if (Number.isFinite(ms) && ms > Date.now()) {
      rest.restore(ms);
      void armRestNotification(ms);
    }
  }
});
onBeforeUnmount(() => {
  setImmersive(false);
  if (elapsedTimer !== null) {
    window.clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
  // 离开训练现场时清掉待触发的休息通知，避免"已经不在练了还弹"
  void disarmRestNotification();
});
const session = computed(() => store.findSession(props.sessionId));
const rest = useRestTimer();

/*
 * 重量单位偏好是全局单例（localStorage 持久化）。
 * 原来这里是局部 ref 且默认 kg：用 lb 的人每开一场都要重切一次，
 * 详情页又永远按 kg 显示，同一组数据两处对不上。
 */
const { unit, setUnit } = useLoadUnit();

function playRestChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    osc.onended = () => { void ctx.close(); };
  } catch {
    /* 静默降级：浏览器限制自动播放音频时不报错 */
  }
}

// 休息走完时震动并提示音，并把会话里的结束时间清掉（通知由 useRestNotification 负责）
watch(rest.finished, (done) => {
  if (!done) return;
  syncRestPersist();
  navigator.vibrate?.([180, 80, 180]);
  playRestChime();
});
const cursor = computed(() => session.value && workoutCursor(session.value));
const activeExIndex = ref(cursor.value?.index ?? 0);
const panel = ref<HTMLElement>();
function chooseExercise(index: number): void {
  activeExIndex.value = index;
  panel.value?.scrollIntoView({ block: 'nearest' });
}
const showPicker = ref(false);
const finishing = ref(false);
const finishNote = ref('');
const confirmDiscard = ref(false);
const emptyFinish = ref(false);
const moreOpen = ref(false);
const creditChoice = ref<string>('');
const creditConfirmed = ref(false);
const elapsed = ref(
  session.value ? Math.max(0, (Date.now() - new Date(session.value.startedAt).getTime()) / 1000) : 0,
);
/** 动作演示面板：非空时显示 */
const demoId = ref<string | null>(null);
const saving = ref(false);

// 总结面板与动作面板也要能被返回键关掉，而不是直接退出录制
useSheetBack(finishing, () => { finishing.value = false; });

useSheetBack(moreOpen, () => { moreOpen.value = false; });
/*
 * 训练计时：每秒刷新已用时长。
 *
 * 必须在 onBeforeUnmount 里 clearInterval——原来没有清理，
 * 每次进出训练界面就多一个每秒执行的定时器，且闭包持有 session。
 * 在低端安卓上表现为训练越久越卡、电量异常。
 */
let elapsedTimer: number | null = null;
elapsedTimer = window.setInterval(() => {
  const s = session.value;
  if (s) elapsed.value = Math.max(0, (Date.now() - new Date(s.startedAt).getTime()) / 1000);
}, 1000);

const activeExercise = computed(() => session.value?.exercises[activeExIndex.value] ?? null);

/* ---------- 训练现场的即时反馈 ---------- */

/**
 * 保存状态必须一直可见。
 *
 * 健身房里最怕"记了半天没存上"：出错时不能只在控制台里，
 * 用户需要立刻知道并去导出备份。
 */
const saveState = computed(() => {
  if (store.saveError.value) return { text: '保存失败', cls: 'chip--clay' };
  if (!store.savedAt.value) return { text: '未保存', cls: '' };
  const t = new Date(store.savedAt.value);
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  return { text: `已保存 ${hh}:${mm}`, cls: 'chip--success' };
});

/** 已完成 / 跳过 / 未记录：只数工作组，热身组单独用行标记，不混进完成度。 */
const setCounts = computed(() => {
  const sets = (activeExercise.value?.sets ?? []).filter((s) => s.kind !== 'warmup');
  return {
    done: sets.filter((s) => s.status === 'completed').length,
    skipped: sets.filter((s) => s.status === 'skipped').length,
    pending: sets.filter((s) => s.status === 'planned').length,
  };
});

/** 上次同动作的工作组（按顺序），逐组提示与建议都用它。 */
const lastWorkSets = computed(() =>
  activeExercise.value
    ? lastExerciseSets(guidanceHistory(store.state.sessions), activeExercise.value.exerciseId, props.sessionId)
    : [],
);

/** 下次重量建议；样本不足返回 null，只展示记录、不硬给结论。辅助配重不加重量。 */
const loadSuggestion = computed(() => {
  const ex = activeExercise.value;
  return ex ? exerciseLoadGuidance(ex, lastWorkSets.value) : null;
});

const planExercise = computed(() => {
  const current = session.value;
  const ex = activeExercise.value;
  if (!current?.templateId || !current.dayId || !ex) return null;
  const day = store.templateById(current.templateId)?.days.find((d) => d.id === current.dayId);
  // 换动作会改变 order；同一天可能有多个卧推段，按本动作出现的次序核对计划。
  const same = (item: { exerciseId: string }) => item.exerciseId === ex.exerciseId;
  const ordinal = current.exercises.slice(0, activeExIndex.value).filter(same).length;
  return day?.exercises.filter(same)[ordinal] ?? null;
});

const activeDef = computed(() => (activeExercise.value ? lookupExercise(activeExercise.value.exerciseId) : undefined));
const cueLine = computed(() => cueSummaryLine(activeDef.value, 2));
const cueMistakes = computed(() => activeDef.value?.mistakes ?? []);
const cueBreathing = computed(() => activeDef.value?.breathing?.trim() ?? '');
const showCuePanel = computed(() => hasStructuredCues(activeDef.value));
const cuesOpen = ref(false);
watch(() => activeExercise.value?.exerciseId, () => { cuesOpen.value = false; });

/** 首组工作重量：优先用用户刚输入的草稿，其次用已保存值。 */
const firstWorkLoad = computed(() => {
  const ex = activeExercise.value;
  if (!ex) return 0;
  const first = ex.sets.find((s) => s.kind !== 'warmup');
  if (!first) return 0;
  return draftGrams(draftFor(ex.exerciseId, first), unit.value) ?? 0;
});

const warmupSets = computed(() => (activeExercise.value?.sets ?? []).filter((s) => s.kind === 'warmup'));
const warmupEditable = computed(() => warmupSets.value.every((s) => s.status === 'planned'));

/** 历史只取当前待录行的同序数据；次数、距离与计时同样有可比记录。 */
const previousHint = computed(() => {
  const def = activeDef.value;
  const history = lastWorkSets.value;
  if (!def || !history.length) return '暂无上次记录';
  const index = activeExercise.value?.sets.filter((s) => s.kind !== 'warmup').findIndex((s) => s.status === 'planned') ?? -1;
  const matched = index >= 0 ? history[index] : null;
  return `${matched ? '上次第 ' + String(index + 1) + ' 组' : '上次末组'} · ${setSummary(def, matched ?? history[history.length - 1]!, unit.value)}`;
});

/** 工作重量改过、且热身还没开始 → 提示可以按新重量更新。 */
const workLoadEdited = computed(() => {
  const ex = activeExercise.value;
  if (!ex || !warmupSets.value.length) return false;
  const first = ex.sets.find((s) => s.kind !== 'warmup');
  if (!first || first.loadGrams === null) return false;
  return Math.abs(firstWorkLoad.value - first.loadGrams) > 1;
});

function applySuggestion(): void {
  const ex = activeExercise.value;
  const s = loadSuggestion.value;
  if (!ex || !s) return;
  for (const set of ex.sets) {
    if (set.kind !== 'warmup' && set.status === 'planned') {
      updateDraft(ex.exerciseId, set.id, loadDraft(s.grams, unit.value));
    }
  }
  push(`已填入建议重量 ${formatLoad(s.grams, unit.value)}`, 'success');
}

function refreshWarmups(): void {
  const ex = activeExercise.value;
  if (!ex) return;
  const grams = firstWorkLoad.value;
  if (grams <= 0) {
    push('先填第一组的工作重量，再生成热身', 'error');
    return;
  }
  const error = store.replaceWarmups(props.sessionId, ex.exerciseId, grams, ex.id);
  if (error) {
    push(error, 'error');
    return;
  }
  push('热身组已按当前工作重量更新', 'success');
}

/** RPE 选填：只在已完成的组上填，不打断记录流程。 */
function setRpe(set: SetRecord, value: number | null): void {
  const ex = activeExercise.value;
  if (!ex) return;
  const error = store.editSet(props.sessionId, ex.exerciseId, set.id, { rpe: value });
  if (error) push(error, 'error');
}

const drafts = ref<Record<string, DraftSet>>({});

function draftKey(exId: string, setId: string): string {
  return `${exId}:${setId}`;
}

function draftFor(exId: string, set: SetRecord): DraftSet {
  const key = draftKey(exId, set.id);
  if (drafts.value[key]) return drafts.value[key]!;
  const ex = activeExercise.value;
  if (!ex || ex.exerciseId !== exId || set.kind === 'warmup' || set.status !== 'planned') {
    return drafts.value[key] = draftFromSet(set, unit.value);
  }
  // Recover meaningful defaults for plans saved by previous builds, too.
  const work = ex.sets.filter(s => s.kind !== 'warmup');
  const index = work.findIndex(s => s.id === set.id);
  const previous = work.slice(0, Math.max(0, index)).reverse().find(s => s.status === 'completed')
    ?? lastWorkSets.value[index] ?? lastWorkSets.value.at(-1);
  const plan = planExercise.value;
  const defaults = workSetDefaults(activeDef.value, previous, {
    loadGrams: plan?.prescribedLoadGrams, reps: ex.repMin,
    durationSeconds: plan?.prescribedDurationSeconds ?? (ex.repMin > 1 ? ex.repMin : null),
  });
  return drafts.value[key] = draftFromSet({
    ...set,
    loadGrams: set.loadGrams ?? defaults.loadGrams,
    reps: set.reps ?? defaults.reps,
    durationSeconds: set.durationSeconds ?? defaults.durationSeconds,
    distanceMeters: set.distanceMeters ?? defaults.distanceMeters,
  }, unit.value);
}

function switchUnit(next: 'kg' | 'lb'): void {
  if (next === unit.value) return;
  for (const d of Object.values(drafts.value)) {
    const grams = draftGrams(d, unit.value);
    if (grams !== null) Object.assign(d, loadDraft(grams, next));
  }
  setUnit(next);
}

function updateDraft(exId: string, setId: string, patch: Partial<DraftSet>): void {
  const key = draftKey(exId, setId);
  const current = drafts.value[key] ?? { load: '', reps: '', duration: '', distance: '' };
  drafts.value[key] = { ...current, ...patch };
}

/**
 * 用户亲手输入过的组。
 *
 * 自动带出上一组的数值只应该发生在"这一组还是默认值"的时候；
 * 用户改过就必须原样保留（例如减重做递减组）。
 * 渲染时所有输入框都会生成草稿，所以不能靠"有没有草稿"判断，
 * 只能记录真正的键盘/点击输入。
 */
const touchedDrafts = new Set<string>();

function onDraftInput(setId: string, patch: Partial<DraftSet>): void {
  const exId = activeExercise.value?.exerciseId;
  if (!exId) return;
  touchedDrafts.add(draftKey(exId, setId));
  if ('load' in patch) patch.originalGrams = undefined;
  updateDraft(exId, setId, patch);
}

const pickerKeyword = ref('');
/** library：从芯片打开完整动作库；swap：动作名旁「换」，优先展示等价动作。 */
const pickerMode = ref<'library' | 'swap'>('library');
const customOpen = ref(false);
const library = computed(() => mergeExercises(store.state.customExercises ?? []));
const activeMovement = computed(() => activeExercise.value && movement(activeExercise.value.exerciseId));
const covered = computed(() => !!demoId.value || showPicker.value || customOpen.value ||
  finishing.value || confirmDiscard.value || moreOpen.value || session.value?.status !== 'active');

function onCustomSaved(exercise: Exercise): void {
  customOpen.value = false;
  pickExercise(exercise.id);
}

const activeInSuperset = computed(() => isInSuperset(session.value?.exercises ?? [], activeExercise.value ?? undefined));
const canToggleActiveSuperset = computed(() => canToggleSuperset(session.value?.exercises ?? [], activeExIndex.value));
const pairHint = computed(() => supersetHint(session.value?.exercises ?? [], activeExIndex.value));

function toggleSuperset(): void {
  const ex = activeExercise.value;
  if (!ex) return;
  store.toggleSessionSuperset(props.sessionId, ex.id);
}

function restoreSavedRest(): void {
  rest.stop();
  rest.restore(Date.parse(session.value?.restEndsAt ?? ''));
  const deadline = rest.endsAtMs();
  if (deadline !== null) void armRestNotification(deadline);
  else void disarmRestNotification();
}

function applyPairRest(set: SetRecord, from: 'complete' | 'skip'): 'rest' | 'advance' | 'none' {
  const ex = activeExercise.value;
  const list = session.value?.exercises ?? [];
  if (!ex) return 'none';
  const inGroup = isInSuperset(list, ex);
  const startRest =
    from === 'complete'
      ? shouldStartRestAfterSet(list, ex.exerciseId, set.id)
      : inGroup && shouldStartRestAfterSet(list, ex.exerciseId, set.id);
  if (startRest) {
    if (from === 'complete') {
      // Completion already committed the exact timestamp along with the set.
      restoreSavedRest();
    } else {
      rest.start(restSecondsAfterSet(list, ex.exerciseId, set.id));
      syncRestPersist();
      void armRestNotification(rest.endsAtMs());
    }
    const next = nextExerciseIndexAfterSet(list, activeExIndex.value);
    if (next !== activeExIndex.value) activeExIndex.value = next;
    return 'rest';
  }
  if (inGroup && set.kind !== 'warmup') {
    rest.stop();
    if (from === 'skip') syncRestPersist();
    void disarmRestNotification();
    const next = nextExerciseIndexAfterSet(list, activeExIndex.value);
    if (next !== activeExIndex.value) activeExIndex.value = next;
    return 'advance';
  }
  return 'none';
}



const swapSuggestions = computed(() => {
  const ex = activeExercise.value;
  if (!ex) return [];
  const exclude = (session.value?.exercises ?? []).map((x) => x.exerciseId);
  return suggestedAlternatives(ex.exerciseId, exclude, 3);
});

const pickerGroup = ref<string>('all');

function openLibraryPicker(): void {
  pickerMode.value = 'library';
  pickerKeyword.value = '';
  pickerGroup.value = 'all';
  showPicker.value = true;
}

function openSwapPicker(): void {
  pickerMode.value = 'swap';
  pickerKeyword.value = '';
  pickerGroup.value = 'all';
  showPicker.value = true;
}

/**
 * 面板列出全部动作并支持搜索与部位筛选。
 */
const pickerResults = computed(() => {
  /*
   * 临时添加仍过滤已有动作，避免误加。模板中有意安排的重复动作按各自的实例记组。
   */
  const inSession = new Set(
    (store.findSession(props.sessionId)?.exercises ?? []).map((x) => x.exerciseId),
  );
  const available = library.value.filter((e) => {
    if (inSession.has(e.id)) return false;
    if (pickerGroup.value !== 'all' && e.group !== pickerGroup.value) return false;
    return true;
  });
  const q = pickerKeyword.value.trim().toLowerCase();
  if (!q) return available;
  return available.filter(
    (e) => e.name.toLowerCase().includes(q) || (e.alias ?? []).some((a) => a.includes(q)),
  );
});

/** 目标提示按模式给：计时动作要写出秒数；下次目标只是意向。 */
function targetHint(ex: { exerciseId: string; targetSets: number; repMin: number; repMax: number }): string {
  const def = lookupExercise(ex.exerciseId);
  const plan = planExercise.value;
  return sessionTargetHint({
    mode: def?.mode,
    targetSets: ex.targetSets,
    repMin: ex.repMin,
    repMax: ex.repMax,
    nextTargetDurationSeconds: plan?.exerciseId === ex.exerciseId ? plan.nextTargetDurationSeconds : undefined,
    perSide: plan?.exerciseId === ex.exerciseId ? plan.perSide : undefined,
  });
}

/**
 * 杠铃片提示。
 *
 * 实时读取当前待做工作组的输入草稿（或首个有重量的工作组），
 * 用户改重量时每边挂片方案立刻刷新，无需等勾选完成后才更新。
 */
const plateHint = computed(() => {
  const ex = activeExercise.value;
  if (!ex) return null;
  const def = lookupExercise(ex.exerciseId);
  if (def?.equipment !== '杠铃') return null;
  const work = ex.sets.filter((s) => s.kind !== 'warmup');
  const activeWork = work.find((s) => s.status === 'planned') ?? work.find((s) => (s.loadGrams ?? 0) > 0);
  const load = activeWork ? draftGrams(draftFor(ex.exerciseId, activeWork), unit.value) : null;
  if (!load || load <= 0) return null;
  const r = solvePlates(load);
  return { perSide: formatPlates(r.perSide), exact: r.exact, achieved: r.achievedGrams };
});


function workPreview(set: SetRecord) {
  const ex = activeExercise.value, def = activeDef.value;
  if (!ex || !def) return null;
  const draft = draftFor(ex.exerciseId, set);
  const values = parseSetDraft(draft, def.mode, unit.value);
  if (!values || !validateSetForExercise(def, { ...set, ...values }).ok) return null;
  const loadLabel = def.load === 'assistance' ? '辅助 ' : def.load === 'perImplement' ? '单只 ' :
    def.load === 'added' ? '额外 ' : '';
  let label: string;
  switch (def.mode) {
    case 'duration': label = draft.duration + ' 秒'; break;
    case 'distance_duration': label = draft.distance + ' 米 · ' + draft.duration + ' 秒'; break;
    case 'reps': label = draft.reps + ' 次'; break;
    case 'load_reps': label = loadLabel + draft.load + ' ' + unit.value + ' × ' + draft.reps + ' 次'; break;
  }
  return { values, label };
}
const pendingWork = computed(() => {
  const work = activeExercise.value?.sets.filter(set => set.kind !== 'warmup') ?? [];
  return work.flatMap((set, i) => set.status === 'planned'
    ? [{ set, number: i + 1, preview: workPreview(set) }] : []);
});
const quickSet = computed(() => pendingWork.value[0] ?? null);
const quickRecord = computed(() => quickSet.value?.preview?.label ?? null);
const workBatches = computed(() => {
  const groups = new Map<string, number[]>();
  for (const row of pendingWork.value) {
    const label = row.preview?.label ?? '数据未填完整';
    const group = groups.get(label) ?? [];
    groups.set(label, group);
    group.push(row.number);
  }
  return [...groups].map(([label, numbers]) => ({ label, numbers: numbers.join('、') }));
});
const missingWork = computed(() => pendingWork.value.some(row => !row.preview));
let lastQuickTap = -Infinity;
async function recordCurrent(): Promise<void> {
  if (saving.value || !quickSet.value) return;
  // The next set can appear immediately under the pointer; a double tap is one intent.
  const now = performance.now();
  if (now - lastQuickTap < 650) return;
  if (!quickRecord.value) {
    const fields = Array.from(panel.value?.querySelectorAll<HTMLInputElement>('.set.is-current input') ?? []);
    (fields.find(field => !field.value.trim()) ?? fields[0])?.focus();
    return;
  }
  lastQuickTap = now;
  await complete(quickSet.value.set);
}

async function finishExercise(kind: ExerciseWorkAction['kind']): Promise<void> {
  const ex = activeExercise.value;
  const rows = pendingWork.value;
  if (!ex || !rows.length || saving.value || performance.now() - lastQuickTap < 650) return;
  if (kind === 'complete' && (rows.length < 2 || rows.some(row => !row.preview))) return;
  lastQuickTap = performance.now();
  const action: ExerciseWorkAction = kind === 'complete'
    ? { kind, rows: rows.map(row => ({ id: row.set.id, values: row.preview!.values })) }
    : { kind, setIds: rows.map(row => row.set.id) };
  saving.value = true;
  const result = await store.resolveExerciseWork(props.sessionId, ex.id, action);
  saving.value = false;
  if (!result.ok) { push(result.error, 'error'); return; }
  if (kind === 'complete') {
    void ensureRestNotifyPermission();
    restoreSavedRest();
  }
  push(kind === 'complete' ? '已记录本动作的 ' + result.count + ' 组，训练尚未结束'
    : '跳过本动作 ' + result.count + ' 组，未计作完成', 'success');
}

function modeLabel(mode: string): string {
  return mode === 'load_reps' ? '负重' : mode === 'reps' ? '次数' : mode === 'duration' ? '计时' : '距离';
}

async function complete(set: SetRecord): Promise<void> {
  const ex = activeExercise.value;
  const def = activeDef.value;
  if (saving.value || !ex || !def) return;
  const exId = ex.exerciseId;
  const parsed = parseSetDraft(draftFor(exId, set), def.mode, unit.value);
  if (!parsed) {
    push(def.mode === 'load_reps' ? '请填写有效重量和整数次数' : '请检查本组记录', 'error');
    return;
  }
  const check = validateSetForExercise(def, { ...set, ...parsed });
  if (!check.ok) {
    push(check.issue ?? '请检查本组记录', 'error');
    return;
  }
  saving.value = true;
  const saved = await store.completeSet(props.sessionId, exId, set.id, parsed);
  saving.value = false;
  if (!saved) {
    push(store.saveError.value ?? '本组尚未保存，请重试', 'error');
    return;
  }
  // 网页/PWA 的休息通知需要一次性授权；第一次记录时顺手申请，不打断流程
  void ensureRestNotifyPermission();
  const restKind = applyPairRest(set, 'complete');
  // 热身重量不能覆盖已预填好的工作组。
  if (set.kind !== 'warmup') carryForward(ex, set.id);
  const pr = evaluatePersonalRecord({
    sessions: [...store.state.sessions],
    currentSessionId: props.sessionId,
    completedSetId: set.id,
    exerciseId: exId,
  });
  if (pr) {
    push(formatPersonalRecordToast(pr, unit.value), 'success');
    navigator.vibrate?.([12]);
  } else if (restKind === 'advance') {
    const next = session.value?.exercises[activeExIndex.value];
    push(next ? `已保存，继续 ${exerciseName(next.exerciseId)}` : '已保存本组', 'success');
  } else {
    push('已保存本组', 'success');
  }
}

/**
 * 把刚完成这组的数值带到后面还没记录的工作组。
 *
 * 健身房里同一动作通常连续几组用同一重量。计划里的目标重量只是起点，
 * 一旦第一组实际做了别的重量（加重/减重），后面每一组都要手动改一遍，
 * 这是"练到一半懒得记"的主要来源（Hevy / Strong 都会自动带出上一组）。
 *
 * 规则：
 * - 只影响**还没记录**的工作组，已跳过/已完成的不动；
 * - 用户已经手动改过的组不覆盖（草稿存在 = 用户碰过）；
 * - 重量一定跟随，次数只补空位——固定 10/8/6 这类金字塔计划不会被抹平。
 */
function carryForward(
  ex: NonNullable<typeof activeExercise.value>,
  completedSetId: string,
): void {
  const idx = ex.sets.findIndex((s) => s.id === completedSetId);
  if (idx < 0) return;
  const done = ex.sets[idx]!;
  for (const next of ex.sets.slice(idx + 1)) {
    if (next.kind === 'warmup' || next.status !== 'planned') continue;
    if (drafts.value[draftKey(ex.exerciseId, next.id)] && touchedDrafts.has(draftKey(ex.exerciseId, next.id))) continue;
    const patch: Partial<DraftSet> = {};
    if (done.loadGrams !== null) {
      Object.assign(patch, loadDraft(done.loadGrams, unit.value));
    }
    if (next.reps === null && done.reps !== null) patch.reps = String(done.reps);
    if (next.durationSeconds === null && done.durationSeconds !== null) patch.duration = String(done.durationSeconds);
    if (next.distanceMeters === null && done.distanceMeters !== null) patch.distance = String(done.distanceMeters);
    if (Object.keys(patch).length) updateDraft(ex.exerciseId, next.id, patch);
  }
}

/**
 * 撤销一个已经记完的组。
 *
 * 训练中误点勾选是最常见的操作失误（手套、汗、单手），
 * 原来没有任何撤销入口：只能带着错误数据练完，再去历史里逐组更正，
 * 或者干脆放弃整场。这里直接回到"未记录"，数值保留、随手可重记。
 */
function undoSet(set: SetRecord): void {
  const ex = activeExercise.value;
  if (!ex) return;
  const error = store.undoSet(props.sessionId, ex.exerciseId, set.id);
  if (error) {
    push(error, 'error');
    return;
  }
  rest.stop();
  syncRestPersist();
  void disarmRestNotification();
  push('已撤销这一组，可修改后重新记录', 'success');
}

/** 把计时结束时间写回会话，离开页面再回来能接着走。 */
function syncRestPersist(): void {
  const ends = rest.endsAtMs();
  store.updateSession(props.sessionId, {
    restEndsAt: ends === null ? null : new Date(ends).toISOString(),
  });
}

function addSet(): void {
  const ex = activeExercise.value;
  if (!ex) return;
  store.addSet(props.sessionId, ex.exerciseId, ex.id);
}

function skip(setId: string): void {
  const ex = activeExercise.value;
  if (!ex) return;
  const set = ex.sets.find((item) => item.id === setId);
  store.skipSet(props.sessionId, ex.exerciseId, setId);
  if (set) {
    const kind = applyPairRest(set, 'skip');
    if (kind === 'advance') {
      const next = session.value?.exercises[activeExIndex.value];
      if (next) push(`继续 ${exerciseName(next.exerciseId)}`, 'success');
    }
  }
}

function finish(): void {
  if (saving.value) return;
  const s = session.value;
  if (!s) return;
  if (!hasSessionRecords(s)) {
    emptyFinish.value = true;
    confirmDiscard.value = true;
    return;
  }
  finishNote.value = s.note ?? '';
  // 匹配默认项与面板列表共用同一份周目标计算，不再重复遍历全部会话。
  const open = creditOptions.value;
  /*
   * 默认匹配项：
   * 1. 开始训练时就绑定的那一项（从"今日计划"进来的情况）
   * 2. 否则取同日的项目
   * 有默认值就顺手勾上——否则用户练完直接点"确认结束"，
   * 周目标仍然是 0/N，看起来像没记上。仍可手动取消。
   */
  const bound = s.occurrenceId ? open.find((o) => o.id === s.occurrenceId) : undefined;
  const match = bound ?? open.find((o) => o.scheduledDate === s.businessDate);
  creditChoice.value = match?.id ?? '';
  /*
   * 只有练够了才默认勾选。
   * 1/16 组也自动计入，会让周目标变成"打卡"，所以部分完成时默认不勾，
   * 由用户自己决定要不要认（面板上会说明只完成了几成）。
   */
  creditConfirmed.value = Boolean(match) && shouldDefaultCredit(s);
  finishing.value = true;
}

/** 总结页可选项：只列本周仍未被满足的项目。 */
const creditOptions = computed(() => {
  const s = session.value;
  if (!s) return [];
  const weekStart = mondayOf(s.businessDate);
  const weekState = computeWeek({
    weekStart,
    goal: store.goalForWeek(weekStart),
    occurrences: [...store.state.occurrences],
    sessions: [...store.state.sessions],
    now: new Date(),
  });
  return store.openOccurrences(weekStart, weekState.satisfiedOccurrenceIds);
});

/** 本场完成度：结束面板据此决定默认是否计入周目标。 */
const completion = computed(() => {
  const s = session.value;
  if (!s) return { completedWorkSets: 0, plannedWorkSets: 0, ratio: 1, partial: false, text: '0 组' };
  return completionSummary(s);
});

/** 与上次同类训练对比，供结束总结使用。 */
const comparison = computed(() => {
  const s = session.value;
  if (!s) return null;
  const prev = previousComparableSession(s, [...store.state.sessions]);
  if (!prev) return null;
  // 结束前本场可能还未标记 completed，先按当前数据算
  const cur = summarizeSession({ ...s, endedAt: s.endedAt ?? new Date().toISOString() });
  const before = summarizeSession(prev);
  return {
    prevDate: prev.businessDate,
    prevTitle: prev.title,
    current: cur,
    previous: before,
    diff: diffSessions(cur, before),
  };
});

async function confirmFinish(): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  if (finishNote.value.trim() !== (session.value?.note ?? '').trim()) {
    store.updateSession(props.sessionId, { note: finishNote.value.trim() });
  }
  const credit = completion.value.completedWorkSets > 0 && creditConfirmed.value && creditChoice.value ? creditChoice.value : null;
  const saved = await store.finishSession(props.sessionId, credit);
  saving.value = false;
  if (!saved) {
    push(store.saveError.value ?? '训练尚未保存，请重试', 'error');
    return;
  }
  finishing.value = false;
  push('训练已保存', 'success');
  emit('finished');
}

async function discard(): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  const result = await store.commitTransfer(() => store.discardSession(props.sessionId, emptyFinish.value));
  saving.value = false;
  if (!result.ok) {
    push(result.error, 'error');
    return;
  }
  confirmDiscard.value = false;
  push(emptyFinish.value ? '已放弃空草稿，计划与统计未更改' : '已放弃，本场不计入统计', 'success');
  emit('finished');
}

function closeDiscard(): void {
  if (!saving.value) confirmDiscard.value = false;
}

/** 放弃是不可撤销的整场丢弃，必须先确认。 */
function askDiscard(): void {
  emptyFinish.value = false;
  confirmDiscard.value = true;
}

function pickExercise(exerciseId: string): void {
  const ex = activeExercise.value;
  const swapping = pickerMode.value === 'swap' && Boolean(ex);
  if (!swapping) {
    const def = lookupExercise(exerciseId);
    const plan = defaultPlanExercise(exerciseId);
    const history = lastExerciseSets(guidanceHistory(store.state.sessions), exerciseId, props.sessionId);
    // 必须带出可录入的组：空数组会让本动作一个输入框都没有
    const sets = Array.from({ length: plan.sets }, (_, index) => ({
      id: store.newId('set'),
      kind: 'work' as const,
      status: 'planned' as const,
      ...workSetDefaults(def, history[index] ?? history.at(-1), {
        reps: plan.repMin, durationSeconds: def?.mode === 'duration' ? plan.repMin : null,
      }),
      rpe: null,
      completedAt: null,
    }));
    store.addExerciseToSession(props.sessionId, {
      id: store.newId('se'),
      exerciseId,
      order: 0,
      targetSets: plan.sets,
      repMin: def?.mode === 'distance_duration' ? 1 : plan.repMin,
      repMax: def?.mode === 'distance_duration' ? 1 : plan.repMax,
      restSeconds: plan.restSeconds,
      incrementGrams: plan.incrementGrams,
      sets,
    });
    const list = store.findSession(props.sessionId)?.exercises ?? [];
    const at = list.findIndex((x) => x.exerciseId === exerciseId);
    if (at >= 0) activeExIndex.value = at;
  } else if (ex) {
    store.replaceExerciseInSession(props.sessionId, ex.exerciseId, exerciseId, ex.id);
    // 新动作插在原动作之后，自动切过去，否则用户看到的是已跳过的旧动作
    const list = store.findSession(props.sessionId)?.exercises ?? [];
    const at = list.findIndex((x) => x.exerciseId === exerciseId);
    if (at >= 0) activeExIndex.value = at;
  }
  showPicker.value = false;
  push(swapping ? '已更新本场动作，仅影响本次' : '已加入本场，仅影响本次');
}
</script>

<template>
  <div v-if="session" class="live">
    <header class="live__head">
      <button class="icon-btn" aria-label="返回" :disabled="saving" @click="emit('close')">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M15 6l-6 6 6 6" />
        </svg>
      </button>
      <div class="live__title">
        <p class="small">
          {{ session.status === 'paused' ? '已暂停' : '训练中' }}
          <span v-if="completion.plannedWorkSets" data-testid="live-work-sets"> · 工作组 {{ completion.text }}</span>
        </p>
        <h1 class="h2">{{ session.title }}</h1>
        <p v-if="session.businessDate !== today" class="small">本场仍记在 {{ shortDate(session.businessDate) }}</p>
      </div>
      <div class="live__head-right">
        <strong class="mono">{{ formatDuration(elapsed) }}</strong>
        <span role="status" class="live__save" :class="saveState.cls">{{ saving ? '保存中' : saveState.text }}</span>
      </div>
    </header>
    <div v-if="completion.plannedWorkSets" class="bar live__progress" aria-hidden="true">
      <div class="bar__fill" :style="{ '--fill-ratio': completion.ratio }" />
    </div>

    <!-- rest timer + 结束后的停留提示（抽到 LiveRestBar） -->
    <LiveRestBar
      :running="rest.running.value"
      :finished="rest.finished.value"
      :remaining-text="formatRest(rest.remaining.value)"
      :progress="rest.progress.value"
      @sub15="rest.add(-15); syncRestPersist(); armRestNotification(rest.endsAtMs())"
      @add30="rest.add(30); syncRestPersist(); armRestNotification(rest.endsAtMs())"
      @skip="rest.stop(); syncRestPersist(); disarmRestNotification()"
      @dismiss="rest.stop(); syncRestPersist()"
    />


    <LiveExerciseRail
      :exercises="session.exercises"
      :active="activeExIndex"
      :saving="saving"
      @choose="chooseExercise"
      @add="openLibraryPicker"
    />

    <section v-if="activeExercise" ref="panel" class="card live__panel">
      <div class="live__name">
        <div>
          <p class="live__position">
            动作 {{ activeExIndex + 1 }} / {{ session.exercises.length }}
            <span v-if="activeDef"> · {{ MUSCLES.find((m) => m.id === activeDef?.group)?.label }}</span>
          </p>
          <h2>{{ exerciseName(activeExercise.exerciseId) }}</h2>
        </div>
        <div class="live__exercise-actions">
          <button type="button" class="btn btn--sm demo-btn" data-testid="live-demo" aria-haspopup="dialog"
            @click="demoId = activeExercise.exerciseId">
            <svg v-if="activeMovement && setCounts.pending" width="15" height="15" viewBox="0 0 16 16" fill="none"
              stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 2h5v5M14 2L9 7M7 14H2V9M2 14l5-5"/>
            </svg>
            {{ activeMovement ? setCounts.pending ? '放大' : '演示' : '要领' }}
          </button>
          <button class="btn btn--ghost btn--sm live__swap" type="button" :disabled="saving" @click="openSwapPicker">换动作</button>
        </div>
      </div>

      <!-- 仅当前仍有待录组的动作自动播放；按本场实例切换，避免复用上一个动作的播放头。 -->
      <MotionPlayer v-if="activeMovement && setCounts.pending" :key="activeExercise.id"
        inline :motion="activeMovement" :name="exerciseName(activeExercise.exerciseId)"
        :exercise-id="activeExercise.exerciseId" :suspended="covered" />
      <aside v-else-if="setCounts.pending && activeDef?.cues?.length" class="live__cues" aria-label="动作参考 · 图文提示">
        <p class="label">动作参考 · 暂无循环动画</p>
        <ul><li v-for="cue in activeDef.cues" :key="cue">{{ cue }}</li></ul>
      </aside>

      <div class="live__brief">
        <p class="live__target">{{ targetHint(activeExercise) }}</p>
        <div v-if="activeDef?.mode === 'load_reps'" class="seg seg--mini" role="group" aria-label="重量单位">
          <button v-for="value in (['kg', 'lb'] as const)" :key="value" class="seg__item"
            :class="{ 'is-on': unit === value }" :aria-pressed="unit === value" :disabled="saving" @click="switchUnit(value)"
          >{{ value }}</button>
        </div>
      </div>
      <p v-if="planExercise?.skip" class="small live__note" data-testid="plan-skip-note">
        按计划跳过{{ planExercise.skipNote ? `：${planExercise.skipNote}` : '' }}。不要用别的动作顶上训练量。
      </p>
      <p v-else-if="planExercise?.loadNote || planExercise?.nextTargetNote" class="small live__note">
        {{ [planExercise.loadNote, planExercise.nextTargetNote].filter(Boolean).join(' · ') }}
      </p>
      <p v-if="pairHint" class="small live__note" data-testid="superset-hint">{{ pairHint }}</p>

      <div class="live__previous">
        <p>{{ previousHint }}</p>
        <p v-if="plateHint">
          每边 {{ plateHint.perSide }}
          <span v-if="!plateHint.exact" class="live__plates-warn"> · 实际 {{ formatLoad(plateHint.achieved, unit) }}</span>
        </p>
      </div>
      <section v-if="quickSet" class="quick-record" aria-label="当前工作组快捷记录">
        <div>
          <p class="label">第 {{ quickSet.number }} 组 · 待记录</p>
          <strong v-if="quickRecord">{{ quickRecord }}</strong>
          <span v-else class="small">按实际完成补填本组</span>
        </div>
        <button type="button" class="btn btn--action" data-testid="quick-record" :disabled="saving" @click="recordCurrent">
          {{ saving ? '保存中…' : quickRecord ? '记录第 ' + quickSet.number + ' 组' : '填写当前组' }}
        </button>
      </section>
      <div class="live__work-head">
        <p>逐组记录</p>
        <span v-if="setCounts.pending">高亮 · 当前待录组</span>
      </div>

      <LiveSetTable
        :exercise="activeExercise"
        :history="lastWorkSets"
        :unit="unit"
        :saving="saving"
        :draft-for="draftFor"
        @input="onDraftInput"
        @complete="complete"
        @undo="undoSet"
        @skip="skip"
        @rpe="setRpe"
        @add="addSet"
      >
        <template #after-current>
          <div v-if="pendingWork.length > 1 || missingWork" class="quick-exercise" role="group" aria-label="当前动作可一起记录的剩余组">
            <p class="label">当前动作 · 剩余 {{ pendingWork.length }} 个工作组</p>
            <ul class="quick-exercise__values">
              <li v-for="item in workBatches" :key="item.label">第 {{ item.numbers }} 组：{{ item.label }}</li>
            </ul>
            <p class="tiny">{{ missingWork ? '缺少实录数值。可先补齐，或明确跳过，不计完成。' : '做完后可按以上数值一次记录，不结束整场。' }}</p>
            <button v-if="!missingWork && pendingWork.length > 1" type="button" class="btn btn--action"
              data-testid="finish-exercise" :disabled="saving" @click="finishExercise('complete')">
              完成当前动作 · 记录剩余 {{ pendingWork.length }} 组
            </button>
            <button v-else-if="missingWork" type="button" class="btn btn--ghost"
              data-testid="skip-exercise" :disabled="saving" @click="finishExercise('skip')">
              跳过本动作剩余 {{ pendingWork.length }} 组
            </button>
          </div>
        </template>
      </LiveSetTable>

      <div class="live__counts">
        <p class="small">已完成 {{ setCounts.done }} · 跳过 {{ setCounts.skipped }} · 待录 {{ setCounts.pending }}</p>
        <p v-if="warmupSets.length" class="tiny">热身不计入工作组</p>
      </div>
      <button v-if="!setCounts.pending && cursor && cursor.index !== activeExIndex" type="button"
        class="btn btn--action btn--block live__next" :disabled="saving" @click="chooseExercise(cursor.index)"
      >下一项 · {{ exerciseName(cursor.exerciseId) }}</button>

      <div class="live__tools">
        <button v-if="warmupEditable && firstWorkLoad > 0" class="btn btn--ghost btn--sm" :disabled="saving" @click="refreshWarmups">
          {{ warmupSets.length ? '更新热身' : '加热身' }}
        </button>
        <button
          class="btn btn--ghost btn--sm"
          type="button"
          data-testid="superset-toggle"
          :class="{ 'chip--on': activeInSuperset }"
          :aria-pressed="activeInSuperset"
          :disabled="saving || !canToggleActiveSuperset"
          @click="toggleSuperset"
        >超级组</button>
      </div>
      <p v-if="workLoadEdited && warmupEditable && warmupSets.length" class="small live__warm-hint">工作重量已改，可更新热身组。</p>

      <div v-if="loadSuggestion && setCounts.pending" class="live__assist">
        <p class="small">建议 <strong>{{ formatLoad(loadSuggestion.grams, unit) }}</strong> · {{ loadSuggestion.reason }}</p>
        <button class="btn btn--ghost btn--sm" :disabled="saving" @click="applySuggestion">采用</button>
      </div>

      <div v-if="showCuePanel" class="live__cues" data-testid="live-cues">
        <div class="live__cues-row">
          <p class="small live__cues-line">{{ cueLine || '查看姿势要点、常见错误和呼吸。' }}</p>
          <button class="live__cues-toggle" type="button" :aria-expanded="cuesOpen" @click="cuesOpen = !cuesOpen">
            {{ cuesOpen ? '收起' : '错误与呼吸' }}
          </button>
        </div>
        <div v-if="cuesOpen" class="live__cues-detail">
          <p v-if="formCuesOf(activeDef).length" class="small"><strong>姿势：</strong>{{ formCuesOf(activeDef).join('；') }}</p>
          <p v-if="cueMistakes.length" class="small"><strong>常见错误：</strong>{{ cueMistakes.join('；') }}</p>
          <p v-if="cueBreathing" class="small"><strong>呼吸：</strong>{{ cueBreathing }}</p>
        </div>
      </div>
    </section>

    <div v-else class="card live__empty">
      <h2 class="h2">先添加一个动作</h2>
      <p class="small">选择要练的动作，或在动作库里新建。不想开始时可以结束并放弃空草稿，不必先记录训练。</p>
    </div>

    <!-- actions -->
    <div class="live__actions" aria-label="本场训练操作">
      <button class="btn btn--ghost btn--lg live__more" aria-label="更多操作" :disabled="saving" @click="moreOpen = true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <button class="btn btn--ghost btn--lg live__finish" :disabled="saving" @click="finish">结束训练</button>
    </div>

    <!-- 更多操作：放弃低频且危险，收进来别和逐组确认抢位置 -->
    <Transition name="sheet">
      <div v-if="moreOpen" class="sheet" @click.self="moreOpen = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">更多</p>
              <h2 class="h2">本场操作</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" @click="moreOpen = false">✕</button>
          </div>
          <button class="btn btn--danger btn--block" @click="moreOpen = false; askDiscard()">放弃这场训练</button>
          <p class="tiny" style="margin-top: 8px">放弃会丢弃已记录内容，还需二次确认。</p>
        </div>
      </div>
    </Transition>

    <!-- 放弃确认：整场丢弃不可撤销，不能单击就走 -->
    <Transition name="sheet">
      <ExerciseSheet v-if="confirmDiscard" :label="emptyFinish ? '结束未记录训练' : '放弃这场训练'" @close="closeDiscard">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">{{ emptyFinish ? '尚未记组' : '放弃' }}</p>
              <h2 class="h2">{{ emptyFinish ? '结束这次开练？' : '丢掉这场训练？' }}</h2>
            </div>
            <button class="icon-btn" aria-label="关闭" :disabled="saving" @click="closeDiscard">✕</button>
          </div>
          <p v-if="emptyFinish" class="small">没有已记录的组或备注。可放弃这次开练，不会取消安排或计入统计。</p>
          <p v-else class="small">
            已经记录 {{ completion.completedWorkSets }} 个工作组。放弃后本场不计入任何统计，
            也不能恢复。想保留数据就选「结束训练」。
          </p>
          <div class="row gap-10" style="margin-top: 16px">
            <button class="btn btn--ghost btn--block" :disabled="saving" @click="closeDiscard">{{ emptyFinish ? '继续训练' : '继续练' }}</button>
            <button class="btn btn--danger btn--block" :disabled="saving" @click="discard">{{ emptyFinish ? '放弃未记录草稿' : '确认放弃' }}</button>
          </div>
        </div>
      </ExerciseSheet>
    </Transition>

    <!-- finish sheet -->
    <Transition name="sheet">
      <div v-if="finishing" class="sheet" role="dialog" aria-modal="true" aria-label="本场总结" @click.self="finishing = false">
        <div class="sheet__panel live__summary-sheet">
          <div class="sheet__head">
            <div>
              <p class="label">结束</p>
              <h2 class="h2">本场总结</h2>
            </div>
            <button class="icon-btn" @click="finishing = false" aria-label="关闭">✕</button>
          </div>
          <div class="grid-2 live__summary-stats">
            <div class="stat"><span class="stat__value">{{ completion.completedWorkSets }}</span><span class="stat__label">工作组</span></div>
            <div class="stat"><span class="stat__value">{{ completion.completedWorkSets }}/{{ completion.plannedWorkSets }}</span><span class="stat__label">全场完成/计划</span></div>
          </div>
          <div class="divider" />
          <!-- 一个工作组都没完成时，这场连训练次数都算不上，必须说清楚 -->
          <p v-if="completion.completedWorkSets === 0" class="small completion__warn">
            已记录的热身和备注可保留在历史，不会计入训练次数与周目标。
          </p>
          <!-- 部分完成要明说，别让"1/16 组"看起来像练完了 -->
          <p v-else-if="completion.partial" class="small completion__warn">
            只完成 {{ completion.text }}（{{ Math.round(completion.ratio * 100) }}%），
            默认不计入周目标。如果这次就是练到这儿，可以自己勾上。
          </p>
          <p v-else class="small">
            {{ completion.completedWorkSets < completion.plannedWorkSets ? '有未录的计划组，未录组不会自动算完成。' : '全部计划组已完成。' }}
          </p>

          <!--
            本次 vs 上次。
            部分完成时不做全场对比：拿"1 组"去和上次完整的 15 组比容量，
            会得到 -94.2% 这种算得对、但会打击人的数字（PM 深评 §2.6）。
          -->
          <div v-if="comparison && completion.completedWorkSets > 0 && !completion.partial" class="cmp">
            <p class="label">对比上次</p>
            <p class="tiny cmp__sub">{{ shortDate(comparison.prevDate) }} · {{ comparison.prevTitle }}</p>
            <div class="cmp__grid">
              <div>
                <span class="cmp__num">{{ comparison.current.sets }}</span>
                <span class="tiny">本次组数</span>
                <span v-if="comparison.diff.setsDelta !== 0" class="cmp__delta" :class="comparison.diff.setsDelta > 0 ? 'up' : 'down'">
                  {{ comparison.diff.setsDelta > 0 ? '+' : '' }}{{ comparison.diff.setsDelta }}
                </span>
              </div>
              <div>
                <span class="cmp__num">{{ formatVolume(comparison.current.volumeGrams, unit) }}</span>
                <span class="tiny">容量</span>
                <span v-if="comparison.diff.volumeDeltaPct !== null" class="cmp__delta" :class="comparison.diff.volumeDeltaPct > 0 ? 'up' : 'down'">
                  {{ comparison.diff.volumeDeltaPct > 0 ? '+' : '' }}{{ comparison.diff.volumeDeltaPct }}%
                </span>
              </div>
            </div>
            <p class="tiny cmp__text">{{ comparison.diff.text }}</p>
          </div>
          <!-- 部分完成：说明"为什么这次不比较"，而不是甩一个负数 -->
          <div v-else-if="comparison && completion.completedWorkSets > 0" class="cmp cmp--part">
            <p class="label">对比上次</p>
            <p class="tiny cmp__sub">{{ shortDate(comparison.prevDate) }} · {{ comparison.prevTitle }}</p>
            <p class="small">
              本次只完成 {{ completion.completedWorkSets }} 个工作组，样本不足，先不做全场对比。
              下次练完整了再看。
            </p>
          </div>
          <div v-else class="cmp cmp--first">
            <p class="tiny">这是这个训练日的第一次记录，下次就能对比了。</p>
          </div>

          <div v-if="completion.completedWorkSets > 0" class="credit">
            <label class="credit__row">
              <input v-model="creditConfirmed" type="checkbox" class="credit__box" />
              <span class="credit__text">
                <span class="h3">本次计入周目标</span>
                <span class="tiny">
                  {{
                    creditConfirmed
                      ? '已匹配到本周计划项；取消勾选则只记次数与天数'
                      : '勾选后本场才算满足一个计划项目'
                  }}
                </span>
              </span>
            </label>
            <div v-if="creditConfirmed && creditOptions.length" class="credit__pick">
              <label class="tiny">匹配哪一项</label>
              <select v-model="creditChoice" class="input credit__select">
                <option value="">不匹配具体项目</option>
                <option
                  v-for="o in creditOptions"
                  :key="o.id"
                  :value="o.id"
                >
                  {{ o.title }}
                </option>
              </select>
            </div>
            <p v-else-if="!creditOptions.length" class="tiny credit__none">
              本周没有可匹配的计划项，本场只计入次数与天数。
            </p>
          </div>

          <div class="field" style="margin-top: 14px">
            <label class="tiny" for="finish-note">训练备注（可选）</label>
            <textarea
              id="finish-note"
              v-model="finishNote"
              class="textarea"
              rows="2"
              placeholder="记一下状态、手感或下次调整…"
              style="min-height: 64px; margin-top: 6px"
            />
          </div>

          <div class="live__summary-actions">
            <button class="btn btn--ghost btn--block" @click="finishing = false">继续练</button>
            <button class="btn btn--action btn--block" :disabled="saving" @click="confirmFinish">确认结束</button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- exercise picker -->
    <Transition name="sheet">
      <ExerciseSheet v-if="showPicker" :label="pickerMode === 'swap' ? '换等价动作' : '选择动作'" @close="showPicker = false">
        <div class="sheet__panel">
          <div class="sheet__head">
            <div>
              <p class="label">{{ pickerMode === 'swap' ? '换等价动作' : '选择动作' }}</p>
              <h2 class="h2">只影响本次训练</h2>
            </div>
            <button class="icon-btn" @click="showPicker = false" aria-label="关闭">✕</button>
          </div>
          <input v-model="pickerKeyword" class="input" type="search" placeholder="搜索动作，如 平板 / 快走" style="margin-bottom: 8px" />
          <div class="scroll-x" style="margin-bottom: 8px">
            <button class="chip chip--sm" :class="{ 'chip--on': pickerGroup === 'all' }" type="button" @click="pickerGroup = 'all'">全部</button>
            <button
              v-for="m in MUSCLES"
              :key="m.id"
              class="chip chip--sm"
              :class="{ 'chip--on': pickerGroup === m.id }"
              type="button"
              @click="pickerGroup = m.id"
            >
              {{ m.label }}
            </button>
          </div>
          <button class="btn btn--ghost btn--block" type="button" style="margin-bottom: 10px" data-testid="custom-ex-open" @click="customOpen = true">
            新建自定义动作
          </button>
          <div class="picker">
            <template v-if="pickerMode === 'swap' && !pickerKeyword.trim() && swapSuggestions.length">
              <p class="label picker__section">建议替换</p>
              <button v-for="ex in swapSuggestions" :key="'sug-' + ex.id" class="picker__item" @click="pickExercise(ex.id)">
                <span class="lib__tag">{{ MUSCLES.find((m) => m.id === ex.group)?.short }}</span>
                <span class="recent__body">
                  <span class="h3">{{ ex.name }}</span>
                  <span class="tiny">{{ ex.equipment }} · {{ modeLabel(ex.mode) }}</span>
                </span>
              </button>
              <p class="label picker__section">全部动作</p>
            </template>
            <button v-for="ex in pickerResults" :key="ex.id" class="picker__item" @click="pickExercise(ex.id)">
              <span class="lib__tag">{{ MUSCLES.find((m) => m.id === ex.group)?.short }}</span>
              <span class="recent__body">
                <span class="h3">{{ ex.name }}</span>
                <span class="tiny">{{ ex.equipment }} · {{ modeLabel(ex.mode) }}</span>
              </span>
            </button>
          </div>
        </div>
      </ExerciseSheet>
    </Transition>

    <Transition name="sheet">
      <CustomExerciseSheet v-if="customOpen" @close="customOpen = false" @saved="onCustomSaved" />
    </Transition>

    <!-- 动作演示 -->
    <Transition name="sheet">
      <ExerciseDemo v-if="demoId" :exercise-id="demoId"
        :rest-text="rest.running.value ? '休息 ' + formatRest(rest.remaining.value) : rest.finished.value ? '休息结束' : ''"
        @close="demoId = null" />
    </Transition>
  </div>
</template>

<style scoped>
.live {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding-top: var(--sp-3);
  max-width: 720px;
  margin: 0 auto;
}
.live__head,
.live__name,
.live__brief,
.live__previous,
.live__counts,
.live__assist,
.live__tools {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--sp-3);
}
.live__head .icon-btn, .live__name .btn { flex: none; }
.live__title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.live__title .h2 { font-weight: var(--fw-bold); text-wrap: balance; word-break: keep-all; }
.live__progress { height: 4px; }
.live__progress .bar__fill { background: var(--success-ink); }
.live__head-right { flex: none; display: grid; justify-items: end; gap: 2px; }
.live__head-right strong { font-size: 20px; line-height: 1.1; }
.live__save { padding: 2px 7px; font-size: var(--fs-micro); border-radius: 6px; }
.live__empty { display: grid; gap: var(--sp-2); }
.live__panel {
  padding: var(--sp-3) var(--sp-4);
  scroll-margin-top: 94px;
}
.live__position { font-size: var(--fs-caption); color: var(--text-2); }
.live__name { gap: 6px; flex-wrap: wrap; }
.live__name > :first-child { flex: 1 1 92px; min-width: 0; }
.live__exercise-actions { display: flex; gap: 4px; flex: none; }
.live__exercise-actions .btn { min-height: 44px; padding-inline: 10px; }
.quick-record { display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between; padding:8px 10px; border:1px solid var(--line); border-radius:var(--radius-md); }
.quick-record .btn { min-height:44px; }
.quick-exercise { display:grid; gap:6px; padding:8px 10px; border:1px solid var(--line); border-radius:var(--radius-md); min-width:0; }
.quick-exercise__values { margin:0; padding-inline-start:18px; font-size:var(--fs-body); }
.quick-exercise .btn { justify-self:start; white-space:normal; text-align:start; }
.live__cues { padding: 12px; border:1px solid var(--line); border-radius:var(--radius-md); }
.live__cues ul { margin: 6px 0 0; padding-inline-start: 18px; font-size:var(--fs-body); }
.live__exercise-actions .demo-btn { gap: 3px; background: var(--action-soft); color: var(--action-ink); }
.live__name h2 {
  font-size: 23px;
  line-height: 1.3;
  margin-top: var(--sp-1);
  overflow-wrap: anywhere;
}
.live__target { color: var(--text-2); font-size: var(--fs-label); line-height: 1.45; }
.live__brief { min-height: 44px; gap: var(--sp-2); }
.live__note { margin-top: var(--sp-1); }
.live__previous {
  flex-wrap: wrap;
  padding: 5px 0;
  gap: 2px var(--sp-2);
  color: var(--text-2);
  font-size: var(--fs-caption);
  line-height: 1.45;
}
.live__work-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: var(--sp-2);
  border-top: 1px solid var(--line);
  margin-top: 4px;
  padding-block: 7px 2px;
}
.live__work-head p { font-size: var(--fs-h3); font-weight: var(--fw-bold); }
.live__work-head span { color: var(--action-ink); font-size: var(--fs-caption); text-align: right; }
.live__plates-warn, .live__warm-hint, .completion__warn { color: var(--clay); }
.completion__warn { line-height: 1.55; }
.seg--mini { padding: 0; border-radius: 10px; flex: none; }
.seg--mini .seg__item {
  flex: none;
  padding: 0;
  width: 44px;
  min-height: 44px;
  font-size: var(--fs-label);
  border-radius: 10px;
}
.live__counts { flex-wrap: wrap; gap: 2px 8px; padding-block: 4px; border-top: 1px solid var(--line); }
.live__tools {
  margin-top: var(--sp-2);
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: 8px;
}
.live__tools .btn, .live__swap { min-height: 44px; padding-inline: 12px; }
.live__tools .chip--on { color: var(--action); background: var(--surface-ink); }
.live__next { white-space: normal; overflow-wrap: anywhere; }
.live__assist { padding-block: var(--sp-2); margin-top: var(--sp-2); }
.live__assist strong { color: var(--text); }
.live__actions { display: flex; gap: var(--sp-2); border-top: 1px solid var(--line); padding-block: var(--sp-2) max(var(--sp-2), var(--workflow-safe-bottom)); }
.live__more { flex: none; width: 48px; padding: 0; }
.live__actions .btn { min-height: 46px; border-radius: var(--radius-sm); }
.live__actions .live__finish { flex: 1; border: 1px solid var(--line-strong); background: var(--card); color: var(--text); font-weight: var(--fw-bold); }
.live__summary-sheet { padding-bottom: max(var(--sp-3), var(--workflow-safe-bottom)); }
.live__summary-stats { gap: var(--sp-2); }
.live__summary-stats .stat { padding: var(--sp-2) var(--sp-3); border-radius: var(--radius-sm); background: var(--paper-card); border: 1px solid var(--line); }
.live__summary-actions { display: grid; grid-template-columns: minmax(0, .85fr) minmax(0, 1.3fr); gap: var(--sp-2); margin-top: var(--sp-3); padding-top: var(--sp-2); border-top: 1px solid var(--line); }
.live__summary-actions .btn { padding-inline: var(--sp-2); }

.picker__section { margin: 8px 0 4px; }
@media (max-width: 359px) {
  .live__panel { padding: var(--sp-3); }
  .live__name h2 { font-size: 20px; }
  .live__exercise-actions .btn { padding-inline: 7px; }
  .live__tools .btn, .live__swap { padding-inline: 9px; }
  .live__title .small { font-size: var(--fs-micro); }
}
@media (max-height: 480px) {
  .live__actions { position: static; }
}

.credit {
  margin-top: 14px;
  padding: 13px 14px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.035);
}

.credit__row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  cursor: pointer;
}

.credit__none {
  margin-top: 8px;
  padding-left: 30px;
  color: var(--text-2);
  line-height: 1.45;
}

.credit__box {
  width: 20px;
  height: 20px;
  margin-top: 1px;
  accent-color: var(--text);
  flex: none;
}

.credit__text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.credit__pick {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.credit__select {
  height: 44px;
  font-size: 14px;
}
.picker {
  display: flex;
  flex-direction: column;
  max-height: 52vh;
  overflow: auto;
}

.picker__item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 2px;
  border-bottom: 1px solid var(--line);
  text-align: left;
}

.lib__tag {
  width: 26px;
  height: 26px;
  border-radius: 9px;
  background: rgba(var(--ink-rgb), 0.05);
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-2);
  flex: none;
}

.recent__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}
.cmp {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(var(--ink-rgb), 0.04);
}

.cmp--first {
  background: transparent;
  padding: 10px 2px;
  color: var(--text-2);
}

.cmp__sub {
  margin-top: 3px;
  color: var(--text-3);
}

.cmp__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 10px;
}

.cmp__grid > div {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.cmp__num {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.cmp__delta {
  font-size: 11px;
  font-weight: 500;
}

.cmp__delta.up {
  color: var(--success-ink);
}

.cmp__delta.down {
  color: var(--clay);
}

.cmp__text {
  margin-top: 8px;
  color: var(--text-2);
}
.live__cues {
  margin-top: 8px;
  padding: 9px 12px;
  border-radius: 12px;
  background: rgba(var(--ink-rgb), 0.035);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.live__cues-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.live__cues-line {
  color: var(--text-2);
  line-height: 1.45;
  flex: 1;
  min-width: 0;
}
.live__cues-toggle {
  flex: none;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  padding: 4px 2px;
  min-height: 44px;
  text-decoration: underline;
  text-underline-offset: 3px;
  white-space: nowrap;
}
.live__cues-detail {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--line);
}

</style>
