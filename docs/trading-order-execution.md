# 交易下单安全契约

## 当前交付边界

`POST /api/trading/orders` 是唯一的服务端交易入口。请求必须先经过服务端 schema、账户类型、trade 权限、交易锁、数量/名义金额上限和幂等键检查，再由 `ExecutionGateway.submitPaper('server_api', ...)` 记录审计并进入模拟 seam。

默认账户是 `paper`，默认状态是交易锁定。解除锁定只能通过已有 `ExecutionGateway` 的显式 PAPER 解锁动作。成功响应只表示：

```json
{
  "status": "dry_run",
  "mode": "paper",
  "simulation": { "status": "admitted_for_simulation" }
}
```

这不是订单、委托、成交、持仓或账户余额变更；当前没有 paper ledger。fixture simulator 不访问网络，也不保存经纪商状态。

## 请求契约

必填字段：`kind`（`market`/`limit`）、`symbol`、`side`、`qty`、`clientOrderId`、`idempotencyKey`。`limit` 必须带正数 `price`；`market` 不接受 `price`。未知字段一律拒绝，因此密码、API key、提现参数等不会被接收。服务端使用 `TRADING_MAX_ORDER_QTY` 与 `TRADING_MAX_ORDER_NOTIONAL`（无效值回退到安全默认值）执行上限。

同一 actor、账户模式和 `idempotencyKey` 的同一请求返回同一个 dry-run 结果；复用 key 改变订单内容会拒绝。审计记录只保留 `actorId`、`requestId`、模式、客户端订单号和幂等键，不记录凭据。
当前仓库没有 session/auth middleware。route 固定使用空 permissions、`trustedAuthorization=false` 和不可伪造的匿名 actor；客户端传入的 `x-trading-permission`、`x-human-confirmed`、actor header 都会被忽略。因而直接调用 API 会得到 `403 PERMISSION_REQUIRED`，包括 paper dry-run；paper 测试只能通过服务端注入的真实 session context，当前没有 unlock endpoint。

## Live 前置条件与阻塞项

Live 请求必须同时满足：

1. `TRADING_EXECUTION_MODE=live`；
2. `TRADING_LIVE_ENABLED=true`；
3. 权威服务端认证上下文（`trustedAuthorization`）；
4. `trade` 权限（不是 read-only）；
5. 人类确认；
6. 权威 LIVE 账户和已解锁交易锁；
7. 已审计、持久化的幂等与账户状态。

本版本明确不满足第 3、6、7 项，且没有连接任何 live adapter。因此 live 始终返回 `REJECTED`（`LIVE_DISABLED`、`LIVE_AUTHORIZATION_REQUIRED`、`TRADING_LOCKED` 或 `LIVE_ADAPTER_UNAVAILABLE/NOT_CONFIGURED`），不会发出交易所请求。密码和 API key 必须由未来的服务端密钥管理/adapter 持有，绝不通过客户端 API 传递。

当前幂等表和审计快照是进程内有界状态；多实例部署前必须接入持久化幂等存储、durable audit log、权威 paper ledger/account service，并在其完成前保持 live 关闭。
