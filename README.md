# MyFit 练迹

一个本地优先的中文训练与饮食记录工具。训练按组记，饮食按吃过的餐记；不用账号，也不用 AI Key。

[English](README.en.md) · [界面预览](#界面预览) · [快速开始](#快速开始) · [架构](#架构) · [参与开发](CONTRIBUTING.md) · [MIT](LICENSE)

**项目状态：开发中，可自部署试用。** 尚未完成所有发布验收。没有承诺已上线的官方云服务、通用中文 AI 或 Android 真机完整验证。

| 能做什么 | 说明 |
| --- | --- |
| 安排并记录训练 | 选择或自建模板。开训后记组次、重量、计时或距离，区分热身与工作组，可参考上次记录。 |
| 记录饮食、饮水与体重 | 搜索或自建食物，重用上次份量。饮食计划与实际摄入分开统计。 |
| 离线记录、导出与恢复 | 已安装的 PWA 可离线启动；支持本机 JSON 导入导出。第一回使用及未缓存的资产可能需要联网。 |
| 对话拟稿与复盘 | 明确的训练日、器材和组数可转成待核对草稿；独立启用训练和饮食复盘。无可用模型也能用本机规则。 |

## 界面预览

**桌面网页 · 今日**

[<img src="docs/assets/readme/today-desktop.webp" width="780" alt="MyFit 桌面网页的今日页：今日训练、周计划、训练和体重趋势、饮食摘要">](docs/assets/readme/today-desktop.webp)

| 逐组训练 · 深色 | 饮食记录 | 教练 · 核对草稿 |
| :---: | :---: | :---: |
| [<img src="docs/assets/readme/workout-mobile.webp" width="220" alt="深色训练现场：动作、组次、重量和逐组确认">](docs/assets/readme/workout-mobile.webp) | [<img src="docs/assets/readme/nutrition-mobile.webp" width="220" alt="饮食页：热量和宏量营养素、饮水和分餐记录">](docs/assets/readme/nutrition-mobile.webp) | [<img src="docs/assets/readme/coach-mobile.webp" width="220" alt="教练的本机规则草稿核对界面：周三自重训练、周六休息，待手动保存">](docs/assets/readme/coach-mobile.webp) |

截图来自实际应用的 Chromium 网页版，仅用合成示例和虚构教练输入。移动端为浏览器模拟视口，不是 Android 或 iOS 真机截图；教练展示本机规则，不是云端模型。

## 快速开始

使用 Node.js 22（与 CI 一致），在仓库根目录运行：

```bash
npm ci --ignore-scripts
npm run dev
```

打开终端提示的本机地址。可以用示例了解界面；正式记录前退出示例模式。运行 `npm run build` 后，用 `npm run preview` 验证静态产物，或将 `dist/` 部署到 HTTPS 静态托管。PWA 的离线缓存须先安装。子目录部署和原生端见 [Android 与 PWA](docs/04-android-app.md)。

## 试用教练

从空白开始（或退出示例模式）后，在 **我的 → 教练 → 训练计划** 输入“周三练自重，周六休息”。App 会显示已识别的限制。核对后可保存为**未启用的新模板**，原计划和训练记录不会被替换。也可从“周二和周六，自重训练”继续说“把周六改到周日”；复杂日期、相互冲突的条件和整场时长要求需要澄清或手工设置。

- **本机规则不等于 AI。** 端侧中文模型须由设备提供且已就绪；App 不下载模型，也不自动切换到云模型。“自定义模型”目前只预览连接配置，不联网、不验证 Key。
- **饮食是目标估算，不是食谱。** 可以一起估算热量和蛋白，或只调整蛋白。核对适用范围并明确确认后才保存；不改饮食日记。
- **复盘默认关闭。** 训练可选每次、每周或每月；饮食可选每天、每周或每月。进入页面检查，点击后分析，不在后台运行。统计从本机实录计算，模型只能选择本期允许的建议，不能填写数字或报告内容。

见[教练工作区](docs/34-coach-workspace.md)。当前确定性回归和模拟模型的端到端测试，**不代表**任意中文表达、真实模型质量或实际设备推理已验证。

## 架构

**应用分层**

```mermaid
flowchart TB
  accTitle: MyFit 本地优先应用架构
  accDescr: PWA 与 Android 共用 Vue 界面。状态切片调用领域规则并访问本地仓储，只有用户开启才同步。
  Web["HTTPS PWA<br/>Service Worker 缓存"] --> UI
  App["Android · Capacitor"] --> UI
  UI["Vue 3 界面<br/>记录 / 计划 / 导入"] --> Store["Vue 响应式状态 · 应用切片"]
  Store --> Domain["领域规则<br/>训练 / 营养 / 校验"]
  Store --> Repo["本地仓储<br/>IndexedDB / localStorage"]
  Store -. "端点自配" .-> Sync["可选 · 自托管同步 v1"]
```

**教练读写边界**

```mermaid
flowchart TB
  accTitle: MyFit 教练的读取与确认写入
  accDescr: 教练用最小本机摘要形成提案。复盘只展示；变更需用户核对确认，才由 App 保存。
  Input["教练对话 / 按需复盘<br/>最小本机摘要"] --> Draft
  Draft["本机规则<br/>或就绪的端侧适配器"] --> Gate["结构与约束校验"]
  Gate --> Recap["复盘 · 只展示"]
  Gate --> Review["模板 / 营养目标<br/>用户核对并确认"]
  Review --> Write["由 App 写入本地状态"]
```

- **本地记录：** PWA 和 Android 容器共用 Vue 界面。应用用例经状态切片调用领域规则并保存；仓储使用 IndexedDB 和限额内的 localStorage 镜像。PWA 缓存的是应用资源，不是个人数据的异地备份。
- **教练边界：** 应用仅提供当前任务所需的本机摘要；本机规则或符合条件的端侧适配器只返回待校验的提案。复盘不改记录；只有核对并确认后，App 才保存未启用的新模板或更新已确认的营养目标。模型不能直接写库。
- **联网边界：** 自托管同步由用户单独开启。教练的自定义服务仅预览配置，不发请求，也不是端侧不可用时的云回退。旧只读 AI 问答是独立入口。

进一步阅读：[应用架构](docs/02-architecture.md) · [教练工作区](docs/34-coach-workspace.md) · [Android 与 PWA](docs/04-android-app.md)。

## 数据与隐私

详见[隐私与数据说明](docs/privacy-policy.md)，包括导出文件和本机、远端删除的边界。

- 业务记录默认保存在当前浏览器或 App 内。本机副本不是异地备份；清站点数据、卸载或更换设备前先导出。旧品牌“铁馆 / 练迹”的安装标识和存储键保留兼容；旧数据只在新库为空时迁移。
- 教练工作区不外发训练、饮食或对话；自定义配置的 Key 只在该页内存暂存。旧版「AI 基础问答」是独立的只读入口，选择开启及发送时才按[它自己的说明](docs/23-ai-coach.md)使用外部服务。
- 现有单人自托管同步是可选的 v1，不是跨设备自动备份承诺，也不保证服务端删除防复活；[v2 契约](docs/sync-contract.md)尚未实现。商业云后端和客户端为内测，无官方生产地址，灾备未完成。见[实施说明](docs/29-cloud-backend-implementation.md)。

## 验证与维护

```bash
npm run verify        # 类型检查、单测、后端契约、构建
npm run test:e2e      # 从构建产物启动；默认用系统 Edge
npm test -- src/domain/coach-gate.test.ts
```

CI 使用 Playwright Chromium，配置与运行说明见 [E2E 与 CI](docs/18-e2e-and-ci.md)。开 Issue 或 PR 时请提供提交 SHA、设备/浏览器、最短复现、预期与实际结果；用合成记录，不提交密钥、个人训练或饮食数据。界面改动提供对照图，并注明真机和模拟的区别。详见 [参与开发](CONTRIBUTING.md)。

代码采用 [MIT](LICENSE)；第三方动作和素材见 [内容授权](docs/content/licensing.md)。发布仍以 [验收清单](docs/12-v1-acceptance.md) 为准，不用 README 替代测试回执。

## 开发基线

从 [v1 产品范围](docs/00-v1-baseline.md) 开始阅读。目标是可靠、快速的力量训练记录，配合实际中餐饮食与体重趋势；AI 可选，核心记录无需账号、Key 或网络。

| 文档 | 内容 |
|---|---|
| [00 · v1范围与决策](docs/00-v1-baseline.md) | 必做/后置、用户定位、M0–M3、文档权威、决策台账 |
| [02 · 架构](docs/02-architecture.md) | 分层、本地事务、同步协议、冲突、安全、迁移 |
| [11 · 数据模型](docs/11-data-model.md) | 实体、单位、引用、状态、不变量、demo 导入 |
| [09 · 周目标与打卡](docs/09-checkin-model.md) | 顺延、豁免、补录、周结算、固定示例 |
| [12 · 验收](docs/12-v1-acceptance.md) | 功能追踪、领域/协议/端到端/真机门禁 |
| [12 · 补充测试与缺陷修复](docs/12-supplementary-test-report.md) | 562→919→962 演进与实证缺陷修复记录 |
| [05 · 交互](docs/05-ui-design.md) | 四 tab、训练现场、饮食、冲突与通用状态 |
| [07 · 营养](docs/07-nutrition-and-adaptation.md) | 实际摄入、完整度、初始目标、算法边界 |
| [03 · 模块扩展](docs/03-plugin-architecture.md) | 端口和版本化内容包，无插件平台 |
| [04 · Android与PWA](docs/04-android-app.md) | 交付、生命周期、升级与发布证据 |
| [13 · 需求与架构分析](docs/13-requirements-architecture-analysis.md) | 评审意见：M0 阻塞项、同步契约、容量实测与执行顺序 |
| [17 · 前端实现](docs/17-frontend-implementation.md) | 设计系统、页面结构、状态模型、已知边界 |
| [34 · 教练工作区](docs/34-coach-workspace.md) | 当前约束、草稿确认、复盘证据与能力边界 |
| [23 · AI 基础问答](docs/23-ai-coach.md) | 独立的旧问答方案与密钥边界 |
| [24 · 待研究问题](docs/24-open-questions.md) | BYOK CORS 等未决项（按时间倒序） |
| [自托管同步契约 v2](docs/sync-contract.md) | 目标协议、条件写、删除防复活；待实现及验收 |
| [28 · 商业版最小后端设计](docs/28-commercial-backend-mvp.md) | 可选账号、云备份、多设备同步、安全与验收；已有内测实现，未正式发布 |
| [内容授权](docs/content/licensing.md) | 开源动作库评估、Unlicense 采用理由、ODbL 为何不采用 |
| [QA 验收](docs/qa/2026-10-24-acceptance.md) | 逐提交验收、实测数据、发现的问题与放行建议 |
| [阶段审核](docs/qa/2026-10-25-stage-review.md) | 计划 vs 实际、门禁状态、P0/P1 问题清单 |
| [产品评审](docs/qa/2026-10-25-product-review.md) | 实测数据、是否达到预期、优化优先级 |
| [数据安全修复](docs/qa/2026-10-26-data-safety-fixes.md) | 六项修复契约与验证 |
| [E2E 与 CI](docs/18-e2e-and-ci.md) | Playwright 覆盖范围、门禁配置、踩过的坑 |
| [Android](docs/19-android.md) | Capacitor 链路、检查脚本、环境前置、仍未做的事 |
| [Android 真机验证](docs/20-android-device-testing.md) | 一键冒烟脚本、设备准备、必须人工确认的项 |
| [设计研究](docs/21-design-research.md) | 对照 Hevy/Strong/limelog 的差距清单与落地情况 |
| [视觉审计](docs/22-visual-audit.md) | 多视口自动审计、致命/观察分级、局限 |
| [迭代流程](docs/process/development-workflow.md) | 六条硬性规则、检查清单、评审要点 |
| [变更日志](CHANGELOG.md) | 做了什么、已知限制 |
| [参与开发](CONTRIBUTING.md) | 环境、三条最易踩的规则、验证门槛 |
| [ADR 索引](docs/adr/README.md) | 0001 构建/TS、0002 测试/CI、0003 IDB、0004 同步协议、0005 Android、0006 密钥/日志 |

实测与证据另存于 `docs/evidence/`（W06/W09/W11/W15/W16/W17 等）。

## 实施计划

评审之后开始排期时，从 [实施计划](docs/14-implementation-plan.md) 进入。计划类文档不定义产品范围，范围仍以 00 为准。

| 文档 | 内容 |
|---|---|
| [14 · 实施计划](docs/14-implementation-plan.md) | 阶段与里程碑、WBS、9 个垂直切片、20 周排期、G0–G6 门禁、风险与缩放 |
| [15 · 测试方案](docs/15-test-plan.md) | D/C/E/P/R 分层、夹具、专项测试、覆盖率门槛、证据格式 |
| [16 · 验收追踪](docs/16-ac-traceability.md) | F01–F12 → AC → Test ID → 证据路径，含待补 AC 清单 |

## 代码结构

```
src/
  views/         今日、训练与计划、饮食、我的、教练等页面
  components/    训练现场、教练对话、导航、图表、动作演示
  composables/   草稿确认、休息计时、提示、返回手势等交互用例
  store/         响应式状态、领域切片、本地仓储、同步状态
  domain/        领域规则、数据契约、校验与快照哈希
  lib/           浏览器端侧模型适配、推理请求生命周期
  content/       动作、模板、食物与扩展内容包
  styles/        设计令牌、基础样式、页面和组件样式
server/          可选同步服务与内测云后端
e2e/             从真实应用入口执行的 Playwright 测试
```

## 第一版范围

- 模板/自建计划、逐组训练、计时恢复、换动作、历史更正和进步反馈。
- 手工/搜索/常吃（一键添加上次份量）/复制昨日或上一餐/本机自定义食物库的实际饮食记录，体重与初始营养目标。
- 每日饮水记录与目标；训练 / 喝水 / 组间休息本地提醒（不依赖账号与服务器；网页端页面开着才有效，Android 后台提醒需系统允许自启动与后台运行）。
- 可解释的周目标和日历，顺延不减少目标，豁免无额度，真实训练可补录。
- 事务性本地保存、完整 JSON 导入导出、可选单人多设备自托管同步。
- Android 与 HTTPS PWA；完整离线、错误、更新和隐私说明。

## 产品边界

这个项目在产品方向上已经调整过一次，所以这里写的是**当前**的边界，不是永久承诺。

### 坚持不变的

| 原则 | 说明 |
| --- | --- |
| 数据属于用户 | 当前默认只存本机；目前自托管同步使用用户自己的端点。未来商业云只有用户明确开启后才上传，详见设计稿 |
| 不卖数据 | 不做基于数据的广告投放，不出售或共享训练与身体数据 |
| 离线可用 | 无网络也能完整记录训练与饮食，联网不是使用前提 |
| 教练配置不等于联网 | 工作区设置不发送请求或密钥；独立旧问答不共享配置 |

### 随商业化推进而调整的

早先的版本写过"不做订阅内购、不做账号、不做社交"。随着产品向商业化方向演进，
这些不再是硬性排除项，而是**待定**：

| 方向 | 当前状态 |
| --- | --- |
| 付费模式 | 待定（买断 / 订阅 / 高级功能解锁都在评估） |
| 账号体系 | 可选邮箱验证码账号：**后端与客户端均为内测**（无官方生产地址，灾备未完成）；本地无账号使用不受影响 |
| 社交与分享 | 已开始做**分享训练卡片**；不做公开排行榜 |
| 云端托管 | 最小后端 `/api/cloud/v1` 已实现（条件写、幂等、版本、删除），未上线；与自托管并存 |

### 明确不做的

- **睡眠 / 情绪 / 用药 / 周期追踪**：这些需要医疗级严谨，做不到就不占位
- **公开排行榜与陌生人社交**：训练不是比赛，比较只会制造焦虑
- **自动抓取第三方健康平台的账号凭据**：涉及凭据托管，与"密钥只存本机"的取舍冲突

以下几件事是**有意为之**的取舍，不是缺陷：

- **AI 不直接修改计划或记录**：拟稿和数据写入分离，核对并明确确认后由 App 保存
- **手工为主的饮食记录**：不接需要订阅的食物数据库，靠自定义食物与常吃列表，可离线

## 未来规划

先完成真实设备与发布验收，再评估可选的中文模型连接。是否支持其他营养计划和更广泛的训练约束，以 [产品基线](docs/00-v1-baseline.md)、[待研究问题](docs/24-open-questions.md) 和 [变更日志](CHANGELOG.md) 为准。
