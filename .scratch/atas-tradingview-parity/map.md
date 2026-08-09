# ATAS / TradingView 承诺兑现路线图

Status: active
Label: wayfinder:map

## Destination

形成一套经证据核定、可进入 OpenSpec OPSX 的 program 规格：覆盖所有当前有效的 ATAS / TradingView 对齐承诺，明确顺序、依赖、验收和不做项；在此之前不扩张新的量化前端功能。

## Notes

- 领域语言以 `CONTEXT.md` 为准。
- 产品决策以 `docs/ux/UX_DECISION_LEDGER.md` 为准。
- 当前实现事实以最新 Code Intel artifact 和代码验证为准。
- 可变任务状态只写在本目录；OpenSpec 用于路线明确后的单个批准 change。
- 参考产品优先使用 ATAS / TradingView 官方资料；复用成熟产品逻辑和现有轮子，不逐像素复制，也不复制受许可限制的实现。
- 每个会话最多解决一个 Wayfinder ticket。

## Decisions so far

- [D-007](../../../docs/ux/UX_DECISION_LEDGER.md#d-007交易模拟与回放沿用-atas--tradingview-成熟产品语义) — 行情连接、交易账户、模拟交易和回放采用 ATAS / TradingView 的成熟边界；交易锁与运行证据是 KATANAview 扩展。
- [开发管线](../../../docs/DEVELOPMENT_PIPELINE.md) — Code Intel、Wayfinder、OpenSpec 和 Local Markdown 各自只拥有一种权威状态。
- [执行权威纵切](issues/09-unify-execution-authority.md) — 在所有正向成交能力之前，先用 `unify-execution-gateway` 消除多锁与隐式 mock broker 绕行。

## Not yet specified

- 量化系统前端仍缺哪些通用轮子，以及哪些应由 TradingView package、轻量图表库或本仓自研层承载。
- 模拟撮合的精度目标：理想成交、盘口感知、延迟/滑点模型和费用模型需要在账户架构确定后分层。
- 实时行情与真实经纪商连接的供应商、许可、凭据和上线阶段。
- 多窗口、DOM Design Mode、自动订单流模式识别等明确超出 P0/P1 的能力是否进入下一 program。

## Out of scope

- 在本路线图完成前增加与承诺无关的新面板。
- P0/P1 真实资金下单。
- 逐像素复制 ATAS / TradingView 或提交其受许可限制的 vendor 实现。
