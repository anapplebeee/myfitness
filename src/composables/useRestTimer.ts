import { computed, getCurrentInstance, onBeforeUnmount, ref } from 'vue';

/** 休息计时以持久化结束时间戳重算，不依赖后台任务。 */
export function useRestTimer() {
  const endsAt = ref<number | null>(null);
  const totalSeconds = ref(0);
  const now = ref(Date.now());
  /*
   * 计时自然走完的标记。
   *
   * 原来结束时只是把 endsAt 置空，界面上的休息条随之消失——
   * 用户在健身房放下手机，再抬头时既看不到"还剩几秒"，
   * 也得不到"该开始下一组了"的任何提示，等于休息节奏断了。
   * 这个标记让训练页保留一条"休息结束"提示，直到用户收起它。
   */
  const finished = ref(false);
  let tick: number | null = null;

  function ensureTick(): void {
    if (tick !== null) return;
    tick = window.setInterval(() => {
      now.value = Date.now();
      if (endsAt.value !== null && now.value >= endsAt.value) {
        endsAt.value = null;
        finished.value = true;
        stopTick();
      }
    }, 500);
  }

  function stopTick(): void {
    if (tick !== null) {
      window.clearInterval(tick);
      tick = null;
    }
  }

  function start(seconds: number): void {
    totalSeconds.value = Math.max(1, seconds);
    endsAt.value = Date.now() + seconds * 1000;
    now.value = Date.now();
    finished.value = false;
    ensureTick();
  }

  /**
   * 从持久化的结束时间戳恢复计时。
   *
   * 计时原本只存在组件里，训练中切出去看一眼消息再回来，倒计时就没了——
   * 而这恰恰是健身房里最常见的动作。现在把结束时间写进 session.restEndsAt，
   * 重新进入时按时间戳接着走。
   */
  function restore(endsAtMs: number): void {
    if (!Number.isFinite(endsAtMs) || endsAtMs <= Date.now()) return;
    endsAt.value = endsAtMs;
    now.value = Date.now();
    totalSeconds.value = Math.max(1, Math.ceil((endsAtMs - now.value) / 1000));
    finished.value = false;
    ensureTick();
  }

  /** 当前计时的结束时间戳（没有计时则为 null），供上层持久化。 */
  function endsAtMs(): number | null {
    return endsAt.value;
  }

  function stop(): void {
    endsAt.value = null;
    totalSeconds.value = 0;
    finished.value = false;
    stopTick();
  }

  function add(seconds: number): void {
    if (endsAt.value === null) return;
    const next = endsAt.value + seconds * 1000;
    now.value = Date.now();
    if (next <= now.value) {
      endsAt.value = null;
      finished.value = true;
      stopTick();
      return;
    }
    endsAt.value = next;
    const rem = Math.ceil((next - now.value) / 1000);
    if (rem > totalSeconds.value) totalSeconds.value = rem;
  }

  const remaining = computed(() => {
    if (endsAt.value === null) return 0;
    return Math.max(0, Math.ceil((endsAt.value - now.value) / 1000));
  });

  const progress = computed(() => {
    if (endsAt.value === null || totalSeconds.value <= 0) return 0;
    // 文案继续显示整秒；细进度按真实剩余毫秒，长休息不每隔数秒才跳一格。
    return Math.min(100, Math.max(0, ((endsAt.value - now.value) / (totalSeconds.value * 1000)) * 100));
  });

  const running = computed(() => endsAt.value !== null && remaining.value > 0);

  if (getCurrentInstance()) onBeforeUnmount(stopTick);

  return { remaining, progress, running, finished, start, stop, add, restore, endsAtMs };
}
