# 内容授权与开源库评估

版本：1.0；日期：2026-10-24；状态：**授权选型记录**。规模与比较为当时记录，已补充当前包和图像来源；这不是逐资产的法律或人工验收结论。
关联：[11 数据模型](../11-data-model.md)（内容包要求）、[content 清单](README.md)（交付范围）

## 0. 结论

| 问题 | 结论 |
|---|---|
| 动作引用 | 引用 free-exercise-db 的扩展包，使用其 [Unlicense 声明](https://github.com/yuhonas/free-exercise-db/blob/main/LICENSE)并保留来源与署名。 |
| 能引用多少 | 上游 876 条，**只收录 61 条**有可靠中文名的动作，其余不收录 |
| 食物库能否用 Open Food Facts | **不建议**用于默认分发包：ODbL 要求衍生数据库以同授权共享 |
| 是否影响现有 AC | 新增 `AC-C04 内容包授权合规`，已实现并有测试 |

## 1. 候选库评估

| 库 | 授权 | 规模 | 可用性 | 结论 |
|---|---|---|---|---|
| [free-exercise-db](https://github.com/yuhonas/free-exercise-db) | **Unlicense**（公有领域） | 876 条，JSON，含器械/肌群/要领 | 字段结构清晰，英文 | **采用** |
| [wger](https://wger.readthedocs.io/) | 应用代码与素材授权须分别核对 | 见其内容来源 | 需单独核对素材及部署方式 | 不采用（授权审核与运维成本） |
| [Open Food Facts](https://openfoodfacts.github.io/openfoodfacts-server/api/tutorials/license-be-on-the-legal-side/) | **ODbL 1.0**（数据库）+ DbCL（内容） | 百万级商品 | 数据丰富 | **不用于默认分发** |
| [USDA FoodData Central](https://fdc.nal.usda.gov/) | 按拟使用的官方数据集与说明核实 | 当期调研为数十万条 | 英文食物名，西餐为主 | 备选（中餐覆盖不足） |

### 1.1 为什么 ODbL 不能随便用

采用与再分发第三方数据库前，须区分原库、衍生库、独立集合及条目内容，并核对适用的署名、相同方式共享等要求。不能把这些义务简单推广到用户独立的训练或饮食日志。

**处置**：不把 Open Food Facts 纳入默认分发包。将来的可选条码查询仍需单独评估数据、缓存、署名和隐私边界；仅改成联网查询并不免除这些审查。

## 2. 采用方式

### 2.1 只收录有可靠中文名的动作

上游 876 条中，绝大多数没有通用中文名。尝试过的两种自动化方案都不可接受：

| 方案 | 结果 | 问题 |
|---|---|---|
| 部分匹配翻译 | 671 条译出 496 条 | 语义丢失：`Ab Crunch Machine`→"卷腹"、`Anti-Gravity Press`→"推举" |
| 严格逐词翻译 | 671 条译出 176 条 | 词序错乱："背飞鸟弹力带"、"杠铃臀臀桥"、"辅助拉上" |

因此改为**人工确认白名单**：只收录语义明确、中文名在健身圈通用的 61 个动作。未收录的动作不是数据有问题，而是本包暂不提供可靠中文名——**宁可少，不可错**。

### 2.2 字段映射

| 本项目字段 | 来源 | 说明 |
|---|---|---|
| name | 人工确认 | 不使用机器翻译 |
| group | 上游 `primaryMuscles[0]` 经映射 | 17 个上游肌群 → 8 个项目肌群 |
| equipment | 上游 `equipment` 经映射 | body only→自重、cable/machine→器械 |
| mode / load | 人工确认 | 平板支撑→计时；划船机→距离；引体→自重次数 |
| cues | **留空** | 上游要领是英文，中文界面里显示会不一致；由内容审核补写 |
| source | 自动写入 | 记录 upstreamId / license / url |

### 2.3 包结构与校验

[当前包文件](../../src/content/packs/exercises-ext.json)含 `packageId`、`version`、`license{id,url,attribution,upstream,upstreamSha256,notice,modifications}`、`checksum`（对规范化内容做 SHA-256）。

生成脚本：`scripts/build-exercise-pack.mjs`，可复现。

运行时校验（`validatePacks`）：

- 必须带 packageId / 正整数 version / license.id / attribution / checksum；
- **授权必须在允许列表**（Unlicense、CC0-1.0、MIT、Apache-2.0、BSD-3-Clause），CC-BY-SA、ODbL、GPL 一律拒绝；
- 动作 ID 不得重复；
- 动作名不得为纯英文（中文界面一致性）。

相关规则见 [packs.test.ts](../../src/content/packs/packs.test.ts)。测试只覆盖声明、形状及项目的允许列表，不等于对来源、权利或所有图片单独核验。

### 2.4 训练中的图解与参考照片

动作包、照片和动画不是同一份资产。训练中的[姿态定义](../../src/components/movement/poses.ts)与 [SVG 绘制](../../src/components/movement/MotionFigure.vue)是仓库内编写的二维运动图解，不是上游照片或第三方视频。没有匹配图解的动作可能展示参考照片或文字。核对照片时仍需检查各自来源与许可，不能以图解代码的许可替代。

## 3. 界面呈现

「我的」页的设置区中，「关于与开源许可」卡片，显示：包名、版本、动作数、授权标识、授权链接、上游署名、授权说明。这是 11:45 要求 `attribution` 的落地。

## 4. 局限与后续

| 项 | 现状 | 建议 |
|---|---|---|
| 中文名覆盖 | 61 / 876（7%） | 由内容审核按使用频次逐步补，每批需人工确认 |
| 动作要领（cues） | 扩展包留空 | 需中文撰写，不能直接用英文原文 |
| 图片 | 当前仓库含动作示意图，已知第二帧来源见[获取脚本](../../scripts/fetch-exercise-frames.mjs) | 新增或替换图片仍须逐项核对真实来源和许可；动作包许可元数据不自动覆盖其他图片 |
| 动作替代关系 | 未映射 | 上游无此字段，需人工补 |
| 食物库 | [本机参考表](../../src/content/foods.ts)，并非 Open Food Facts 分发包 | 若扩到条码级，需重新评估授权与数据来源 |

## 5. 判定

引用开源动作库**可行且已落地**，前提是：选无传染性授权的库、只收录有可靠中文名的子集、保留完整授权元数据、并在界面署名。把英文名或机器错译塞进中文界面，比不提供更糟。
