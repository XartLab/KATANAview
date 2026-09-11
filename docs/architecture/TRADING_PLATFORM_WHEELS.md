# KATANAview 交易平台轮子选型与落地边界

> 状态：implementation-ready design；本文件只定义选型、接口边界、迁移阶段和前置条件，不修改业务代码。
>
> 适用范围：Next.js 16 + React 19 的 Windows 单用户本地运行，逐步扩展到多用户/多实例团队部署。

## 1. 决策摘要

### 1.1 采用

| 能力 | 选型 | 责任边界 |
| --- | --- | --- |
| 身份、session、认证 | **Better Auth** | 身份/session/cookie/OAuth 或凭据认证；服务端每个受保护路由重新验证 session |
| MFA | **Better Auth `twoFactor` plugin** | TOTP/OTP、backup codes、trusted device；交易批准要求足够的 MFA assurance |
| ORM 与数据库访问 | **Drizzle ORM** + `@better-auth/drizzle-adapter` | Auth schema 与交易域 schema 共享一个数据库连接/事务抽象 |
| Migration | **Drizzle Kit** | 唯一 migration owner；`auth generate` 生成 Auth schema，Drizzle Kit `generate`/`migrate` 产生并应用仓库内 SQL |
| 本地数据库 | SQLite 文件（Drizzle SQLite driver） | 单用户、单写者、短事务；默认只启用 Replay/PAPER，不启用 LIVE |
| 团队数据库 | PostgreSQL（Drizzle `node-postgres` 或 `postgres.js` driver） | 多实例、行锁、事务 advisory lock、RLS/审计查询；迁移在发布阶段运行 |
| 精确数值 | **decimal.js** | 价格、数量、费用、现金余额使用字符串输入和 Decimal 运算；不得用 JS `number` 作为账本精度来源 |
| 生命周期建模 | **XState v5**（可选、推荐用于明确状态图） | 订单/批准状态机和可视化转移；不替代数据库事件、锁或审计 |
| 长运行流程 | **Temporal TypeScript SDK**（未来团队模式可选） | 跨重启审批、broker activity、超时和人工 signal；需要 Temporal Service + Worker，不进入本地首个切片 |
| broker 沙盒 | 首选有官方 REST/SDK 的 broker sandbox；跨交易所时可用 **CCXT** adapter | adapter 只负责外部 API、状态归一化和 reconcile；不负责 KATANA 账本、认证或交易锁 |
| 本地进程锁 | SQLite 写事务；必要时 `proper-lockfile` 包围跨进程本地临界区 | 只保护本机文件/进程；不能冒充团队分布式锁或账户权威 |
| 团队共享锁 | PostgreSQL `SELECT ... FOR UPDATE` + transaction-level advisory lock | 锁必须与账户/订单事务同一数据库、短持有、事务结束自动释放 |

### 1.2 不采用

- **不手写认证、session、MFA、ORM、migration、分布式锁或 broker 签名协议**。这些由上表的成熟库/数据库/官方 SDK 提供。
- 账本中的 `OrderRequested`、`FillReceived`、`PositionAdjusted` 等**产品领域事件不可避免地需要由本产品定义**；这不是手写基础设施。事件的持久化、事务、唯一约束和查询必须由 Drizzle + SQLite/PostgreSQL 完成。
- 不把 `@tanstack/db` 当作持久化层：它虽在根依赖中，但仓库没有使用配置；也没有 server DB、driver 或 migration。
- 不把 fixture、Replay Account、模拟交易账户和实盘交易账户合并成一个模式。
- 不把 OpenAlice 当作交易执行组件。仓库没有 OpenAlice 文档、依赖或引用；当前只有 `scripts/opencli-alternative-data.mjs` 的 OpenCLI 只读/离线数据桥。OpenAlice 只能借鉴只读数据 contract（schema、provenance、sequence、freshness、ToS metadata），不得借鉴其命令执行、凭据或交易能力。
  **[2026-09-11 部分取代，见 `docs/ux/UX_DECISION_LEDGER.md` D-010]**：用户裁定 OpenAlice 内置进 KATANAview、采用同一 Alice 架构、可回流（`openspec/changes/openalice-embedded/`）。"无依赖/无引用"不再成立；具体依赖形式（HTTP / 包 / iframe）、只读与否、执行边界由该提案待裁，本行"不作交易执行组件"在裁定前仍成立。

