/** 训练会话：开练、记组、补录、更正与删除。 */
import type { Session, SessionExercise, SetRecord } from '../domain/types';
import { buildWarmup } from '../domain/warmup';
import { businessDate } from '../domain/units';
import { activeSession, hasSessionRecords, lastExerciseSets, lastExerciseSetsById } from '../domain/metrics';
import { lookupExercise } from '../content/exercises';
import {
  buildBackfill,
  changeSessionDate,
  discardedSession,
  liveSessions,
  locateSessionSet,
  restoreTombstone,
  skipRemainingSets,
  tombstone,
  updateSet,
  type BackfillInput,
} from '../domain/amend';
import { creditedSessionForOccurrence } from '../domain/week';
import { allocateSupersetId, pruneSupersets, restSecondsAfterSet, shouldStartRestAfterSet, toggleSupersetWithNeighbor } from '../domain/supersets';
import { mondayOf } from '../domain/plan';
import { defaultPlanExercise, isPlaceholderDay } from '../domain/template';
import { validateSetForExercise, workSetDefaults } from '../domain/tracking';
import { guidanceHistory } from '../domain/load-guidance';
import {
  state,
  schedulePersist,
  flush,
  uid,
  nextId,
  createSessionRecord,
  planOccurrenceForDay,
  resolveTemplate,
} from './runtime';

/** 老调用只传动作库 ID 时，只接受唯一命中，避免改到另一个同名动作。 */
function exerciseBlock(session: Session, exerciseId: string, blockId?: string): SessionExercise | undefined {
  if (blockId !== undefined) return session.exercises.find(e => e.id === blockId && e.exerciseId === exerciseId);
  const matches = session.exercises.filter(e => e.exerciseId === exerciseId);
  return matches.length === 1 ? matches[0] : undefined;
}

function recentSets(sessionId: string, exerciseId: string) {
  return lastExerciseSets(guidanceHistory(state.sessions), exerciseId, sessionId);
}

type WorkSetValues = Pick<SetRecord, 'loadGrams' | 'reps' | 'durationSeconds' | 'distanceMeters'>;
export type ExerciseWorkAction =
  | { kind: 'complete'; rows: readonly { id: string; values: Partial<WorkSetValues> }[] }
  | { kind: 'skip'; setIds: readonly string[] };

