# 端到端测试与 CI 门禁

始于 2026-10-25 的 CI/E2E 修复；第 2、3、6、8 节说明当前运行方式，历史用例数量仅保留在第 7 节。

## 0. 解决的问题

审核报告指出的两个发布级阻塞：

| 问题 | 现状 |
|---|---|
| 273 项测试靠人工执行，提交无门禁 | 已建 GitHub Actions，按分支与路径规则运行 |
| 14 个 Vue 组件零测试，界面回归靠一次性脚本 | 最初建立 13 项 Playwright E2E，现已扩展到多类关键路径 |

## 1. 为什么之前不测界面

此前有 11 个 `scripts/cdp-*.mjs`，看起来"测过"。问题在于：

- 硬编码端口与选择器，换环境即失效；
- 无断言汇总，靠人看输出；
- 跑完即弃，不能回归。

它们适合**一次性排查**，不能替代回归测试。E2E 的意义是"每次提交都跑同样的断言"。

## 2. 技术选择

| 决策 | 选择 | 理由 |
|---|---|---|
| 框架 | Playwright | trace/screenshot 与 WebServer 编排；项目默认单 worker，CI 允许一次重试 |
| 浏览器 | 本地用系统 Edge（`channel: 'msedge'`），CI 用 Chromium | 避免下载数百 MB；`E2E_CHANNEL` 环境变量切换 |
| 被测产物 | **构建后的 `dist`**，不是 dev server | 测真实产物才能发现构建期问题 |
| 服务器复用 | **不复用**（`reuseExistingServer: false`） | 见 §5 的踩坑 |

## 3. 当前覆盖范围