## 2. 当前仓库事实与硬边界

当前仓库已经有安全 seam，但没有生产交易基础设施：

- `docs/TRADING_SERVER_FOUNDATION.md` 明确记录：没有 auth/session provider、数据库 driver/connection、账户账本或真实 broker SDK；生产 route 注入 unavailable repository，默认 fail-closed。
- `docs/trading-order-execution.md` 明确记录：`POST /api/trading/orders` 只产生 PAPER dry-run；没有 paper ledger；idempotency/audit 仍是进程内有界状态；live 的 auth、权威账户、持久化状态和 adapter 均未满足。
- `lib/okx-broker-adapter.ts` 只构造严格 allowlisted OKX demo argv；`place`、`cancel`、`getStatus`、`reconcile` 均 disconnected，不启动 CLI。
- `lib/paper-broker.ts` 和 `components/terminal/panels/positions-orders.tsx` 只提供确定性 fixture snapshot。现有 `working/filled/cancelled/rejected` status 是展示数据，不是权威生命周期。
- 根目录应用脚本为 `predev`/`prebuild` 加 `next dev/build/start/test`，没有 DB/auth/migrate/deploy 脚本；README 另有独立 FastAPI/VBT service。当前部署形态应按 Node `next start` + 独立 VBT 服务理解，不得假设静态 export、Vercel 或容器已经存在。
- `AGENTS.md` 要求所有执行入口经过唯一 Execution Gateway，禁止 vendor adapter/mock broker 绕过交易锁和账户权威。

**持续硬门禁：** auth、数据库、账户状态、broker 状态或锁的任何未知/不可用，都必须拒绝执行并留下可查询的失败审计；在这些能力完成前，LIVE 永远关闭。

## 3. 目标分层架构

```text
Browser / panels / AI hypothesis
          │  (never credentials; never direct broker call)
          ▼
Next.js server route + Better Auth session/MFA
          ▼
Authorization policy (trade permission, account ownership, approval)
          ▼
Execution Gateway (single lock/kill-switch/idempotency boundary)
          ├── SQLite/PostgreSQL transaction
          │     ├── append-only order/account/audit events
          │     ├── current projections (orders, fills, positions, cash)
          │     └── unique idempotency + approval records
          └── BrokerAdapter (sandbox/canary/live, default disconnected)
                  ├── official REST/SDK adapter, or CCXT adapter
                  └── broker status stream/poll + reconcile
```

### 3.1 核心身份与授权接口

以下是应用层 contract；认证实现不得由本项目重新实现：

```ts
type AccountMode = 'replay' | 'paper' | 'live'
type MfaAssurance = 'none' | 'single_factor' | 'two_factor' | 'step_up'

type TradingPrincipal = {
  actorId: string
  sessionId: string
  accountIds: readonly string[]
  permissions: readonly ('read' | 'trade' | 'approve' | 'admin')[]
  mfa: MfaAssurance
}

interface AuthProvider {
  getPrincipal(request: Request): Promise<TradingPrincipal | null>
}

interface ApprovalPolicy {
  canSubmit(principal: TradingPrincipal, accountMode: AccountMode): boolean
  requiredMfa(accountMode: AccountMode, notional: string): MfaAssurance
}
```

Better Auth 挂载 Next App Router `/api/auth/[...all]/route.ts`。每个 server route/page 直接调用 session API；proxy/cookie-only 检查只能用于早期过滤，不能作为授权证明。交易 route 不接受 JSON/header 中的 actor、permission、human confirmation、password、API key 或 broker credential。

团队模式可在 Better Auth 之后增加 Casbin（RBAC/ABAC/ReBAC）进行策略判定；Casbin 不提供认证、用户或角色生命周期，不能单独使用。

### 3.2 数据与事务接口

Drizzle 是唯一数据库访问/迁移入口。业务服务可以依赖窄接口，但不得重新引入 raw driver、request-time DDL 或第二套 ORM：

