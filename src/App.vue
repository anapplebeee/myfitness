<script setup lang="ts">
import { computed, defineAsyncComponent, h, nextTick, onErrorCaptured, onMounted, onUnmounted, reactive, ref } from 'vue';
import type { Component } from 'vue';
import TodayView from './views/TodayView.vue';
import OnboardingView from './views/OnboardingView.vue';
import TabBar from './components/TabBar.vue';
import ToastHost from './components/ToastHost.vue';
import { store } from './store/appStore';
import { downloadBackup } from './lib/downloadBackup';
import { installPersistLifecycle } from './store/persistLifecycle';
import { businessDate, shortDate, weekdayLabel } from './domain/units';
import { ROUTES, type NavigatePayload, type Route } from './types/nav';
import { immersive } from './composables/useImmersive';
import { editingTemplateId, editingTemplateDraft, closeTemplateEditor, closeLive, closeSession, openSessionId, liveSessionId } from './composables/useOverlay';
import { clearIntent, forgetArrival, originOf, setIntent } from './composables/useNavigation';
import { useReminders } from './composables/useReminders';
import { installWorkoutSurface } from './composables/useWorkoutSurface';
import { installNativeAppLifecycle } from './composables/nativeAppLifecycle';
import { replaceBackTrapWithRoute, requestBack, resetBackLayers, setBackFallback } from './composables/useBackLayer';
import { useEdgeSwipeBack } from './composables/useEdgeSwipeBack';
import { useTabSwipe } from './composables/useTabSwipe';
import { appCrashMessage, clearAppCrash } from './lib/appCrash';
import { KEYS } from './store/storageKeys';

/*
 * 首屏只同步加载今日页与引导页。
 *
 * 原先 11 个视图全部静态 import，生产包打成单一 436KB JS；
 * 打开应用就要解析训练现场、饮食库、教练页这些此刻用不到的代码。
 * 其余标签页和全屏 overlays 改为异步块，启动后再预取，切页通常已经在缓存里。
 */
const PaneLoading: Component = {
  name: 'PaneLoading',
  render: () => h('div', { class: 'pane-loading', 'aria-busy': 'true' }, '加载中…'),
};

const loadTrainView = () => import('./views/TrainView.vue');
const loadPlanView = () => import('./views/PlanView.vue');
const loadFoodView = () => import('./views/FoodView.vue');
const loadCoachView = () => import('./views/CoachView.vue');
const loadProfileView = () => import('./views/ProfileView.vue');
const loadDataView = () => import('./views/DataView.vue');
const loadTemplateEditorView = () => import('./views/TemplateEditorView.vue');
const loadSessionDetailView = () => import('./views/SessionDetailView.vue');
const loadLiveWorkout = () => import('./components/LiveWorkout.vue');

const asyncPane = (loader: () => Promise<{ default: Component }>) =>
  defineAsyncComponent({ loader, loadingComponent: PaneLoading, delay: 120 });

const TrainView = asyncPane(loadTrainView);
const PlanView = asyncPane(loadPlanView);
const FoodView = asyncPane(loadFoodView);
const CoachView = asyncPane(loadCoachView);
const ProfileView = asyncPane(loadProfileView);
const DataView = asyncPane(loadDataView);
const TemplateEditorView = asyncPane(loadTemplateEditorView);
const SessionDetailView = asyncPane(loadSessionDetailView);
const LiveWorkout = asyncPane(loadLiveWorkout);

function runWhenIdle(fn: () => void, timeoutMs: number): void {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(fn, { timeout: timeoutMs });
  } else {
    window.setTimeout(fn, Math.min(timeoutMs, 600));
  }
}

function prefetchSecondaryViews(): void {
  // 预取失败（网络中断或旧版本块已下线）不应打断当前页；真正进入时仍由错误边界处理。
  runWhenIdle(() => {
    void Promise.allSettled([loadTrainView(), loadFoodView(), loadLiveWorkout()]);
  }, 1200);
  runWhenIdle(() => {
    void Promise.allSettled([
      loadPlanView(), loadCoachView(), loadProfileView(), loadDataView(),
      loadTemplateEditorView(), loadSessionDetailView(),
    ]);
  }, 3000);
}

