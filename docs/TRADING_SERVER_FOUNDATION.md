# Server trading foundation

当前服务端交易接口只提供安全基础层，默认 fail-closed：

- `app/api/trading/orders` 必须先取得服务端认证上下文；认证 provider 不可用时返回 `503 AUTH_UNAVAILABLE`。客户端 headers 和订单 JSON 不能声明身份、权限、确认或凭据。
- `TradingRequestContext` 携带 actor、可选 account ownership、RBAC permissions、可信授权和人工确认。`TradingAccountAuthority` 是账户类型与 ownership 的权威检查点。
- 所有执行尝试继续经过唯一 `ExecutionGateway`，共享交易锁与 kill switch；live adapter 永远不在此基础层调用。
- 幂等记录通过 `TradingOrderRepository` 持久化。生产 route 当前注入 `createUnavailableOrderRepository()`，因此认证成功但没有配置数据库时返回 `503 PERSISTENCE_UNAVAILABLE`，不会使用内存冒充持久化。`createInMemoryTestOrderRepository` 仅供测试。
- `createSqlOrderRepository` 只接受既有 SQLite/Postgres 驱动的参数化 query executor，不捆绑驱动或凭据；Postgres 使用 `$n` 参数，SQLite 使用 `?`。调用方必须提供事务边界和唯一键冲突处理。
- `trading-safety.ts` 提供人工确认 token 状态机、fail-closed auth provider，以及 sandbox/canary/live allowlist adapter seams。默认 adapter 断开；没有真实订单发送能力。

## 明确 blocker

本仓库当前没有认证/session provider、数据库驱动/连接、账户账本或真实 broker SDK。因此不能声称已完成真实认证、持久化账本、broker 状态同步、reconcile、MFA、canary 或 rollback。接入这些能力前必须由部署层注入受限实现，并保留 fail-closed 默认值。

## OKX CLI adapter boundary

本机调查了全局 `@okx_ai/okx-trade-cli@1.4.2`（`okx --help`、`okx spot --help`、`okx swap --help` 和本地 README）；CLI 同时包含 market/account 读操作与 spot/swap 等写操作。调查没有读取 `~/.okx/config.toml`，也没有调用任何交易命令。

`lib/okx-broker-adapter.ts` 只实现严格的 demo `argv` builder，并固定 `--demo --json spot place` 参数；不接受任意 flags、shell 语法、凭据或不安全 profile。adapter 的 `place`、status、reconcile、cancel 全部保持 disconnected/unavailable，live 永久 unavailable。即使传入 live gates，也不会启动 `okx` 进程。真正的 stdout JSON schema、超时、redaction、幂等与状态同步必须在未来经安全审查后注入受限进程协议；不能把 demo command builder 当作已验证下单。