```ts
type IdempotencyScope = {
  actorId: string
  accountId: string
  accountMode: AccountMode
  idempotencyKey: string
}

type StoredCommand = {
  requestHash: string
  result: unknown
  createdAt: string
}

type AccountEvent = {
  eventId: string
  accountId: string
  accountMode: AccountMode
  type: string
  payload: Record<string, unknown>
  occurredAt: string
}

type OrderEvent = AccountEvent & { orderId: string }
type AuditEvent = AccountEvent & { actorId: string; requestId: string }

type CanonicalOrder = {
  orderId: string
  accountId: string
  accountMode: AccountMode
  clientOrderId: string
  idempotencyKey: string
  instrumentRef: { venue: string; code: string }
  side: 'buy' | 'sell'
  kind: 'market' | 'limit'
  qty: string
  price?: string
}

type ReconcileSnapshot = {
  accountId: string
  observedAt: string
  orders: readonly Record<string, unknown>[]
  positions: readonly Record<string, unknown>[]
  balances: readonly Record<string, unknown>[]
}

interface TradingStore {
  transaction<T>(fn: (tx: TradingTx) => Promise<T>): Promise<T>
}

interface TradingTx {
  getIdempotency(scope: IdempotencyScope): Promise<StoredCommand | null>
  appendEvents(events: readonly AccountEvent[]): Promise<void>
  appendAudit(event: AuditEvent): Promise<void>
  projectOrder(event: OrderEvent): Promise<void>
  projectAccount(event: AccountEvent): Promise<void>
  getExecutionLock(accountId: string): Promise<void>
}
```

`TradingStore` 的实现使用 Drizzle transactions、外键、CHECK/UNIQUE constraints 和 migration-created tables。`lib/trading-order-repository.ts` 的 caller-supplied SQL executor 只能作为迁移过渡 seam；Drizzle schema 接管后移除 request-time `CREATE TABLE IF NOT EXISTS`，并在同一事务内写入 idempotency、事件、projection 和审计。

#### 数据分区

所有订单、事件、持仓、资金和审计记录必须带：

- `accountId`、`accountMode`（REPLAY/PAPER/LIVE）、`actorId`
- `orderId`、`clientOrderId`、`idempotencyKey`
- `instrumentRef`（venue + instrument code；代码单独不构成唯一品种）
- `occurredAt`、`observedAt`、`source`、`schemaVersion`
- broker adapter 的 `environment` 和 `brokerOrderId`（如有）

Replay Account、模拟交易账户和实盘交易账户使用不同 account identity 和不同 event stream；任何 projection 读取都必须按 accountId/mode 过滤。

## 4. 账本、订单状态与审计所有权

### 4.1 Append-only domain events

权威事实是不可变事件；展示表是可重建 projection。初始事件集合：

- `OrderRequested`、`OrderApproved`、`OrderRejected`
- `OrderSubmitted`、`BrokerAccepted`、`BrokerRejected`
- `FillReceived`、`OrderPartiallyFilled`、`OrderFilled`
- `CancelRequested`、`OrderCancelled`、`OrderUnknown`
- `CashAdjusted`、`PositionAdjusted`、`FeeCharged`
- `ReconciliationObserved`、`ReconciliationMismatch`
- `KillSwitchEnabled`、`KillSwitchDisabled`

事件必须追加而不是 UPDATE/DELETE；修正使用新的 compensating event。每条 fill 必须有稳定的 broker trade/fill id 或受控 deduplication key。相同 event 重放不得重复改变 position/cash。

### 4.2 Canonical order lifecycle

至少支持以下产品状态：

```text
DRAFT
 → PENDING_APPROVAL
 → APPROVED
 → SUBMITTING
 → ACCEPTED
 → PARTIALLY_FILLED
 → FILLED

PENDING_APPROVAL → REJECTED
SUBMITTING → UNKNOWN (timeout/ambiguous response)
ACCEPTED/PARTIALLY_FILLED → CANCEL_PENDING → CANCELLED
任何状态 → RECONCILIATION_REQUIRED (外部与本地不一致)
```

`UNKNOWN` 绝不自动重发；先以 broker order id/client order id 查询，再通过 reconcile 决定下一事件。外部 broker status 映射到 canonical status 时保留原始 payload 的受限、脱敏版本和 adapter version。

### 4.3 Holdings/cash ledger

持仓和现金不是 fixture 赋值：由 fill、fee、deposit/withdrawal 和明确调整事件推导。数量、价格、费用和余额：

