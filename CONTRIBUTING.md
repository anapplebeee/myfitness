# 参与开发

## 快速开始

```bash
npm ci --ignore-scripts
npm run dev          # 开发服务器
npm run verify       # 类型检查×2、单测、后端契约、构建
npm run test:e2e     # Playwright（本地用系统 Edge）
```

环境：Node 22（与 CI 一致）。`--ignore-scripts` 避免部分环境运行依赖脚本时的权限问题。Linux 安装 Playwright Chromium 后按 [CI 文档](docs/18-e2e-and-ci.md#6-门禁) 切换浏览器；不需要启动官方云或填写 API Key。

## 改代码前先读

1. [开发迭代流程](docs/process/development-workflow.md) —— 硬性规则与检查清单
2. [00 基线](docs/00-v1-baseline.md) —— 产品承诺与不做什么
3. [02 架构](docs/02-architecture.md) —— 分层与端口
4. [12 验收](docs/12-v1-acceptance.md) —— **写 AC 编号前必须在这里查原文**

## 三条最容易踩的规则

**AC 编号先查后填。** 本项目已连续两次把编号按自己的理解写错。编号错的追溯表比没有更糟。

**视图不碰存储与网络。** `views/` 和 `components/` 不得直接使用 `localStorage`、`indexedDB`、`fetch`。密钥类数据放 `store/deviceSettings.ts`，业务数据走 `store/`。

**保留需要同步的记录级删除标记。** 例如删除训练历史时保留会话墓碑，不用数组移除模拟同一次删除。这不代表自托管 v1 具备整库删除防复活保证。

## 提交

一个逻辑改动一个提交：功能 + 测试 + 文档。提交信息说明"改了什么"与"为什么"，不只是"改了什么"。

Issue / PR 请写清提交 SHA、平台版本、最短复现、预期结果和实际结果。界面改动附对照图或录屏；数据问题用合成样本，勿上传个人业务快照、训练饮食日志、密钥或完整请求。引入第三方动作或素材时，在[内容授权](docs/content/licensing.md)中说明来源和授权。

## 验证门槛

应用改动以 `npm run verify` 与同一提交的 `npm run test:e2e`（会重新构建） 作为本地门禁。界面改动没有新增 E2E 时，在提交信息里写明理由。纯文档改动通常按工作流路径过滤跳过自动 CI；在本地复核链接、锚点、图片、命令和状态说明，不把跳过写成通过。

- 教练约束与复盘协议：`npm test -- src/domain/coach-gate.test.ts src/domain/coach-conversation.test.ts`；端到端用 `npm run test:e2e -- e2e/coach-harness.spec.ts e2e/coach-provider.spec.ts e2e/coach-external.spec.ts e2e/ai-coach.spec.ts`。
- 用例必须区分本机规则、合成模拟和真实设备模型。覆盖约束冲突、事实来源、用户确认及重新打开后的保存结果。模型不可用不能标为推理通过；重跑通过不能抹去初次失败。报告真实退出码与未测范围。
- 扩大分发前，先将私人样例替换为合成夹具，再核对源码、打包文件、截图和发布历史里的数据与素材授权。没有可复现的真机和发布回执，不宣称对应能力已公开可用。Android 的状态通知、锁屏和小组件须另外执行[设备复验](docs/20-android-device-testing.md#训练进度通知和小组件验收)。

## 文档地图

见[技术文档索引](docs/README.md)，其中区分了当前实现、设计目标与历史验收证据。

## 现状

仓库是**可自部署的开发预览**，不是已完成验收的正式版。CI 可生成 Android 调试 APK；安装、升级和多机型真实使用另行验证。详见[当前功能与限制](README.md)、[发布门禁](docs/12-v1-acceptance.md)及[历史变更](CHANGELOG.md)。
