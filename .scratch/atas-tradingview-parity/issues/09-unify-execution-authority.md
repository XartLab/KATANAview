# 收口终端执行权威

Type: task
Status: resolved
Labels: ready-for-agent, safety, execution
OpenSpec: `openspec/changes/unify-execution-gateway`

## Question

在继续 Replay Account、PAPER 撮合和 Smart DOM 之前，怎样消除 DOM、Trade Ticket、全局热键与 TradingView Terminal 之间互相绕过的锁状态和 broker 入口？

## Answer

采用 `unify-execution-gateway` change：每个 Terminal 只创建一个 Execution Gateway；DOM、Trade Ticket 和全局热键共享其锁与审计；TradingView wrapper 默认只读，mock broker 必须显式开启。本 change 只建立 fail-closed 边界，不实现正向成交。

## Acceptance

- DOM、Trade Ticket 和全局热键使用同一个 gateway 实例与锁快照。
- P0 在锁定和解锁状态下都拒绝所有交易意图，并留下有 source/sequence 的有界审计。
- TradingTerminal 未显式提供 broker 时不创建 mock broker，generic options 不能重新注入 broker 或交易 features。
- 相关测试、package typecheck、全量测试、build、Sentrux 和 Code Intel 均有新鲜验证结果或明确记录的缺口。

## Comments

- OpenSpec 拥有批准 change 的稳定规格与实现 checklist；本 ticket 只维护跨 change 的可变状态与证据链接。
- 后续正向 Replay 执行必须另开 change，先建立独立 Replay Account、统一行情时间线和确定性撮合。

## Evidence

- OpenSpec `unify-execution-gateway`：11/11 tasks complete，validation passed。
- 定向测试 3 files / 20 tests；全量测试 38 files / 529 tests；package/root typecheck 与 `pnpm build` 全部通过。
- 浏览器验证：DOM 解锁/重锁会同步更新 TV Terminal 的同一 Execution Gateway 指示器；TV 默认显示 Broker 未连接 / TradingView 只读；console 0 error。
- Code Intel artifact `20260713-175203`：7 passed / 0 failed，Sentrux gate/check passed，`noDegradation=True`，quality baseline `4486 → 4491`。
- Sentrux `session_end` 的一次采样曾报告 `4486 → 4445`，但同次 rules/gate 与随后 normal pipeline 均判定无结构回归；已在 OpenSpec evidence 中保留该口径差异。

## Follow-up frontier

下一条产品纵切不是恢复隐式 mock，而是明确 canonical Account / Order Lifecycle，并拆出 Replay Account、统一行情时间线与确定性限价撮合 change。