- 用 `decimal.js`，所有输入先作为 string 构造 Decimal；禁止浮点 `number` 直接进入账本。
- 数据库存为 canonical decimal text（或经领域确认可安全使用的整数最小单位），并保存 currency/asset scale。
- projection 更新和对应 append-only event 必须在同一事务；不能先写 projection、再异步补事件。
- 同一 `accountId + instrumentRef` 的 position projection 必须有唯一约束；broker reconcile 只能产生观察/差异事件，不能无审计覆盖内部事实。

### 4.4 Durable audit

审计由应用数据库拥有，不由 console/log aggregation 拥有。至少持久化：actor/session、account/mode、requestId、order/client/idempotency id、gateway decision、approval/MFA assurance、lock/kill-switch snapshot、adapter/environment、result/error code、timestamps、schema/version 和 provenance。凭据、API key、TOTP secret、完整 broker authorization header 永不写入事件、审计或日志。

审计 append 与命令决策必须在同一个 DB transaction；DB 不可用时请求失败且不调用 broker。查询可投影/索引，但原始 audit event 只追加。生产部署再将数据库备份、保留期、访问控制和脱敏日志纳入运营策略。

## 5. 交易 adapter、sandbox、status 与 reconcile

### 5.1 Adapter contract

```ts
type BrokerEnvironment = 'sandbox' | 'canary' | 'live'

type BrokerResult =
  | { status: 'accepted' | 'rejected' | 'unknown'; environment: BrokerEnvironment; brokerOrderId?: string; reason?: string }
  | { status: 'unavailable'; environment: BrokerEnvironment; reason: string }

interface BrokerAdapter {
  readonly environment: BrokerEnvironment
  place(order: CanonicalOrder): Promise<BrokerResult>
  cancel(input: { brokerOrderId: string; clientOrderId?: string }): Promise<BrokerResult>
  getStatus(input: { brokerOrderId?: string; clientOrderId: string }): Promise<BrokerResult>
  reconcile(accountId: string): Promise<ReconcileSnapshot>
}
```

Adapter 是唯一能接触 broker credentials/endpoint 的 server-side component。它不能创建用户、授予交易权限、修改交易锁、写本地 projection 或绕过 Gateway。

### 5.2 CCXT 与官方 REST adapter 的选择

- 有稳定 sandbox、官方 SDK/REST 文档和明确 streaming/status 语义的 broker：优先**官方 REST/SDK adapter**，把原始 API schema、rate limit、错误码和 endpoint allowlist 固定在 adapter 内。
- 需要跨交易所统一接口时可使用 **CCXT**。CCXT manual 提供 `fetchBalance`、`createOrder`、`cancelOrder`、`fetchOrder`、open/closed orders、trades 和 positions 等统一 API；各交易所能力不同，必须检查 `exchange.has`。
- CCXT sandbox 必须在创建 exchange 后、任何其他调用前立即 `setSandboxMode(true)`；sandbox keys 与 production keys 不可互换。adapter 构造后检查 endpoint/environment，禁止由请求参数选择 host。
- CCXT 明确说明部分交易所没有 closed/all-order history，此时应用必须自行持久化并以 open orders/trades/status reconcile。故 CCXT 不是 KATANA ledger/audit。
- 当前 OKX adapter 仍 disconnected。真正启用前需要经过审查的受限进程/REST protocol、stdout/error schema、timeout、redaction、idempotency、status polling/stream 和 reconcile；demo argv builder 不能作为已验证下单。

### 5.3 Sandbox/canary/live gates

| 门 | 允许条件 | 失败行为 |
| --- | --- | --- |
| Sandbox | `accountMode=PAPER` 或明确 sandbox account；sandbox endpoint/key；Gateway unlocked；trade permission | 不满足即拒绝，不回落 live |
| Canary | 独立 canary account/key/endpoint；固定 allowlist；极小 qty/notional；人工批准；全量审计 | 任何 mismatch、timeout、异常 rate 或 reconcile drift 都锁定 canary account |
| Live | 产品/安全/运营批准；独立 live account/key；MFA step-up；human approval；kill switch 可验证；持久化 ledger/audit/idempotency；reconcile green | 当前永远 `LIVE_ADAPTER_UNAVAILABLE`/拒绝；不得发送请求 |

