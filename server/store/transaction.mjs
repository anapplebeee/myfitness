import { createKeyedLock } from './lock.mjs';

/**
 * 内存和文件存储都用整份状态替换，而非逐条合并。即使写入不同账号，
 * 两个事务从同一旧状态克隆也会互相覆盖；因此必须共享同一条写队列。
 * 业务 key 仍保留在端口上，未来逐行提交的实现可以按 key 并行。
 */
export function wholeStateTransactions(initial, commit) {
  const lock = createKeyedLock();
  const writer = '__whole_state_writer__';
  let state = initial;
  let closed = false;

  return {
    async read(fn) {
      return fn(state);
    },
    async transaction(keys, fn) {
      if (closed) throw new Error('存储已关闭');
      return lock.run([writer, ...keys], async () => {
        const draft = structuredClone(state);
        const { result, persist = true } = await fn(draft);
        if (persist) {
          if (commit) await commit(draft);
          state = draft;
        }
        return result;
      });
    },
    async close() {
      closed = true;
      await lock.run([writer], async () => {});
    },
    debugState() {
      return state;
    },
  };
}