const route = ref<Route>('today');
const booted = ref(false);
const recoveryBusy = ref(false);
const recoveryMsg = ref('');
const confirmReset = ref(false);

async function recoverFromBackup(): Promise<void> {
  if (recoveryBusy.value) return;
  recoveryBusy.value = true;
  recoveryMsg.value = '';
  const error = await store.recoverFromLatestBackup();
  recoveryBusy.value = false;
  if (error && store.initError.value) recoveryMsg.value = error;
}

async function resetLocalData(): Promise<void> {
  if (recoveryBusy.value) return;
  recoveryBusy.value = true;
  recoveryMsg.value = '';
  confirmReset.value = false;
  await store.resetLocalData();
  recoveryBusy.value = false;
  if (store.initError.value) recoveryMsg.value = store.initError.value;
}

function downloadRawLocalState(): void {
  const raw = store.rawLocalState();
  if (!raw) {
    recoveryMsg.value = '本机没有可下载的原始状态副本';
    return;
  }
  try {
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    try {
      link.href = url;
      link.download = `myfit-raw-state-${businessDate()}.json`;
      document.body.appendChild(link);
      link.click();
      recoveryMsg.value = '已生成原始数据文件，可交给技术支持排查';
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch {
    recoveryMsg.value = '无法生成原始数据文件';
  }
}
const motionPreference = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const reducedMotion = ref(motionPreference?.matches ?? false);
function syncMotionPreference(): void {
  reducedMotion.value = motionPreference?.matches ?? false;
  if (reducedMotion.value && drag.phase === 'animating') finishSwipe();
}

function routeFromHash(): Route {
  const raw = window.location.hash.replace('#', '') as Route;
  return ROUTES.includes(raw) ? raw : 'today';
}

function onHashChange(): void {
  // 路由已经变了，说明哨兵没拦住（例如外部直接改 hash、浏览器前进后退），
  // 残留的浮层记录必须清掉，否则后面的返回会被它吃掉。
  const target = routeFromHash();
  if (target === route.value) return;
  const from = route.value;
  resetBackLayers();
  clearIntent();
  const returnToWeek = from === 'plan' && target === 'today' && originOf('plan') === 'today';
  contextHop.value = returnToWeek;
  if (returnToWeek) {
    forgetArrival('plan');
    setIntent({ to: 'today', focus: { kind: 'today-week' } });
  }
  // 已经离开当前标签：它的"来处"被这次返回消费掉；来源标签自己的返回链保留，
  // 这样「我的 → 教练 → 训练」连续返回才能逐级回到「我的」。
  forgetArrival(from);
  route.value = target;
}

let dayTimer = 0;
let uninstallNative: (() => void) | undefined;
let uninstallPersist: (() => void) | undefined;
let surface: ReturnType<typeof installWorkoutSurface>;

/*
 * 多标签页写入提示。
 *
 * 同步写整份状态是"后写覆盖先写"：两个标签页同时记录时，旧内存状态会把
 * 另一边的修改盖掉。这里监听 localStorage 的 storage 事件（只在其他标签页
 * 写入时触发），提示用户重新加载，而不是静默丢数据。
 */
function onStorage(event: StorageEvent): void {
  if (event.key === KEYS.state && event.newValue) otherTabUpdate.value = true;
}

function reloadForOtherTab(): void {
  window.location.reload();
}

onMounted(async () => {
  route.value = routeFromHash();
  prefetchSecondaryViews();
  /*
   * 本地提醒：读一次通知权限，已授权就按设置排好。
   * 失败不影响主流程（网页版可能被拒绝，原生可能未装插件）。
   */
  const { setupReminders, resumeReminders } = useReminders();
  void setupReminders();
  surface = installWorkoutSurface();
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('storage', onStorage);
  motionPreference?.addEventListener?.('change', syncMotionPreference);

  /*
   * 切到后台时把防抖窗口里还未落盘的写入立刻提交。
   * 必须等 store.init 完成（ready）才写，避免启动过程中把尚未加载的内存种子写穿本地库。
   */
  uninstallPersist = installPersistLifecycle(
    () => store.ready.value && !store.initError.value,
    () => store.flushPending(),
  );

  /*
   * 安卓返回键。
   *
   * Capacitor 的 Activity 默认**不拦截**返回键：真机实测按下返回，
   * 有面板打开时也是整个应用退出（回到桌面），用户会以为"数据没了"。
   * 必须注册 backButton 监听，把决定权拿回 JS：
   * 先关浮层 → 再退路由 → 都没有才最小化。
   */
  uninstallNative = installNativeAppLifecycle({
    back: requestBack,
    resume() {
      syncDayStamp();
      void surface?.resume();
      void resumeReminders();
    },
    pause() {
      if (store.ready.value && !store.initError.value) void store.flushPending();
    },
  });

  /*
   * 跨天检查：回到前台时立刻对一次，前台停留时每分钟对一次。
   * 只在真正跨天时换 key，平时不影响缓存命中。
   */
  document.addEventListener('visibilitychange', syncDayStamp);
  window.addEventListener('pageshow', syncDayStamp);
  dayTimer = window.setInterval(syncDayStamp, 60_000);

  await store.init();
  booted.value = true;
});

onUnmounted(() => {
  surface?.stop();
  uninstallPersist?.();
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('storage', onStorage);
  motionPreference?.removeEventListener?.('change', syncMotionPreference);
  document.removeEventListener('visibilitychange', syncDayStamp);
  window.removeEventListener('pageshow', syncDayStamp);
  if (dayTimer) window.clearInterval(dayTimer);
  uninstallNative?.();
});

/*
 * 顶栏日期必须挂在 dayStamp 上，而不是 setup 时算出的常量。
 * 原来写成常量：跨过午夜后标题栏仍显示昨天，
 * 「今天」到底是哪天在 UI 上出现了两个互相矛盾的答案。
 */
const dateLabel = computed(() => `${shortDate(dayStamp.value)} · ${weekdayLabel(dayStamp.value)}`);
const greeting = computed(() => {
  // 防御读取：档案字段可能来自异常导入/旧数据，根组件渲染不能因此抛错。
  const raw: unknown = store.state.profile?.name;
  const name = typeof raw === 'string' ? raw.trim() : '';
  return name ? name.slice(0, 1) : '你';
});

function viewFor(r: Route) {
  switch (r) {
    case 'train':
      return TrainView;
    case 'plan':
      return PlanView;
    case 'coach':
      return CoachView;
    case 'food':
      return FoodView;
    case 'me':
      return ProfileView;
    case 'data':
      return DataView;
    default:
      return TodayView;
  }
}

const view = computed(() => viewFor(route.value));

/**
 * 标签顺序。滑动切页与切换动画方向都按它算。
 * 放在 go() 之前：go 需要用它判断"往左还是往右"。
 */
const TAB_ORDER: Route[] = ['today', 'train', 'food', 'me'];

/** 邻页占位的标题（拖拽时只显示这个，不挂载整页）。 */
const TAB_LABELS: Record<string, string> = {
  today: '今日',
  train: '训练',
  plan: '周目标',
  food: '饮食',
  coach: '教练',
  me: '我的',
};

function tabLabel(target: Route): string {
  return TAB_LABELS[target] ?? '';
}

/** 底栏只保留四个入口；周目标/教练/数据仍可深链打开，高亮其所属父级。 */
function tabParent(r: Route): Route {
  if (r === 'plan') return 'today';
  if (r === 'coach' || r === 'data') return 'me';
  return r;
}
const tabActive = computed(() => tabParent(route.value));

const demoBannerDismissed = ref(false);
const otherTabUpdate = ref(false);

/** 切页动画方向；非标签路由（数据页等）用 none，保留原来的上浮淡入。 */
const slideDir = ref<'next' | 'prev' | 'none'>('none');
/**
 * 拖拽提交时抑制切页动画。
 *
 * 松手时页面已经整屏推出去了，再叠一次 slide 进场会先闪回原位再滑一次。
 * 抑制后由"推出"这一下独自承担动效。
 */
const suppressSlide = ref(false);
const contextHop = ref(false);
const transitionName = computed(() =>
  contextHop.value ? 'context' : slideDir.value === 'none' ? 'rise' : `slide-${slideDir.value}`,
);
const SWIPE_SETTLE_MS = 180;

/*
 * 跟手拖拽：拖动时当前页与邻页并排跟手指走，
 * 松手过阈值就先播完推挤动画再提交路由，不够就回弹。
 */
const stageEl = ref<HTMLElement | null>(null);
const drag = reactive({
  phase: 'idle' as 'idle' | 'dragging' | 'animating',
  dir: 'next' as 'next' | 'prev',
  dx: 0,
  neighbor: null as Route | null,
  paneW: 0,
  commit: false,
});

/*
 * 跨天兜底。
 *
 * KeepAlive 让页面常驻，setup 里算的"今天"就不会再更新了：
 * 过了午夜还开着 App，今日页会一直显示昨天的计划。
 * 这里盯业务日期，一变就换组件 key，让缓存自然失效。
 */
const dayStamp = ref(businessDate());
function syncDayStamp(): void {
  const today = businessDate();
  if (today !== dayStamp.value) dayStamp.value = today;
}

const neighborOf = (dir: 'next' | 'prev'): Route | null => {
  const i = TAB_ORDER.indexOf(route.value);
  const j = dir === 'next' ? i + 1 : i - 1;
  return j >= 0 && j < TAB_ORDER.length ? TAB_ORDER[j]! : null;
};

const paneStyleCurrent = computed(() => {
  /*
   * 空闲时**不给** transform。
   *
   * 只要元素带了 transform（甚至只有 will-change: transform），
   * 它就会成为 position: fixed 后代的包含块——所有底部弹层会以它为准定位，
   * 结果就是超出屏幕、被底部导航盖住。实测踩过：月历面板高 1081px、视口 844px。
   */
  if (drag.phase === 'idle' || reducedMotion.value) return {};
  const x =
    drag.phase === 'animating' && drag.commit ? (drag.dir === 'next' ? -drag.paneW : drag.paneW) : drag.dx;
  return { transform: `translateX(${x}px)` };
});

const paneStyleNeighbor = computed(() => {
  if (drag.phase === 'animating' && drag.commit) return { transform: 'translateX(0)' };
  return { transform: `translateX(calc(${drag.dir === 'next' ? '100%' : '-100%'} + ${drag.dx}px))` };
});

/**
 * 切换标签。
 *
 * 接受两种写法：
 *   go('train')                     —— 纯切换（底部标签栏用，不带来源）
 *   go({ to, from, focus })         —— 带意图的跳转（页面内链接用）
 *
 * 带 from 的跳转会被记住，目的地的返回键优先回到来源，
 * 而不是一路退到应用外。这样"今日 → 训练 → 返回"才是直觉的。
 */
function go(next: NavigatePayload, withoutMotion = false): void {
  const target: Route = typeof next === 'string' ? next : next.to;
  // 点标签能中断一次尚未结束的滑动，不能被旧手势的定时器切回去。
  resetSwipe();
  suppressSlide.value = withoutMotion;
  // 详情入口由目的页一次定位，避免离开前先把原页面瞬移到顶部。
  contextHop.value = typeof next !== 'string' && (next.focus?.kind === 'week' || next.focus?.kind === 'today-week');

  // 方向：按标签顺序判断，左滑（下一页）新页从右进，右滑反之
  const fromIdx = TAB_ORDER.indexOf(route.value);
  const toIdx = TAB_ORDER.indexOf(target);
  slideDir.value =
    fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx
      ? toIdx > fromIdx
        ? 'next'
        : 'prev'
      : 'none';

  if (typeof next === 'string') clearIntent();
  if (typeof next === 'string' || !next.from) forgetArrival(target);
  if (typeof next !== 'string') setIntent(next);

  route.value = target;
  if (window.location.hash.replace('#', '') !== target && !replaceBackTrapWithRoute('#' + target)) {
    window.location.hash = target;
  }
  // 路由动画由入场接管，不额外滚动旧页面。
  if (!contextHop.value) window.scrollTo({ top: 0, behavior: 'auto' });
  if (withoutMotion) void nextTick(() => { suppressSlide.value = false; });
}

/** 点标题：非今日页回今日；已在今日页就滚到顶部。 */
function tapBrand(): void {
  if (route.value !== 'today') {
    go('today');
    return;
  }
  window.scrollTo({ top: 0, behavior: motionPreference?.matches ? 'auto' : 'smooth' });
}

/**
 * 没有浮层可关时的返回兜底。
 *
 * 优先级：
 *   1. 这个标签是"从别处跳来的" → 回跳来的地方
 *      （今日 →「全部」→ 训练，返回应该回今日，而不是退出应用）
 *   2. 否则交给浏览器后退（与安卓返回键同一条路径）
 *   3. 今日页不处理，交给系统（安卓退出应用）
 *
 * 来源记录对应的都是真实压栈的 hash 跳转，所以统一走 history.back()：
 * 既让历史指针真正后退（不会越返越积、也不会在 PWA 里被浏览器返回到刚离开的页面），
 * 又由 onHashChange 统一处理来源清理和「周目标 → 今日」的焦点归还。
 * 不要再用 go(origin) 兜底——那会清掉来源页自己的来源记录并再压一条历史，
 * 链式跳转连续返回时会在两个页面之间打乒乓。
 */
setBackFallback(() => {
  if (!originOf(route.value) && route.value === 'today') return false;
  window.history.back();
  return true;
});

// 边缘滑动返回：系统手势之外的补充（iOS 独立 PWA、桌面浏览器）

/*
 * 全局错误边界。
 *
 * 没有它时，任何一个视图在渲染中抛错都会让整个应用白屏——
 * 用户既看不到错误，也无法导出数据（导出入口在「我的」里），
 * 等于把本地数据锁死在白屏后面。
 *
 * 这里捕获后显示一个可操作的兜底页：至少能导出备份、能回到今日重试。
 */
const crashMessage = appCrashMessage;
onErrorCaptured((err) => {
  crashMessage.value = err instanceof Error ? err.message : String(err);
  // 返回 false 阻止继续向上冒泡，避免重复记录
  return false;
});

const backupFeedback = ref('');
function exportAfterCrash(): void {
  backupFeedback.value = downloadBackup() ? '已生成导出文件，请检查下载。' : '无法生成备份，请稍后重试。';
}

function recoverFromCrash(target: 'today' | 'data'): void {
  // 全屏视图优先于路由。只清显示状态，保留进行中的训练，不重新挂载出错的浮层。
  closeTemplateEditor();
  closeLive();
  closeSession();
  backupFeedback.value = '';
  clearAppCrash();
  go(target);
}
useEdgeSwipeBack(() => {
  requestBack();
});

/**
 * 左右滑动切换标签页。
 *
 * 只在底部四个标签之间生效；训练中 / 会话详情 / 模板编辑时禁用，
 * 避免用户在横向滑动图表或拖拽时误切页。
 * 屏幕边缘 28px 让给返回手势，横向滚动容器（.scroll-x）不接管。
 */
let dragEndTimer: number | null = null;
function resetSwipe(): void {
  if (dragEndTimer !== null) {
    window.clearTimeout(dragEndTimer);
    dragEndTimer = null;
  }
  drag.phase = 'idle';
  drag.neighbor = null;
  drag.dx = 0;
  drag.commit = false;
}

function finishSwipe(): void {
  if (drag.phase !== 'animating') return;
  const target = drag.commit ? drag.neighbor : null;
  if (target) go(target, true);
  else resetSwipe();
}

function onSwipeTransitionEnd(event: TransitionEvent): void {
  if (event.propertyName === 'transform') finishSwipe();
}

onUnmounted(resetSwipe);

useTabSwipe({
  enabled: () =>
    TAB_ORDER.includes(route.value) &&
    !liveSessionId.value &&
    !openSessionId.value &&
    !editingTemplateId.value &&
    !store.initError.value &&
    store.state.onboarded &&
    drag.phase === 'idle',
  onNext: () => {
    const i = TAB_ORDER.indexOf(route.value);
    const next = TAB_ORDER[i + 1];
    if (next) go(next);
  },
  onPrev: () => {
    const i = TAB_ORDER.indexOf(route.value);
    const prev = TAB_ORDER[i - 1];
    if (prev) go(prev);
  },
  onDragStart: (dir) => {
    const neighbor = neighborOf(dir);
    // 没有邻页（已在最左/最右）就不跟手，保持原样
    if (!neighbor) return;
    drag.phase = 'dragging';
    drag.dir = dir;
    drag.dx = 0;
    drag.commit = false;
    drag.neighbor = neighbor;
    drag.paneW = stageEl.value?.getBoundingClientRect().width || window.innerWidth;
  },
  onDragMove: (dx) => {
    if (drag.phase !== 'dragging' || reducedMotion.value) return;
    // 限制在锁定方向内跟手，避免反向回拖越过 0 露出空白背景
    drag.dx = drag.dir === 'next' ? Math.min(0, dx) : Math.max(0, dx);
  },
  onDragEnd: (dx, dir, velocity = 0) => {
    if (drag.phase !== 'dragging') return;
    const width = drag.paneW || window.innerWidth;
    // 远端修过误触发，保留更保守的距离阈值；本地补上轻快甩动（flick）
    const threshold = Math.max(70, width * 0.22);
    const sameDir = dir === 'next' ? dx < 0 : dx > 0;
    const absDx = Math.abs(dx);
    const shouldSwitch = sameDir && (absDx > threshold || (velocity >= 0.35 && absDx >= 34));
    if (reducedMotion.value) {
      const target = shouldSwitch ? drag.neighbor : null;
      if (target) go(target, true);
      else resetSwipe();
      return;
    }
    drag.commit = shouldSwitch;
    drag.phase = 'animating';
    drag.dx = shouldSwitch ? (dir === 'next' ? -width : width) : 0;
    // 主路径以 transitionend 为准；无位移、系统取消过渡时才走兜底。
    dragEndTimer = window.setTimeout(finishSwipe, SWIPE_SETTLE_MS + 70);
  },
  onDragCancel: resetSwipe,
});
</script>

<template>
  <!--
    崩溃兜底：渲染出错时不白屏，至少能导出数据或回今日重试。
    用 v-if/v-else 而不是覆盖层，避免坏掉的树继续参与渲染。
  -->
  <div v-if="crashMessage" class="shell crash">
    <div class="shell__inner crash__inner">
      <p class="label">出了点问题</p>
      <h1 class="h1">这一页没能显示出来</h1>
      <p class="small crash__msg">
        可以先备份已载入的记录，再回到今日。未保存的输入可能不在备份里。
      </p>
      <div class="card crash__detail">
        <p class="label">错误信息</p>
        <p class="tiny">{{ crashMessage }}</p>
      </div>
      <button class="btn btn--action btn--block btn--lg" @click="recoverFromCrash('today')">回到今日</button>
      <template v-if="booted && store.ready.value && !store.initError.value && store.state.onboarded">
        <button v-if="route !== 'data'" class="btn btn--ghost btn--block" style="margin-top: 10px" @click="recoverFromCrash('data')">
          打开数据与备份
        </button>
        <button class="btn btn--ghost btn--block" style="margin-top: 10px" @click="exportAfterCrash">直接下载备份</button>
        <p v-if="backupFeedback" class="small" role="status">{{ backupFeedback }}</p>
      </template>
    </div>
  </div>
  <div v-else class="shell" :class="{ 'shell--immersive': immersive }">
    <div class="shell__inner">
      <!-- 训练中隐藏全局顶栏：把 70px 还给"这一组"和"还剩几组" -->
      <header v-if="!liveSessionId && !editingTemplateId" class="topbar">
        <!-- 标题可点：回到今日页；已经在今日页时滚到顶部 -->
        <button class="brand" type="button" aria-label="回到今日" @click="tapBrand">
          <span class="brand__mark">My</span>
          <span class="brand__text">
            <span class="brand__name">MyFit</span>
            <span class="brand__sub">{{ dateLabel }}</span>
          </span>
        </button>
        <div class="topbar__right">
          <!-- 本机存储收成状态点，不再每页占一颗大绿胶囊 -->
          <button
            class="sync-dot"
            type="button"
            aria-label="数据保存在本机，打开数据与备份"
            @click="go('data')"
          >
            <span class="sync-dot__mark" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div
        v-if="store.state.demoMode && !demoBannerDismissed && !liveSessionId && !editingTemplateId"
        class="demo-banner"
        role="status"
      >
        <p>当前是示例数据，不是你自己的记录。</p>
        <div class="demo-banner__actions">
          <button type="button" class="demo-banner__link" @click="go('data')">去处理</button>
          <button type="button" class="demo-banner__close" aria-label="关闭示例数据提示" @click="demoBannerDismissed = true">✕</button>
        </div>
      </div>

      <div
        v-if="otherTabUpdate && !liveSessionId && !editingTemplateId"
        class="demo-banner"
        role="status"
      >
        <p>数据已在其他标签页更新。继续在此页保存可能覆盖那边的修改。</p>
        <div class="demo-banner__actions">
          <button type="button" class="demo-banner__link" @click="reloadForOtherTab">重新加载</button>
          <button type="button" class="demo-banner__close" aria-label="关闭多标签页提示" @click="otherTabUpdate = false">✕</button>
        </div>
      </div>

      <section v-if="booted && store.initError.value" class="card boot-error" role="alert">
        <h2 class="h2">无法安全读取本地数据</h2>
        <p class="small">{{ store.initError.value }}</p>
        <p v-if="recoveryMsg" class="small" role="status">{{ recoveryMsg }}</p>
        <div class="row gap-10" style="flex-wrap: wrap; margin-top: 12px">
          <button class="btn btn--primary" :disabled="recoveryBusy" @click="store.init()">重试读取</button>
          <button class="btn btn--ghost" :disabled="recoveryBusy" @click="recoverFromBackup">从自动备份恢复</button>
          <button class="btn btn--ghost" @click="downloadRawLocalState">下载原始数据</button>
          <button v-if="!confirmReset" class="btn btn--danger" :disabled="recoveryBusy" @click="confirmReset = true">清空本机数据</button>
        </div>
        <div v-if="confirmReset" class="card" style="margin-top: 12px">
          <p class="small">这会删除本机损坏的数据并重新进入引导，操作无法撤销。建议先下载原始数据，或尝试从自动备份恢复。</p>
          <div class="row gap-10" style="margin-top: 10px">
            <button class="btn btn--ghost" :disabled="recoveryBusy" @click="confirmReset = false">取消</button>
            <button class="btn btn--danger" :disabled="recoveryBusy" @click="resetLocalData">确认清空并重新开始</button>
          </div>
        </div>
      </section>
      <OnboardingView v-if="booted && !store.initError.value && !store.state.onboarded" />

      <main v-if="booted && !store.initError.value && store.state.onboarded">
        <section v-if="store.saveError.value" class="card save-error" role="alert">
          <p class="small">{{ store.saveError.value }}</p>
          <button class="btn btn--ghost" @click="store.flush()">重试保存</button>
        </section>
        <!-- 全屏编辑/详情优先于普通页面，统一进出场过渡避免模块切换突兀 -->
        <Transition name="overlay" mode="out-in" :css="!reducedMotion">
          <TemplateEditorView
            v-if="editingTemplateId"
            key="overlay-template"
            :template-id="editingTemplateId"
            :unsaved-template="editingTemplateDraft ?? undefined"
            @close="closeTemplateEditor"
          />
          <LiveWorkout
            v-else-if="liveSessionId"
            key="overlay-live"
            :session-id="liveSessionId"
            :today="dayStamp"
            @close="liveSessionId = null"
            @finished="liveSessionId = null"
          />
          <SessionDetailView
            v-else-if="openSessionId"
            key="overlay-detail"
            :session-id="openSessionId"
            @close="openSessionId = null"
          />
        </Transition>
        <div
          v-if="!editingTemplateId && !liveSessionId && !openSessionId"
          ref="stageEl"
          class="stage"
          :class="{ 'stage--anim': !reducedMotion && drag.phase === 'animating', 'stage--drag': !reducedMotion && drag.phase === 'dragging' }"
          :style="{ '--swipe-settle': `${SWIPE_SETTLE_MS}ms` }"
        >
          <!--
            当前页永远是同一棵子树：拖拽起手不再重建页面。

            原来拖拽走另一个分支（v-if phase!=='idle'），一按下去就把当前页
            卸载再重挂；加上邻页整页挂载，一次滑动的起手要付两遍整页渲染成本
            （实测单页 150–300ms @4× 降频，这就是"滑一下就卡住"的来源）。

            KeepAlive 缓存标签页：来回切换不必重新挂载，
            代价是 5 个页面的 DOM 常驻内存，用 :max 兜住上限。
          -->
          <div class="stage__pane" :style="paneStyleCurrent" @transitionend.self="onSwipeTransitionEnd">
            <Transition
              :name="transitionName"
              :css="!reducedMotion && !suppressSlide"
              :mode="!contextHop && (slideDir === 'none' || suppressSlide) ? 'out-in' : 'default'"
            >
              <KeepAlive :max="6">
                <component
                  :is="view"
                  :key="`${route}@${dayStamp}`"
                  :greeting-name="greeting"
                  @navigate="go"
                />
              </KeepAlive>
            </Transition>
          </div>
          <!--
            邻页只放轻量占位，不挂载整页：
            真正的邻页在松手提交后才挂载（那时才需要它的真实内容）。
          -->
          <div
            v-if="!reducedMotion && drag.phase !== 'idle' && drag.neighbor"
            class="stage__pane stage__pane--neighbor"
            :style="paneStyleNeighbor"
            aria-hidden="true"
          >
            <div class="pane-ghost">
              <span class="pane-ghost__label">{{ tabLabel(drag.neighbor) }}</span>
            </div>
          </div>
        </div>
      </main>

      <div v-else-if="!booted" class="boot">
        <div class="boot__mark">My</div>
        <p class="small">正在读取本地数据…</p>
      </div>
    </div>

    <TabBar v-if="booted && store.state.onboarded && !store.initError.value && !immersive && !editingTemplateId && !openSessionId && !liveSessionId" :active="tabActive" @change="go" />
    <ToastHost />
  </div>
</template>

<style scoped>
.sync-dot {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  background: transparent;
  color: var(--text-2);
}
.sync-dot__mark {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success, #3d8b3a);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--success, #3d8b3a) 22%, transparent);
}
.demo-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 12px;
  border: 1px dashed var(--line-strong);
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.4;
}
.demo-banner p {
  margin: 0;
}
.demo-banner__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
.demo-banner__link,
.demo-banner__close {
  border: 0;
  background: transparent;
  color: var(--text-3);
  font-size: 12px;
  font-weight: 500;
  padding: 0 8px;
  min-height: 44px;
}
.demo-banner__close {
  min-width: 44px;
  min-height: 44px;
}

.boot {
  min-height: 60vh;
  display: grid;
  place-items: center;
  gap: 14px;
  align-content: center;
}

.boot__mark {
  width: 58px;
  height: 58px;
  border-radius: 20px;
  background: var(--surface-ink);
  color: var(--lime);
  display: grid;
  place-items: center;
  font-size: 24px;
  font-weight: 700;
  animation: pulse 1.4s var(--ease-out) infinite;
}

.pane-loading {
  min-height: 40vh;
  display: grid;
  place-items: center;
  color: var(--text-2);
  font-size: var(--fs-label);
}

@keyframes pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.72; transform: scale(0.96); }
}
</style>