所有环境的 credentials 只由部署 secret store/受限 server process 提供；浏览器、AI prompt、订单 JSON 和客户端 header 不得携带。

## 6. Approval、MFA、kill switch 与恢复

1. **认证：** Better Auth session 解析出 actor 和 account ownership。
2. **授权：** `trade` 仅允许提交；高风险/团队场景需要独立 `approve`。Casbin（团队阶段）只做 policy decision。
3. **MFA：** Better Auth `twoFactor` plugin 管理 TOTP/OTP、backup codes 和 trusted devices。交易批准保存 `mfaAssurance`、challenge id 和 expiry；高风险 notional、canary/live 必须 step-up。
4. **人类批准：** DB-backed single-use approval 绑定 `actorId + accountId + orderContentHash + expiresAt + mfaAssurance`；消费、撤销和过期均产生 audit event。现有进程内 confirmation token 只能作为测试/过渡实现。
5. **Kill switch：** Gateway 在 schema/authz/approval 后、DB event 与 broker call 前再次读取权威 kill-switch。kill-switch enabled、状态未知、DB 不可用、锁无法取得、reconcile 不健康，都 fail-closed；紧急启用可不依赖 UI，但解除必须有权限、MFA 和审计。
6. **恢复：** broker timeout 进入 `UNKNOWN`，禁止盲目 retry；先 `getStatus`/stream/reconcile。进程重启从 append-only events/projections 恢复，不能从内存 Map 推断已成交。

XState 可表达上述状态图并帮助测试非法 transition，但它不能单独提供 durable history、跨实例 lock 或外部 API retry。Temporal 只在需要跨重启长等待/人工 signal/worker retry 时引入；broker 网络调用放 Activity，Workflow 保持 deterministic，审批 signal 和 event history 作为额外证据。

## 7. Lock policy

### 7.1 Windows 本地 SQLite

- SQLite 允许多个 reader、单一 writer；所有订单/账本事务保持短小，并在事务内完成 lock → idempotency → event/projection → audit。
- 多个本地 Node 进程若必须共享同一 SQLite 文件，critical section 可使用 `proper-lockfile` 的 atomic `mkdir` lock；设置 stale/update/release，处理 compromised lock。该锁只覆盖本机/共享文件系统的进程协调，不能取代 SQLite transaction。
- SQLite `SQLITE_BUSY`、migration lock 或 file lock 失败时拒绝写入，不调用 broker；不得通过长重试掩盖锁争用。

### 7.2 PostgreSQL 团队模式

- 账户行或账户版本行使用 `SELECT ... FOR UPDATE`，确保同一账户的 order/fill/reconcile 变更串行。
- 对账户或 instrument lock key 使用 transaction-level advisory lock；事务结束自动释放。禁止 session-level lock 留在连接池中。
- lock acquisition、idempotency check、event append、projection 和 audit 在同一 transaction；避免持锁网络调用。需要调用 broker 时先记录 `SUBMITTING`，提交后短事务写回结果，再由 worker reconcile。
- PostgreSQL lock 只能保护使用同一 DB 的 KATANA workers；外部 broker 自身状态仍必须靠 idempotency/status/reconcile。不得把 Redis/file lock 当作账户权威。

## 8. Migration phases

### Phase 0 — 本文件与 contract（当前）

- 保留现有 fail-closed Gateway、fixture 和 disconnected adapters。
- 不改业务代码、不开放 live；确认产品、UX、账户模式和 A-001 replay acceptance。
- 选择一个 migration owner：Drizzle Kit；记录 schema version、rollback/backup 策略。

### Phase 1 — 本地身份与数据库骨架

- 安装并锁定 Better Auth、`@better-auth/drizzle-adapter`、Drizzle ORM/Kit、SQLite driver、decimal.js；更新 workspace scripts，但不在 route 做 migration。
- 建立 Better Auth schema、server session provider、2FA enrollment/challenge；所有 trading route 使用真实 server principal。
- 建立 SQLite schema：accounts、account_memberships、orders、order_events、fills、position/cash projections、idempotency、approvals、audit_events、kill_switch。
- `auth generate` 后由 Drizzle Kit generate/migrate 应用 schema；启动/发布阶段可运行 migrate，用户请求不得改 schema。