| 入口 | 代表用例 |
| --- | --- |
| 训练与计划 | [开训与落盘](../e2e/training.spec.ts)、[训练链路完整性](../e2e/training-integrity.spec.ts)、[循环动作示范](../e2e/exercise-demo.spec.ts)、[负荷建议](../e2e/load-guidance.spec.ts) |
| 饮食、体重与目标 | [饮食记录](../e2e/food.spec.ts)、[营养估算](../e2e/nutrition-estimate.spec.ts)、[采纳与撤销](../e2e/adopt-tdee.spec.ts) |
| 教练 | [本机规则与模拟端侧模型](../e2e/coach-harness.spec.ts)、[配置不外发](../e2e/coach-provider.spec.ts)、[逐次确认与第三方假服务](../e2e/coach-external.spec.ts)、[旧问答假服务](../e2e/ai-coach.spec.ts) |
| 数据、同步与离线 | [导入导出](../e2e/transfer.spec.ts)、[模式隔离、恢复与同步确认](../e2e/data-safety.spec.ts)、[自托管 v1 同步](../e2e/sync.spec.ts)、[离线](../e2e/pwa-offline.spec.ts)、[升级](../e2e/pwa-update.spec.ts) |
| 布局与交互 | [窄屏核对及录组](../e2e/visual-review.spec.ts)、[动画](../e2e/motion.spec.ts)、[多视口审计](22-visual-audit.md)、[四个视口与切页首帧](../e2e/dashboard-visual.spec.ts) |
| Android 进度与通知 | [Web 侧桥接、版本顺序与清理](../src/composables/useWorkoutSurface.test.ts)、[Java 快照](../android/app/src/test/java/app/lianji/fit/WorkoutSnapshotTest.java)、[真机专项清单](20-android-device-testing.md#训练进度通知和小组件验收) |

自托管 E2E 使用本机真实同步服务、隔离端口和临时数据，覆盖已实现的 v1 行为；不代表 v2 或商业云跨设备已验收。教练测试明确区分本机规则、模拟端侧会话、浏览器拦截的第三方请求与旧问答假 HTTP 服务，不需要真实用户数据、密钥或云账号。原生桥接测试模拟系统，不等同于 Android 通知权限、桌面小组件或后台到点实测。

## 4. 测试辅助的关键约定

Playwright 为各测试提供隔离上下文；使用 `e2e/helpers.ts` 的 `resetApp()` 可按需清理测试上下文的 IndexedDB 和 localStorage 并重载。只在测试站点使用，勿清理真实用户浏览器记录。

## 5. 踩过的坑（值得记住）

| 坑 | 现象 | 结论 |
|---|---|---|
| 复用了残留服务器 | 改了源码但测试仍失败/通过，`dist` 构建时间早于源码 | 本地残留进程占 4173 时，`reuseExistingServer: true` 会测到**过期产物**。已改为 `false` |
| 同名按钮 | 今日页与训练页都有"空白训练" | `getByRole('button', { name })` 会跨页命中，必须限定作用域（`.train .btn--block`） |
| DataView 不是分段 | `.data__id` 找不到 | 数据管理是独立路由，需先打开「我的 → 数据」，再点「导出、导入与备份」 |
| 模板结构被破坏 | 切到训练页后 `main` 为空、`seg count: 3` | 手工改 `<template v-else>` 会破坏条件链，导致整块不渲染且**无报错** |

最后一条最危险：Vue 不会为"条件链断裂"报错，页面只是空白。这是为什么需要 E2E——单元测试和 typecheck 都发现不了。

## 6. 门禁

[verify.yml](../.github/workflows/verify.yml) 对 `main` 推送和符合规则的 PR 运行，也可手动触发。变更全落在 `docs/**`、Markdown 或 `LICENSE` 时，自动触发按路径过滤跳过。CI 不部署应用、不上传发布签名。

1. Node.js 22：安装锁定依赖，运行两项类型检查、前端单测、后端契约及构建。
2. Playwright Chromium：跑生产产物 E2E 与多视口视觉审计，保存审计截图；失败时另外保留迹证。
3. Android：Java 21 与预装 SDK 编译并校验调试 APK。出包不等于安装或真机验收。

本地的 [E2E 脚本](../scripts/run-e2e.mjs)先执行应用类型检查、构建，再启动 Vite 预览；CI 直接调用 Playwright，由[配置](../playwright.config.ts)重新构建并启动静态服务器。二者都不复用 `verify` 的原始产物；`verify` 中的 `typecheck:e2e` 也不执行浏览器测试。比较时记录源提交、锁文件、环境和启动方式。

本地默认使用系统 Edge。Linux 或没有 Edge 时：

```bash
npm ci --ignore-scripts
npm run verify
npx playwright install chromium
E2E_CHANNEL=chromium npm run test:e2e -- --workers=1 --retries=0
```

需要系统依赖时，按 [Playwright 浏览器说明](https://playwright.dev/docs/browsers)处理；无权限不要忽略缺项。PowerShell 先执行 `$env:E2E_CHANNEL = 'chromium'`，再执行最后一行的 `npm run test:e2e ...` 部分。CI 的自动重试不等同首次通过；发布验证应保留首轮结果与实际退出码。

[verify #63](https://github.com/anapplebeee/myfitness/actions/runs/49746246469) 的实际通过记录对应 `8b0fe4d`，包括三个任务和调试 APK、视觉审计两份产物；不代表每个后续文档提交都重跑了 CI。

## 7. 验证记录（2026-10 历史样本）

| 项 | 结果 |
|---|---|
| 应用 typecheck | exit 0 |
| E2E typecheck | exit 0 |
| 单元测试 | 273 项通过 |
| E2E | **39 项通过**（2.9 分钟） |
| 构建 | 成功，gzip 83.78 KB |

### 变异验证

为确认 E2E 真能守住行为，做了两次变异：

| 变异 | 结果 |
|---|---|
| 把 `startLive(session.id)` 换成注释（复现历史 bug） | 被 **typecheck 拦截**（`startLive` 未使用，TS6133） |
| 把 `startSessionFromDay(day.id)` 返回值强制为 null | **1 项失败**，正是"从今日页开始训练"用例，其余 4 项通过 |

第一次变异被类型检查拦住是个好信号：类型系统本身就在防这类回归。第二次证明 E2E 能在运行期抓住逻辑回归。

## 8. 局限

| 项 | 不能据此得出的结论 |
| --- | --- |
| 视觉回归 | 自动布局检查与截图不是全像素金图对比，不保证所有状态或组合都美观 |
| 无障碍 | 局部角色、键盘和字号回归，不等于完整无障碍审计 |
| 真机 | 浏览器多视口不是实体 Android/iOS；见[设备验收](20-android-device-testing.md) |
| 并发同步 | 现有 v1 契约和若干冲突路径不证明 v2、防复活或无跨标签页写冲突 |
| 教练模型 | 端侧模拟与请求拦截仅验证应用流程，不证明真实推理、接口兼容/CORS、中文理解或模型质量 |
| 性能 | 独立性能记录与布局审计不能替代实体设备帧耗和长时会话验收 |
