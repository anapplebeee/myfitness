/**
 * 把未落盘的本地写入在应用切到后台时立刻提交。
 *
 * appStore 的常规保存走 120ms 防抖；手机上切走或杀掉进程时，
 * 定时器可能被挂起甚至直接丢掉，饮食、饮水、撤销组这类只走防抖的操作
 * 就有丢记录的风险。完成组 / 结束训练已经自己 flush，这里补上其余路径。
 *
 * 只绑定网页生命周期（visibilitychange / pagehide）。
 * 原生端的暂停事件由 App.vue 另行监听，避免 store 依赖 Capacitor。
 */

export function installPersistLifecycle(
  shouldFlush: () => boolean,
  flush: () => void | Promise<unknown>,
  hooks: { document?: Document; window?: Window } = {},
): () => void {
  const doc = hooks.document ?? document;
  const win = hooks.window ?? window;

  const run = (): void => {
    if (shouldFlush()) void flush();
  };
  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') run();
  };

  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('pagehide', run);

  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('pagehide', run);
  };
}