### Phase 2 — Replay/PAPER authoritative ledger

- 用 `accountId + accountMode` 替换 fixture 作为持仓/订单/成交/资金权威；fixture 仅保留显式 seed/import 工具。
- Gateway 将 order command、approval、idempotency、events、projection、audit 置于一个 SQLite transaction。
- 使用 decimal.js 和 deterministic event reducer；实现 duplicate fill、restart、replay/seek、corrupt/missing event 的测试和 recovery state。
- A-001 通过前，不接 broker network；LIVE 继续硬拒绝。

### Phase 3 — 一个 sandbox adapter

- 只选择一个有可靠 sandbox 的官方 adapter；若目标是多交易所，再评估 CCXT。
- 引入 endpoint/key/environment allowlist、server-only credential provider、status mapping、timeout→UNKNOWN、poll/stream 和 reconcile。
- PAPER/sandbox 仍与 Replay 隔离；所有 broker response 脱敏后保存；故障默认 account lock。

### Phase 4 — 团队 PostgreSQL 与审批

- 配置 TLS PostgreSQL 和 Drizzle `node-postgres`/`postgres.js` driver；迁移在 deployment job 执行，禁止并发 runner 竞争。
- 启用 row locks/advisory locks、account ownership、Casbin policy、step-up MFA、durable approvals、multi-instance worker 和 audit retention/backup。
- 用 PostgreSQL RLS（如最终部署策略采用）作为额外防线，但不能替代应用 account authorization。

### Phase 5 — Canary 与运营证据

- 独立 canary credentials/account、固定 limit、人工批准、dry-run/kill-switch drill、reconcile drift drill、timeout/duplicate-submit drill。
- 形成 browser journey、状态属性、故障恢复、审计查询、迁移/备份/回滚和监控证据。任何证据缺口都保持 live disabled。

### Phase 6 — Live（仅在批准后）

- 需要安全、产品、运营和部署负责人明确批准；验证 secret rotation、least privilege、backup restore、on-call、rate limit、broker terms/entitlement 和 rollback。
- Live adapter 仍只能由 Gateway 调用；任何未覆盖的 broker status、ledger mismatch、lock/audit failure 自动拒绝并锁定账户。

## 9. 外部前置条件

### 立即（本地单用户）

- Node.js 22+、pnpm 11+；Next Node server（`next build` + `next start`）。
- 本地 SQLite 文件路径、文件权限、备份/恢复目录；`BETTER_AUTH_SECRET`、base URL/cookie origin、session secret 不进仓库。
- Better Auth email/password 或 passkey 选择；启用 TOTP/backup-code enrollment；开发环境不得把 MFA secret 打印到日志。
- 明确 replay/paper account seed、instrument identity、decimal scale、event schema version。

### 团队/生产

- TLS PostgreSQL、连接池/超时、独立 migration runner、备份与 restore 演练、数据库监控和审计保留策略。
- Better Auth secret rotation、OAuth/passkey provider credentials（如采用）、邮件 delivery（如采用）、Casbin policy source/owner。
- broker sandbox/canary/live 账户、各环境不可互换的 keypair、endpoint allowlist、官方 API terms/rate limits；不能使用本地个人配置文件作为部署 secret store。
- 若启用 Temporal：Temporal Service、namespace、encryption/data converter 策略、TypeScript Worker 进程、task queue、可观测性和 worker deployment。
- 若启用 CCXT：目标交易所 sandbox 是否真实支持需要逐一确认；API capability matrix、sandbox keys、rate limits、status/history/reconcile gaps 必须登记。
- 当前仓库未提供 Docker/Vercel/Fly/Railway 等 deployment config；部署 owner 必须先选 Node host/容器和独立 VBT service 运维方式。

## 10. Rejected options and reasons

