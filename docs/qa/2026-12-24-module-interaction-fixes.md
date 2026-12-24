# MyFit 跨模块交互修复与回归报告（2026-12-24）

- 对应基线：`main` @ `e4feb83`（全面评审与首轮修复后的模块交互复核）
- 范围：修复模块交互评审确认的 5 项问题，并补齐单测 / E2E 覆盖
- 验证环境：Windows 本机（Node + 系统 Edge），未连接真机 / 模拟器

## 一、修复清单

| 编号 | 问题 | 修复 | 主要文件 | 用例 |
| --- | --- | --- | --- | --- |
| I-1 | 「我的 → 教练 → 训练」连续返回在教练与训练之间打乒乓，且污染浏览器历史 | `onHashChange` 清理离开路由的来源记录 `forgetArrival(from)`、保留目标页自己的来源链；`setBackFallback` 不再用 `go(origin)` 重压历史，统一 `history.back()` 由 `onHashChange` 统一收尾（含「周目标 → 今日」焦点归还）；新增 `clearIntent()` | `src/App.vue`、`src/composables/useNavigation.ts` | `useNavigation.test.ts`；`e2e/fixes-round2.spec.ts`（链式逐级返回、周目标边缘返回焦点归还） |
| I-2 | 纯标签切换或浏览器前进后退时，未消费的旧导航意图残留到下一次进入 | `go(string)` 与 `onHashChange` 调用 `clearIntent()`，仅丢弃待消费意图，不影响已记录来源链 | `src/App.vue`、`src/composables/useNavigation.ts` | `useNavigation.test.ts`；`e2e/interaction-flows.spec.ts`（周卡焦点归还） |
| I-3 | 清空本机后排课被清掉，当前会话与刷新后的模板排期不一致 | `wipeLocal` 在清空后立即调用 `ensurePlanAheadImpl(state)`，按保留的 `activeTemplateId` 重建本周及未来 4 周排期与周目标；同步修正清空说明文案 | `src/store/transferSlice.ts`、`src/views/DataView.vue` | `appStore-import.test.ts`（不刷新即重建且重启后一致）；`e2e/data-safety.spec.ts` |
| I-4 | `state.weeklyGoal` 与镜像 `profile.weeklyTarget` 可漂移，不同模块读到两个答案 | 导入 replace 时按 `records.weeklyGoal` 归一化 `profile.weeklyTarget`；`applyImportPreview`、`applyExternalSnapshot`、`restoreBackup`、`wipeLocal` 末尾统一 `normalizeWeeklyTarget()` | `src/domain/transfer.ts`、`src/store/transferSlice.ts` | `transfer-safety.test.ts`、`appStore-snapshot.test.ts`、`transfer-presence.test.ts`、`appStore-import.test.ts` |
| I-5 | 整份数据替换 / 云端快照 / 恢复备份 / 清空本机后，教练工作区旧对话残留并带入新数据 | 新增仅本会话有效的 `dataEpoch`，四类整份数据变更成功后递增、落盘失败回滚；`CoachView` 用它拼接 `CoachWorkspace` 的 key 触发重挂 | `src/store/runtime.ts`、`src/store/appStore.ts`、`src/store/transferSlice.ts`、`src/views/CoachView.vue` | `appStore-snapshot.test.ts`、`appStore-import.test.ts`；`e2e/ai-coach.spec.ts`（清空后旧对话消失） |

## 二、用例覆盖说明

- **导航返回链**：单测覆盖 `clearIntent` 不破坏来源链；E2E 覆盖 `我的 → 教练 → 训练` 两次边缘返回逐级回到 `#coach → #me`，随后浏览器后退回到今日页而非刚离开的页面；另覆盖「今日 → 周目标」边缘返回后焦点归还到「查看周目标」按钮。
- **清空排课联动**：单测断言 `wipeLocal` 提交后不调用 `store.init()` 即存在本周 `scheduled` 排期与周目标、保留模板、`dataEpoch` 递增，并且刷新后 `occurrences` 序列化结果完全一致；E2E 原有清空/替换/恢复流程通过。
- **周目标单源**：覆盖旧档案缺省 `weeklyTarget` 归一到 `weeklyGoal`、replace 文件内两字段冲突以 `weeklyGoal` 为准、远端快照冲突归一、旧备份恢复冲突归一。
- **教练会话重置**：E2E 在非示例模式发一轮规则对话，清空本机后重进教练页断言旧 `.turn` 消失、空状态 `.intro` 出现；单测覆盖 `dataEpoch` 成功递增及落盘失败回滚。

## 三、验证结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 应用类型检查 | `npm run typecheck` | 通过 |
| E2E 类型检查 | `npm run typecheck:e2e` | 通过 |
| 单元测试 | `npm test` | **131 文件 / 1667 用例全部通过**（基线 1662，新增 5 个） |
| 后端契约测试 | `npm run test:server` | **71 用例 / 19 套件全部通过** |
| 全量 E2E | `node scripts/run-e2e.mjs` | **43 个 spec / 215 用例全部通过**（16.2m，workers=1，viewport 430×932；基线 212 用例，新增 3 个 E2E） |
| 多视口视觉审计 | `npm run audit:visual` | 通过：致命 0，观察 21（与基线一致，均为既有小尺寸触控目标提示） |

### 回归过程记录

- 定向单测 125/125 通过；定向 E2E（`fixes-round2`、`ai-coach`）23/23 通过，后续 `data-safety`、`food`、`fixes-round2` 30/30 通过。
- 首轮全量 E2E 发现旧断言两处：`transfer-safety.test.ts` 期望旧档案 `weeklyTarget: 0`（现按 `weeklyGoal` 归一为 3），已更新；`data-safety.spec.ts` 清空后因立即重建本周周目标，导入示例备份预览多出一条同周目标冲突提示，`.issues--warn` 由单元素变为双元素触发 strict mode，改为按「不能与当前记录合并」文案定位。`food.spec.ts` 的「手工记录替换同餐计划」在首轮全量偶发一次超时，单跑与复跑均通过，与本次改动无关。
- 上述修正后再次执行全量 E2E：215/215 全部通过（`test-results/.last-run.json`：`status: passed`）；视觉审计致命 0、观察 21。