export const sessionSlice = {
  /**
   * 按模板某一天开始训练。
   *
   * 今日页的"开始训练"与训练页的"开始这一天"必须走同一条路径，
   * 否则两处预填逻辑会各自演化。原实现里今日页只做了跳转，
   * 用户点完还得再点一次，与"开始训练"的字面承诺不符。
   *
   * 另外：如果今天正好有这个训练日的安排，直接把会话**绑定**到该发生项。
   * 不绑定的话，结束训练时"计入周目标"没有默认匹配项，
   * 用户很容易漏勾，于是练完了周目标还是 0/4。
   */
  startSessionFromDay(dayId: string): Session | null {
    const tpl = state.activeTemplateId ? resolveTemplate(state.activeTemplateId) : null;
    const day = tpl?.days.find((d) => d.id === dayId);
    if (!tpl || !day) return null;
    if (isPlaceholderDay(day)) return null;
    const today = businessDate();
    // 同日避免重复开场；以前日期的草稿不占用今天。
    if (activeSession(state.sessions, today)) return null;
    const candidate = planOccurrenceForDay(state, tpl.id, day.id, today);
    // 已经被别的场次满足的项目不再绑定，否则两场训练会抢同一个计划项
    const taken = candidate && creditedSessionForOccurrence(state.sessions, candidate.id);
    const bound = taken ? null : candidate;
    const history = lastExerciseSetsById(guidanceHistory(state.sessions), day.exercises.map((ex) => ex.exerciseId), null);
    const session = createSessionRecord({
      id: nextId('s'),
      templateId: tpl.id,
      dayId: day.id,
      title: day.title,
      status: 'active',
      startedAt: new Date().toISOString(),
      endedAt: null,
      businessDate: today,
      restEndsAt: null,
      note: '',
      ...(bound ? { occurrenceId: bound.id } : {}),
      exercises: day.exercises.map((pe, i) => {
        // 用上次可比记录预填计划组，首次训练则留空
        const last = history.get(pe.exerciseId) ?? [];
        const top = last.reduce<number>((max, s) => Math.max(max, s.loadGrams ?? 0), 0);
        /*
         * 热身组：只在杠铃动作上生成。
         *
         * 模板里新手第一个动作就是杠铃深蹲，直接上工作组是受伤风险。
         * 哑铃/器械动作负载低、递增空间小，全部生成反而让录制页变长，
         * 用户会用"每组都要填"的印象把它关掉，等于白做。
         */
        const meta = lookupExercise(pe.exerciseId);
        const skipped = pe.skip === true;
        const warm = !skipped && top > 0 && meta?.equipment === '杠铃'
          ? buildWarmup({ workingGrams: top, isBarbell: true })
          : [];
        return {
          id: nextId('se'),
          exerciseId: pe.exerciseId,
          order: i,
          targetSets: pe.sets,
          repMin: pe.repMin,
          repMax: pe.repMax,
          restSeconds: pe.restSeconds,
          incrementGrams: pe.incrementGrams,
          ...(pe.supersetId ? { supersetId: pe.supersetId } : {}),
          sets: [
          // 热身组在前，标 kind: warmup——不计入容量与工作组的统计
          ...warm.map((w) => ({
            id: nextId('set'),
            kind: 'warmup' as const,
            status: 'planned' as const,
            loadGrams: w.loadGrams,
            reps: w.reps,
            durationSeconds: null,
            distanceMeters: null,
            rpe: null,
            completedAt: null,
          })),
          ...Array.from({ length: pe.sets }, (_, i) => {
            /*
             * 按"上次对应组"预填，而不是把上次最高重量铺满所有组。
             * 递增组 / 递减组 / 顶组+回退组时，铺满会让后面几组从一开始就错。
             * 上次组数不足时沿用最后一组；完全没有历史才用计划上的参考重量/时长。
             */
            const prev = last[i] ?? last[last.length - 1];
            const defaults = workSetDefaults(meta, prev, {
              reps: pe.repMin,
              loadGrams: pe.prescribedLoadGrams,
              durationSeconds: pe.prescribedDurationSeconds ?? pe.repMin,
            });
            return {
              id: nextId('set'),
              kind: 'work' as const,
              status: skipped ? 'skipped' as const : 'planned' as const,
              ...(skipped ? { skippedByPlan: true as const } : {}),
              ...defaults,
              ...(skipped ? { loadGrams: null, reps: null, durationSeconds: null, distanceMeters: null } : {}),
              rpe: null,
              completedAt: null,
            };
          }),
          ],
        };
      }),
    });
    return session;
  },

  createSession(session: Session): Session {
    if (!session.deletedAt && (session.status === 'active' || session.status === 'paused')) {
      const existing = activeSession(state.sessions, session.businessDate);
      if (existing) return existing;
    }
    return createSessionRecord(session);
  },

  findSession(id: string): Session | undefined {
    return state.sessions.find((s) => s.id === id);
  },

  updateSession(id: string, patch: Partial<Session>): void {
    const s = state.sessions.find((x) => x.id === id);
    if (!s) return;
    Object.assign(s, patch);
    schedulePersist();
  },

  addExerciseToSession(sessionId: string, ex: SessionExercise): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    ex.order = s.exercises.length;
    s.exercises.push(ex);
    schedulePersist();
  },

  /**
   * 换动作：按 11:28「替代后新建记录，原已完成组保留原动作」。
   * - 旧动作保留已完成的组（历史事实不消失）
   * - 旧动作未录的组转为 skipped
   * - 新增一个动作项承载新动作，从空组开始，不继承负荷
   */
  replaceExerciseInSession(sessionId: string, exerciseId: string, nextExerciseId: string, blockId?: string): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const target = exerciseBlock(s, exerciseId, blockId);
    if (!target) return;

    // 旧动作：保留完成组，其余标 skipped
    for (const set of target.sets) {
      if (set.status !== 'completed') set.status = 'skipped';
    }

    // 新动作：全新一组计划组
    const targetSets = Math.max(1, target.targetSets);
    const definition = lookupExercise(nextExerciseId);
    const history = recentSets(sessionId, nextExerciseId);
    const replanned = defaultPlanExercise(nextExerciseId);
    const compatible = lookupExercise(target.exerciseId)?.mode === definition?.mode;
    const repMin = compatible ? target.repMin : replanned.repMin;
    const repMax = compatible ? target.repMax : replanned.repMax;
    const groupId = target.supersetId;
    if (target.supersetId) delete target.supersetId;
    const next: typeof target = {
      id: uid('se'),
      exerciseId: nextExerciseId,
      order: target.order + 1,
      targetSets,
      repMin,
      repMax,
      restSeconds: target.restSeconds,
      incrementGrams: target.incrementGrams,
      ...(groupId ? { supersetId: groupId } : {}),
      sets: Array.from({ length: targetSets }, (_, i) => ({
        id: uid('set'),
        kind: 'work' as const,
        status: 'planned' as const,
        ...workSetDefaults(definition, history[i] ?? history.at(-1), {
          reps: repMin, durationSeconds: definition?.mode === 'duration' ? repMin : null,
        }),
        rpe: null,
        completedAt: null,
      })),
    };
    // 插到旧动作之后，并重排 order
    const at = s.exercises.indexOf(target);
    s.exercises.splice(at + 1, 0, next);
    s.exercises = pruneSupersets(s.exercises);
    s.exercises.forEach((x, i) => {
      x.order = i;
    });
    schedulePersist();
  },

  removeExerciseFromSession(sessionId: string, exerciseId: string, blockId?: string): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const target = exerciseBlock(s, exerciseId, blockId);
    if (!target) return;
    s.exercises = pruneSupersets(s.exercises.filter((x) => x.id !== target.id));
    s.exercises.forEach((x, i) => {
      x.order = i;
    });
    schedulePersist();
  },

  /** 与相邻动作组成或退出超级组。 */
  toggleSessionSuperset(sessionId: string, sessionExerciseId: string): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const index = s.exercises.findIndex((x) => x.id === sessionExerciseId);
    if (index < 0) return;
    const used = s.exercises.map((x) => x.supersetId).filter((id): id is string => Boolean(id));
    s.exercises = toggleSupersetWithNeighbor(s.exercises, index, allocateSupersetId(used));
    s.exercises.forEach((x, i) => {
      x.order = i;
    });
    schedulePersist();
  },

  async completeSet(sessionId: string, exerciseId: string, setId: string, patch: Partial<SetRecord>): Promise<boolean> {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s || s.deletedAt || (s.status !== 'active' && s.status !== 'paused')) return false;
    const set = locateSessionSet(s, exerciseId, setId)?.set;
    if (!set || set.status !== 'planned') return false;
    const before = { ...set };
    const beforeRest = s.restEndsAt;
    const now = Date.now();
    Object.assign(set, patch, { status: 'completed', completedAt: new Date(now).toISOString() });
    const seconds = shouldStartRestAfterSet(s.exercises, exerciseId, setId)
      ? restSecondsAfterSet(s.exercises, exerciseId, setId) : 0;
    // The record and its deadline are one durable change, even on instant navigation or reload.
    s.restEndsAt = seconds > 0 ? new Date(now + seconds * 1000).toISOString() : null;
    schedulePersist();
    if (await flush()) return true;
    s.restEndsAt = beforeRest;
    Object.assign(set, before);
    return false;
  },

  /** Finish only this block's pending work. Validate the entire reviewed batch before touching a set. */
  async resolveExerciseWork(
    sessionId: string, blockId: string, action: ExerciseWorkAction,
  ): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
    const fail = (error: string) => ({ ok: false as const, error });
    const s = state.sessions.find(item => item.id === sessionId);
    if (!s || s.deletedAt || (s.status !== 'active' && s.status !== 'paused')) {
      return fail('这场训练已结束或已变更，未记录任何组。');
    }
    const ex = s.exercises.find(block => block.id === blockId);
    if (!ex) return fail('找不到当前动作，未记录任何组。');
    const pending = ex.sets.filter(set => set.kind !== 'warmup' && set.status === 'planned');
    const ids = action.kind === 'complete' ? action.rows.map(row => row.id) : action.setIds;
    const expected = new Set(ids);
    if (!pending.length || pending.length !== ids.length || expected.size !== ids.length
        || pending.some(set => !expected.has(set.id))) {
      return fail('本动作的待录组已变化，请重新核对。');
    }

    const next = new Map<string, WorkSetValues>();
    if (action.kind === 'complete') {
      const exercise = lookupExercise(ex.exerciseId);
      if (!exercise) return fail('不了解该动作的计量方式，未记录任何组。');
      for (const row of action.rows) {
        // Do not take fields like kind, completion, or rpe from a UI patch.
        const values = workSetDefaults(exercise, row.values);
        if (!validateSetForExercise(exercise, { ...pending[0]!, ...values }).ok) {
          return fail('有工作组缺少有效数据，未记录任何组。');
        }
        next.set(row.id, values);
      }
    }

    const before = pending.map(set => ({ ...set }));
    const beforeRest = s.restEndsAt;
    const now = Date.now();
    if (action.kind === 'complete') {
      const completedAt = new Date(now).toISOString();
      for (const set of pending) Object.assign(set, next.get(set.id), { status: 'completed', completedAt });
      const last = pending.at(-1)!;
      const seconds = shouldStartRestAfterSet(s.exercises, ex.exerciseId, last.id)
        ? restSecondsAfterSet(s.exercises, ex.exerciseId, last.id) : 0;
      s.restEndsAt = seconds > 0 ? new Date(now + seconds * 1000).toISOString() : null;
    } else {
      // Explicit skips are not training facts, do not start another rest timer.
      for (const set of pending) set.status = 'skipped';
    }
    schedulePersist();
    if (await flush()) return { ok: true, count: pending.length };
    for (const [index, set] of pending.entries()) Object.assign(set, before[index]);
    s.restEndsAt = beforeRest;
    return fail('未能保存，本动作的待录组保持原样，请重试。');
  },

  discardSession(sessionId: string, emptyOnly = false): string | null {
    const session = state.sessions.find(s => s.id === sessionId);
    if (!session || session.deletedAt || (session.status !== 'active' && session.status !== 'paused')) {
      return '这场训练已结束或已被修改，请重新查看';
    }
    if (emptyOnly && hasSessionRecords(session)) return '这场训练已有记录，请先核对，不会自动放弃';
    state.sessions = state.sessions.map(s => s.id === sessionId ? discardedSession(s, new Date().toISOString()) : s);
    schedulePersist();
    return null;
  },

  async finishSession(sessionId: string, occurrenceId: string | null): Promise<boolean> {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s || s.deletedAt || (s.status !== 'active' && s.status !== 'paused')) return false;
    const before = JSON.parse(JSON.stringify(s)) as Session;
    Object.assign(s, { status: 'completed', endedAt: new Date().toISOString(), restEndsAt: null,
      occurrenceId: occurrenceId ?? undefined, goalCreditConfirmed: occurrenceId !== null });
    schedulePersist();
    if (await flush()) return true;
    delete s.occurrenceId;
    delete s.goalCreditConfirmed;
    Object.assign(s, before);
    return false;
  },

  /**
   * 重开一场已结束的训练（"部分完成 → 继续这场"）。
   *
   * 结束判定改成有刻度之后，练了 1/16 组会被标成部分完成；
   * 这时用户需要能回到同一场继续记，而不是另开一场把数据拆成两半。
   */
  reopenSession(sessionId: string): string | null {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return '找不到这场训练';
    if (s.deletedAt) return '这场训练已删除，先恢复再继续';
    const today = businessDate();
    const blocker = [activeSession(state.sessions, today), activeSession(state.sessions, s.businessDate)]
      .some(live => live && live.id !== s.id);
    if (blocker) return '请先结束正在进行的训练';
    if (s.status === 'active' || s.status === 'paused') return null;
    s.status = 'active';
    s.endedAt = null;
    schedulePersist();
    return null;
  },

  skipSet(sessionId: string, exerciseId: string, setId: string): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s || s.deletedAt || (s.status !== 'active' && s.status !== 'paused')) return;
    const set = locateSessionSet(s, exerciseId, setId)?.set;
    if (!set || set.status !== 'planned') return;
    set.status = 'skipped';
    schedulePersist();
  },

  /**
   * 撤销已完成或恢复跳过的一组，回到"未记录"。
   *
   * 训练中的误触是高频事件（手套、汗、单手），而原来没有任何回溯入口：
   * 用户只能带着错数练完再进历史逐组修正，或直接放弃整场。
   * 数值保留，撤销后仍是原来的重量/次数，改一个就能重新勾。
   */
  undoSet(sessionId: string, exerciseId: string, setId: string): string | null {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return '找不到这场训练';
    if (s.deletedAt) return '这场训练已删除，先恢复再继续';
    if (s.status !== 'active' && s.status !== 'paused') return '训练已结束，请到历史里修改';
    const set = locateSessionSet(s, exerciseId, setId)?.set;
    if (!set) return '找不到这一组';
    if (set.status === 'planned') return null;
    set.status = 'planned';
    delete set.skippedByPlan;
    set.completedAt = null;
    set.rpe = null;
    schedulePersist();
    return null;
  },

  addSet(sessionId: string, exerciseId: string, blockId?: string): void {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return;
    const ex = exerciseBlock(s, exerciseId, blockId);
    if (!ex) return;
    const work = ex.sets.filter(set => set.kind !== 'warmup' && set.status !== 'skipped');
    const last = work.filter(set => set.status === 'completed').at(-1) ?? work.at(-1) ?? recentSets(sessionId, exerciseId).at(-1);
    const definition = lookupExercise(exerciseId);
    ex.sets.push({
      id: uid('set'),
      kind: 'work',
      status: 'planned',
      ...workSetDefaults(definition, last, { reps: ex.repMin, durationSeconds: definition?.mode === 'duration' ? ex.repMin : null }),
      rpe: null,
      completedAt: null,
    });
    ex.targetSets += 1;
    schedulePersist();
  },

  // ---------- 训练更正 / 补录 ----------

  getSession(id: string): Session | undefined {
    return state.sessions.find((s) => s.id === id);
  },

  /** 响应式单场查询：视图里用 computed 包裹后，数组被替换时会正确重算。 */
  sessionById(id: string): Session | null {
    return state.sessions.find((s) => s.id === id) ?? null;
  },

  /** 可编辑/可删除的场次：过滤 tombstone 后展示。 */
  visibleSessions(): Session[] {
    return liveSessions([...state.sessions]);
  },

  backfillSession(input: BackfillInput): string | null {
    const result = buildBackfill(input, businessDate(), uid);
    if (result.issue) return result.issue;
    if (result.session) state.sessions.push(result.session);
    schedulePersist();
    return null;
  },

  amendSessionDate(sessionId: string, nextDate: string): string | null {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return '找不到这场训练';
    const result = changeSessionDate(s, nextDate, mondayOf, businessDate());
    if (result.issue) return result.issue;
    if (result.session) {
      state.sessions = state.sessions.map((x) => (x.id === sessionId ? result.session! : x));
    }
    schedulePersist();
    return null;
  },

  editSet(sessionId: string, exerciseId: string, setId: string, patch: Partial<SetRecord>): string | null {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return '找不到这场训练';
    const result = updateSet(s, exerciseId, setId, patch);
    if (result.issue) return result.issue;
    if (result.session) {
      state.sessions = state.sessions.map((x) => (x.id === sessionId ? result.session! : x));
    }
    schedulePersist();
    return null;
  },

  /**
   * 按本次工作重量重新生成热身组。
   *
   * 自动热身只在"有历史重量 + 杠铃动作"时生成；首次训练、临时改重量、
   * 哑铃/器械动作都没有热身。这里给用户一个显式入口：用当前第一组工作重量
   * 生成/更新尚未开始的热身组，已开始的热身组不允许覆盖。
   */
  replaceWarmups(sessionId: string, exerciseId: string, workingGrams: number, blockId?: string): string | null {
    const s = state.sessions.find((x) => x.id === sessionId);
    if (!s) return '找不到这场训练';
    const ex = exerciseBlock(s, exerciseId, blockId);
    if (!ex) return '找不到这个动作';
    if (ex.sets.some((st) => st.kind === 'warmup' && st.status === 'completed')) {
      return '已有完成的热身组，不能重新生成';
    }
    const meta = lookupExercise(exerciseId);
    const warm = buildWarmup({ workingGrams, isBarbell: meta?.equipment === '杠铃' });
    if (!warm.length) return '这个重量还不需要热身组';
    const work = ex.sets.filter((st) => st.kind !== 'warmup');
    ex.sets = [
      ...warm.map((w) => ({
        id: nextId('set'),
        kind: 'warmup' as const,
        status: 'planned' as const,
        loadGrams: w.loadGrams,
        reps: w.reps,
        durationSeconds: null,
        distanceMeters: null,
        rpe: null,
        completedAt: null,
      })),
      ...work,
    ];
    schedulePersist();
    return null;
  },

  deleteSession(sessionId: string): void {
    state.sessions = state.sessions.map((s) =>
      s.id === sessionId ? tombstone(s) : s,
    );
    schedulePersist();
  },

  restoreSession(sessionId: string): void {
    state.sessions = state.sessions.map((s) =>
      s.id === sessionId ? restoreTombstone(s) : s,
    );
    schedulePersist();
  },

  skipRemaining(sessionId: string): void {
    state.sessions = state.sessions.map((s) =>
      s.id === sessionId ? skipRemainingSets(s) : s,
    );
    schedulePersist();
  },

  /** 自报完成：把没有组记录的场次标记为本人确认。 */
  markSelfReported(sessionId: string): void {
    state.sessions = state.sessions.map((s) =>
      s.id === sessionId ? { ...s, completionBasis: 'selfReported' as const } : s,
    );
    schedulePersist();
  },
};