| 选项 | 结论 |
| --- | --- |
| Auth.js / `next-auth` 作为独立新栈 | 拒绝；官方文档说明 Auth.js 项目已加入 Better Auth。避免两个 auth stack。 |
| Clerk、Supabase、Firebase 作为当前默认 | 拒绝当前阶段；它们会引入云端身份/数据库运营前置条件，与 Windows 单用户、自托管 SQLite-first 目标不匹配。这不是对其安全性的否定。 |
| Prisma 或 Kysely 与 Drizzle 并存 | 拒绝；多个 ORM/migration owner 会产生 schema drift。Better Auth 的 `auth migrate` 自动路径主要针对内置 Kysely；采用 Drizzle adapter 后由 Drizzle Kit 统一 migration。 |
| 手写 JWT/session/TOTP、raw DB driver、request-time DDL | 拒绝；扩大安全和迁移 blast radius，违反“使用现成轮子”和 fail-closed 原则。 |
| SQLite 作为团队共享数据库 | 拒绝；SQLite 单 writer/`SQLITE_BUSY` 不等于多实例协调。团队切 PostgreSQL。 |
| `proper-lockfile` 作为团队账户锁 | 拒绝；它是文件级 stale lock utility，不是事务账户权威。仅限本地辅助协调。 |
| Redis lock 作为第一版 | 拒绝当前阶段；引入额外服务且不能替代 DB ledger transaction；团队优先 PostgreSQL transaction/advisory lock。 |
| TigerBeetle/KurrentDB/EventStore 作为第一版 ledger | 拒绝当前阶段；它们是外部服务/专用 event or financial DB，Windows 单用户会增加部署、备份和领域映射负担。仅在规模和合规要求证明必要时重新评估。 |
| Temporal 作为本地第一版审批 | 拒绝当前阶段；官方 TypeScript guide 要求 Temporal Service 和 Worker。先用 DB-backed approval + XState/短事务；长运行可靠流程再引入。 |
| CCXT 直接作为账户/持仓账本 | 拒绝；它只统一 broker API，交易所 history/status 能力不一致，官方文档也要求用户自行保存缺失的 order history。 |
| OpenAlice 作为交易或写入依赖                           | 拒绝；仓库无该依赖/文档/引用，需求证据不足。只允许借鉴其（若未来获得官方资料）只读数据 contracts，并经过 license/ToS/来源审查。**[2026-09-11 D-010 部分取代]**：OpenAlice 内置 / 同架构 / 可回流已获用户裁定；依赖形式与是否作为交易写入依赖由 `openalice-embedded` 提案待裁，裁定前本行拒绝仍成立。 |

## 11. 官方资料

- Better Auth introduction: <https://www.better-auth.com/docs/introduction>
- Better Auth + Next.js App Router: <https://better-auth.com/docs/integrations/next>
- Better Auth 2FA: <https://www.better-auth.com/docs/plugins/2fa>
- Better Auth database/migration concepts: <https://better-auth.com/docs/concepts/database>
- Better Auth Drizzle adapter: <https://better-auth.com/docs/adapters/drizzle>
- Drizzle SQLite: <https://orm.drizzle.team/docs/get-started-sqlite>
- Drizzle PostgreSQL: <https://orm.drizzle.team/docs/get-started-postgresql>
- Drizzle Kit migrate: <https://orm.drizzle.team/docs/drizzle-kit-migrate>
- Next.js deployment: <https://nextjs.org/docs/app/getting-started/deploying>
- SQLite transactions: <https://sqlite.org/lang_transaction.html>
- PostgreSQL explicit/ advisory locking: <https://www.postgresql.org/docs/current/explicit-locking.html>
- `proper-lockfile` README: <https://github.com/moxystudio/node-proper-lockfile#readme>
- CCXT manual, sandbox and unified APIs: <https://github.com/ccxt/ccxt/wiki/Manual#testnet-sandbox-environments>
- Alpaca paper trading: <https://docs.alpaca.markets/docs/paper-trading>
- Alpaca order status/streaming: <https://docs.alpaca.markets/docs/orders-at-alpaca>
- XState: <https://stately.ai/docs/xstate>
- XState persistence/event sourcing caveats: <https://stately.ai/docs/persistence>
- Temporal Workflows: <https://docs.temporal.io/workflows>
- Temporal TypeScript SDK: <https://docs.temporal.io/develop/typescript>
- Casbin overview: <https://casbin.apache.org/docs/overview/>
- decimal.js: <https://github.com/MikeMcl/decimal.js#readme>
- KurrentDB Node client (optional future event store): <https://docs.kurrent.io/clients/node/>
- TigerBeetle (optional future financial transaction DB): <https://docs.tigerbeetle.com/>
