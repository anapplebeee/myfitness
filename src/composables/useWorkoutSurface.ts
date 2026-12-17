import { Capacitor, registerPlugin } from '@capacitor/core';
import { ref, watch } from 'vue';
import { completionSummary } from '../domain/completion';
import type { Session } from '../domain/types';
import { store } from '../store/appStore';
import { liveSessionId } from './useOverlay';
import { useReminders } from './useReminders';

/** Native contract: full replacement, never a stream of increments. No free text or identifiers. */
export interface WorkoutSurfaceState {
  active: boolean;
  completedSets: number;
  totalSets: number;
  restEndsAtMs: number;
  showStatus: boolean;
  showWidget: boolean;
}

interface Capabilities {
  statusSupported: boolean;
  statusAllowed: boolean;
  widgetSupported: boolean;
  /** Android only. Eligibility does not tell us whether the system rendered a chip. */
  liveUpdateSupported?: boolean;
  liveUpdateAllowed?: boolean;
}

export interface WorkoutSurfacePlugin {
  getStatus(): Promise<Capabilities>;
  sync(state: WorkoutSurfaceState): Promise<void>;
  openLiveUpdateSettings?(): Promise<void>;
}

const capabilities = ref<Capabilities | null>(null);
const device = ref({ status: false, widget: false });
const KEY = 'myfit.workoutSurface.v1';
const error = ref('');
const storageWarning = ref('');
const MAX_IDLE = 90 * 60_000;
let nativeSurface: WorkoutSurfacePlugin | null = null;

export function projectSurface(
  session: Session | undefined,
  showStatus: boolean,
  showWidget: boolean,
  now: number,
): WorkoutSurfaceState {
  if (!session || session.status !== 'active' || session.deletedAt || session.endedAt || !(showStatus || showWidget)) {
    return { active: false, completedSets: 0, totalSets: 0, restEndsAtMs: 0, showStatus, showWidget };
  }
  const summary = completionSummary(session);
  const end = Date.parse(session.restEndsAt ?? '');
  return {
    active: true,
    completedSets: summary.completedWorkSets,
    totalSets: summary.plannedWorkSets,
    restEndsAtMs: end > now && end <= now + MAX_IDLE ? end : 0,
    showStatus,
    showWidget,
  };
}

function readDevicePreferences(): void {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    device.value = { status: value?.status === true, widget: value?.widget === true };
  } catch {
    device.value = { status: false, widget: false };
  }
}

function setPreference(key: 'status' | 'widget', enabled: boolean): void {
  const next = { ...device.value, [key]: enabled };
  storageWarning.value = '';
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    device.value = next;
  } catch {
    // Never start sharing if we cannot persist the opt-in. Always honor an opt-out now.
    if (!enabled) {
      device.value = next;
      try { localStorage.removeItem(KEY); } catch { /* the warning below remains visible */ }
    }
    storageWarning.value = '未能保存本机设置，请检查存储空间后重试。';
  }
}

export function useWorkoutSurface() {
  return { capabilities, device, error, storageWarning, setPreference, openLiveUpdateSettings };
}

async function openLiveUpdateSettings(): Promise<boolean> {
  if (Capacitor.getPlatform() !== 'android' || !capabilities.value?.liveUpdateSupported
      || !nativeSurface?.openLiveUpdateSettings) return false;
  try {
    await nativeSurface.openLiveUpdateSettings();
    return true;
  } catch {
    return false;
  }
}

function desired(): WorkoutSurfaceState {
  const id = liveSessionId.value;
  const session = id && store.ready.value && !store.initError.value ? store.findSession(id) : undefined;
  const cap = capabilities.value;
  return projectSurface(session,
    Boolean(device.value.status && cap?.statusSupported && cap.statusAllowed),
    Boolean(device.value.widget && cap?.widgetSupported), Date.now());
}

/** Keep native updates ordered. A slow "start" cannot land after "end"/opt-out. */
export function installWorkoutSurface() {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable('WorkoutSurface')) return;
  const plugin = registerPlugin<WorkoutSurfacePlugin>('WorkoutSurface');
  nativeSurface = plugin;
  const { permission } = useReminders();
  readDevicePreferences();
  let queue = Promise.resolve();
  let revision = 0;
  let probe = 0;
  let stopped = false;
  let expiry: number | undefined;

  function publish(): void {
    const version = ++revision;
    window.clearTimeout(expiry);
    const end = desired().restEndsAtMs;
    if (!stopped && end) {
      // No second-by-second JS/native traffic. Recheck the clock on foreground too.
      expiry = window.setTimeout(publish, Math.max(1, end - Date.now()));
    }
    queue = queue.then(async () => {
      if (version !== revision) return;
      try {
        await plugin.sync(stopped ? projectSurface(undefined, false, false, Date.now()) : desired());
        if (version === revision && capabilities.value) error.value = '';
      } catch {
        if (version === revision) error.value = '系统训练进度未能同步，打开应用后将重试。';
      }
    });
  }

  async function resume(): Promise<void> {
    const version = ++probe;
    try {
      const next = await plugin.getStatus();
      if (stopped || version !== probe) return;
      capabilities.value = next;
    } catch {
      if (stopped || version !== probe) return;
      capabilities.value = null;
      error.value = '暂时无法读取系统训练状态。';
    }
    publish();
  }

  // The only watched fields are the small, native-safe projection. Typing a note,
  // changing weights or counting down another second does not update RemoteViews.
  const unwatch = watch(() => JSON.stringify(desired()), publish);
  const unwatchPermission = watch(permission, () => void resume());
  void resume();
  return {
    resume,
    stop() {
      stopped = true;
      if (nativeSurface === plugin) nativeSurface = null;
      unwatch();
      unwatchPermission();
      publish();
    },
  };
}
