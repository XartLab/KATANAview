## Why

新闻分析 R1 已交付 fixture 新闻展示，但仍缺少可复用的事件观察、情绪与 OHLC 对齐领域契约。当前用户确认的第一个后续 change 需要让研究结果在固定 `asOf` 时钟上可重复、可审计，并明确数据质量与来源边界，而不是把 fixture 伪装成实时数据或交易信号。

## What Changes

- 新增正式 Alternative Data Event Observation schema：带完整 `instrumentRef`、UTC `eventTime/availableTime/effectiveTime/asOf`、timezone、category、direction、impact、source、revision/withdrawal 与质量标记。
- 新增有界 `SlicePlan`，复用 `INITIAL_NEWS`（稳定 UTC eventTime、可替换 provider）与 `generateCandles`（固定 candle end/asOf），输出新闻/情绪聚合、event marker 和 T+1/T+3/T+5 事件前后收益。
- 提供 complete/partial/stale/unavailable 质量状态，并显式记录 missing、late、duplicate、revised。
- 提供 provenance、lineage、evidence（runId/dataVersion/resultHash），以及确定性 snapshot 序列化/纯函数恢复；不自动写盘、不伪造验证证据。
- 新增只读分析 API `POST /api/alternative-data/slices` 与内存边界内的 `POST/GET /api/alternative-data/snapshots`，严格校验输入、大小和错误状态。

## Non-goals

不接入真实 provider、交易/订单、forecast 或交易信号、持久化数据库、推送、模型推断或自动验证证据。

## Impact

`types/alternative-data.ts`、`lib/alternative-data-slice.ts`、`lib/market-data.ts`、`app/api/alternative-data/**` 及对应行为测试和 `.scratch/alternative-data-slice/map.md`。既有 `/api/news-analysis` 保持兼容。
