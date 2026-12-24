import { ref } from 'vue';

/**
 * 根组件级渲染错误的兜底状态。
 *
 * Vue 的 onErrorCaptured 只能捕获后代组件的错误；App.vue 自己在渲染期抛错
 * （例如状态里的档案字段损坏）不会经过它。main.ts 注册的 app.config.errorHandler
 * 会写入这里，App.vue 用它渲染同一个「导出备份 / 回到今日」恢复页。
 */
export const appCrashMessage = ref<string | null>(null);

export function captureAppCrash(err: unknown): void {
  appCrashMessage.value = err instanceof Error ? err.message : String(err);
}

export function clearAppCrash(): void {
  appCrashMessage.value = null;
}