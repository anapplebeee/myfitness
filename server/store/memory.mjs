/**
 * 存储端口（内存实现）+ 事务语义。
 *
 * 端口只有三个动作，够用且难以误用：
 *   read(fn)            只读快照视图，fn 里禁止改状态
 *   transaction(keys,fn) 按 key 串行；fn 返回 { result, persist }
 *   close()
 *
 * 事务用"克隆—执行—提交"：fn 抛错即整体丢弃，不会留下半截状态。
 * 代价是每次写入克隆整份状态（含快照），大快照下有明显开销；
 * 生产应换 PostgreSQL 事务（store/schema.sql），见 docs/29。
 */
import { wholeStateTransactions } from './transaction.mjs';
import { createState } from './state.mjs';

/**
 * @typedef {object} Store
 * @property {(fn: (state: any) => any) => Promise<any>} read
 * @property {(keys: string[], fn: (state: any) => { result: any, persist?: boolean } | Promise<{ result: any, persist?: boolean }>) => Promise<any>} transaction
 * @property {string} kind
 */

/** 内存存储：测试用，进程退出即消失。 */
export function createMemoryStore() {
  return {
    kind: 'memory',
    ...wholeStateTransactions(createState()),
  };
}
