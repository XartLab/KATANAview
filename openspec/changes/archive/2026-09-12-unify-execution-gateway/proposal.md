## Why

KATANAview 当前把“全局交易锁”写成了产品红线，但实际存在三份互不共享的锁状态，TradingView Terminal 还会在未传 `brokerFactory` 时自动启用可成交的 mock broker，并允许 `options.broker_factory` 覆盖组件配置。继续开发 Replay Account、Smart DOM 或 PAPER 撮合之前，必须先建立单一、fail-closed、可审计的执行权威。

## What Changes

- 新增应用级 Execution Gateway，成为 DOM、Trade Ticket 和全局交易热键的唯一意图入口，并持有唯一交易锁快照。
- 每次 place/modify/cancel/close/flatten/reverse 意图都返回统一 RiskGate verdict，并产生单调序号的审计记录。
- TradingView Terminal 默认变为只读：不自动安装 mock broker；只有显式 `brokerFactory` 或显式 `brokerMode="mock"` 才能开启 broker surface。
- 无 broker 时强制移除交易 features，并阻止 `options` escape hatch 注入 `broker_factory`、`broker_config` 或交易 feature 配置。
- TV 面板显示与同一 Execution Gateway 一致的锁状态；当前 change 不给 TV 接入正向成交能力。
- 更新兼容矩阵和验收证据，只有跨表面绕行路径消失后才移除当前商业级阻断标记。

**Non-goals:** 本 change 不实现 Replay Account、PAPER 撮合、真实经纪商、订单生命周期持久化、统一行情时间线或正向成交；这些属于后续纵向 changes。

## Capabilities

### New Capabilities

- `execution-authority`: 单一交易锁、统一意图入口、审计记录以及 TradingView broker fail-closed 边界。

### Modified Capabilities

无。仓库当前没有已归档 OpenSpec capability；本 change 建立第一份正式行为规格。

## Impact

- `lib/risk-gate.ts` 继续拥有 P0 拒绝策略；新增独立 execution runtime，避免继续增加 `Terminal` 的 CC=164 热点。
- `components/terminal/terminal.tsx` 只负责创建并向 `PanelContext` 注入 gateway。
- `components/terminal/panel-registry.tsx`、DOM、Trade Ticket、TV Terminal 面板改为消费同一个 gateway port。
- `packages/tv-chart/src/TradingTerminal.tsx` 的默认 broker 行为从隐式 mock 改为显式 opt-in；这是安全收紧，使用内置 mock 的外部调用方需要增加 `brokerMode="mock"`。
- 新增 gateway 与 TradingTerminal policy 的确定性单元测试；不增加依赖。
