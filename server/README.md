# 商业云后端（`/api/cloud/v1`）

零依赖 Node 20+ 模块化单体。设计基线见 [docs/28-commercial-backend-mvp.md](../docs/28-commercial-backend-mvp.md)，
实施说明与差距清单见 [docs/29-cloud-backend-implementation.md](../docs/29-cloud-backend-implementation.md)。

**当前状态：内测实现，无官方生产地址。** 契约结果以 `npm run test:server` 的实际输出为准，不满足[对外发布门禁](../docs/29-cloud-backend-implementation.md#5-距发布还差什么)。

## 跑起来

```bash
# 开发（默认数据目录 var/cloud，自动派生开发密钥）
npm run server

# 指定端口与数据目录
CLOUD_PORT=8787 CLOUD_DATA_DIR=./var/cloud npm run server

# 本机捕获合成测试验证码（只写 JSONL，不发送真实邮件）
CLOUD_MAILER=file npm run server
# → .tmp/cloud-mail.jsonl，每行一条 {to, code, purpose}

# 契约测试
npm run test:server
```

默认绑定 `127.0.0.1`，用 `GET /api/cloud/v1/health` 确认服务启动。不需要公网或真实邮件即可复测契约。生产模式拒绝过短的两个独立服务密钥和空邮件驱动，选择 webhook 时要求配置目标 URL。生产运维方案应采用经过评审的 HTTPS 地址与真实邮件 webhook，经受控反向代理接入；本机 JSONL 接码和开发默认密钥不能用于对外服务。

## 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `CLOUD_PORT` / `CLOUD_HOST` | `8787` / `127.0.0.1` | 监听地址 |
| `CLOUD_DATA_DIR` | `var/cloud` | 文件存储目录（`db.json`） |
| `CLOUD_TOKEN_SECRET` | 开发密钥 | 访问令牌签名；生产必填 |
| `CLOUD_OTP_SECRET` | 开发密钥 | 验证码 HMAC 摘要；生产必填 |
| `CLOUD_ACCESS_TTL_SECONDS` | `900` | 访问令牌有效期 |
| `CLOUD_REFRESH_TTL_DAYS` | `30` | 刷新令牌有效期 |
| `CLOUD_OTP_TTL_SECONDS` | `600` | 验证码有效期 |
| `CLOUD_OTP_MAX_ATTEMPTS` | `5` | 单次挑战允许的错误次数 |
| `CLOUD_MAX_SNAPSHOT_BYTES` | `67108864` | 快照上限（规范化 UTF-8 字节） |
| `CLOUD_MAX_BODY_BYTES` | 65 MiB | 请求体封装上限；单独配置，改快照上限不会自动改它 |
| `CLOUD_MAILER` | `null` | `null` / `file` / `webhook` |
| `CLOUD_CORS_ORIGINS` | 空 | 同源默认不发 CORS 头；需要跨源时以逗号分隔，精确匹配允许的 Origin（协议、域名和端口），不使用通配 |
| `CLOUD_TRUST_PROXY` | 关 | 只有设为 `1` 才读 `X-Forwarded-For` |

## 接口

以下路径以 `/api/cloud/v1` 为前缀。账号认证、商业云代次和删除规则不适用于 `scripts/sync-server.mjs` 的单人自托管 v1。

| 方法与路径 | 说明 |
|---|---|
| `POST /auth/code` | 发验证码。`{email, purpose?}`，`purpose` ∈ `login` / `delete_dataset` / `delete_account`。接受请求返回 202，与是否注册无关；无效参数或 IP 限流仍有独立错误。 |
| `POST /auth/verify` | 校验并建会话。非 `login` 用途额外返回 `recentAuthToken`（10 分钟、单次、绑定用途）。 |
| `POST /auth/refresh` | 轮换刷新令牌；旧令牌重放 → 撤销整条会话。 |
| `POST /auth/logout` | 撤销当前设备会话。 |
| `GET /devices` · `DELETE /devices/{sessionId}` | 设备列表与撤销；他人设备一律 404。 |
| `GET /dataset` | `never_initialized` / `active` / `deleted`；`active` 带快照与强 ETag。 |
| `PUT /dataset` | 初始化 `If-None-Match: *`；更新 `If-Match: <etag>`。必须带 `Idempotency-Key`。 |
| `GET /dataset/versions` · `GET /dataset/versions/{versionId}` | 最近 30 天内最多 10 份不同于当前快照的历史内容，满 30 天不可用。目录和详情使用同一规则。 |
| `POST /dataset/replace` | 用本机替换云端：换 `datasetId`、推进 `epoch`，旧数据进历史。 |
| `POST /dataset/reinitialize` | 仅 `deleted` 可用，`If-Match` 用删除代次令牌。 |
| `DELETE /dataset` | 清空云端：需 `X-Recent-Auth`（`delete_dataset`）+ `If-Match` + 幂等键。 |
| `DELETE /account` | 注销：需 `X-Recent-Auth`（`delete_account`）、幂等键及客户端生成的状态查询凭证。 |
| `GET /account/deletion` | 无登录查询删除状态，`X-Status-Token` 只回有限字段。 |
| `GET /health` | 存活探针，不含任何用户数据。 |

写入顺序固定为：认证 → 限大小 → 算请求哈希 → 事务内查幂等 → 查代次 → 查条件 → 校验快照 → 提交。
**幂等先于条件**是刻意设计：成功写入会推进 revision，客户端断网重试时旧 `If-Match` 必然 412，
若先查条件则重试永远失败。

## 安全实现要点

| 主题 | 做法 |
|---|---|
| 验证码 | 6 位 `crypto.randomInt`；HMAC(服务端密钥, `challengeId:code`) 摘要；10 分钟、单次、5 次错误；同邮箱同用途只保留一个有效挑战 |
| 令牌 | 访问 15 分钟（HMAC 签名，非 JWT 库）；刷新 30 天，服务端只存 SHA-256 摘要，每次使用轮换；重放即撤销会话 |
| 授权 | 只认认证上下文；`accountId`、`datasetId` 等客户端字段一律不作为依据 |
| 撤销 | 每个受保护请求都查会话状态，不等令牌过期 |
| 数据隔离 | 他人资源统一 404，避免"存在但不属于你"的探测 |
| 幂等 | 作用域 `账号|方法|路径|键`，7 天；同键异请求 409 |
| 日志 | 只有请求 id / 路径 / 状态码 / 耗时；审计用账号指纹，无邮箱、无验证码、无业务正文 |
| 台账 | 删除台账与业务状态同一份原子写；哈希链可在启动时校验，不连续直接拒绝启动 |
| 响应头 | 全部 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff` |

## 存储

- `store/memory.mjs`：测试用。内存和文件两种实现都由 `store/transaction.mjs` 串行提交整份状态。
- `store/file.mjs`：单机部署用。整份状态原子提交（临时文件 → fsync → rename → fsync 目录），
  临时文件提交后才发布新状态；解析失败、版本不兼容、核心集合缺失、台账断链或末序号不符均**拒绝启动**，不以空库启动。部分文件系统不支持目录 fsync，不能把原子 rename 当成掉电或灾备保证。
- `store/schema.sql`：PostgreSQL 生产结构（**尚未执行**）。换 PG 时只需替换 store 端口实现，
  路由层不动；但必须补 `pg_advisory_xact_lock` 串行化与跨故障域台账复制。

## 已知限制

1. 单进程单实例：文件存储 + 进程内锁，不能水平扩展。
2. 每次写入克隆整份状态（含快照）：64 MiB 快照下的耗时与内存**未实测**（CB-A16）。
3. 运维备份、跨故障域台账复制、灾备演练**未实现**（CB-A17 / A23 未通过）。
4. 客户端已有内测登录、绑定预览、明确选择上传或采用云端和基本冲突处理；没有官方端点，不代表自动合并或正式同步已上线。
5. 支持显式跨源白名单；PWA 会话威胁评审及部署边界仍未完成。程序内测能力不等于公网放行。
