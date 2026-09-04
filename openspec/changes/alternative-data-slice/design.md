## Context

`lib/news-analysis.ts` 当前按数组索引把新闻挂到 K 线，并用 `Date.now()` 生成时间，不能用于可重放的事件研究。新切片将新闻事实、情绪派生和 OHLC 结果放在一个纯领域入口中；API 只负责解析输入与返回结果。交易账户、Execution Gateway 和实时 provider 不在边界内。

## Decisions

1. **Schema-first domain**：`types/alternative-data.ts` 定义 `InstrumentRef`、`EventObservation`、规范化的 `observedAt/sequence/cursor/freshnessSec`、`AlternativeDataSlice`、质量、marker、returns、provenance/lineage/evidence 和 snapshot，字段均可 JSON 序列化。
2. **Provider seam**：`AlternativeDataProvider` 接受 `SlicePlan`，默认 provider 将 `INITIAL_NEWS` 的稳定 UTC `eventTime` 映射为观察并填充 observation clock/cursor/freshness；调用方可注入 provider 测试缺失、迟到、重复、修订、撤回、乱序和缺口。
3. **Fixed clock**：`asOf` 必须是 ISO UTC；根据 timeframe 的 candle step 对齐到 `floor(asOf/step)`，同一 `endTime` 传给扩展后的 `generateCandles`。事件 marker 以 `eventTime` floor 到 `barTime`，`candleIndex` 仅为渲染便利字段。
4. **Quality**：窗口内可用事件不足或诊断存在时返回 `partial`；事件全部过期返回 `stale`；无事件/不可用 provider 返回 `unavailable`。归一化阶段校验 freshness 非负和 sequence 单调，重复/缺口进入质量 flags 与诊断数组。
5. **Determinism**：不读取当前时间；runId/dataVersion 为固定派生值，resultHash 使用稳定字符串 hash；snapshot 使用排序 key 的 JSON 编码并在恢复时重新验证 hash，新增 feed metadata 随观察参与 hash。
6. **HTTP**：slice API 只接受 JSON plan（可选 observations 仅用于离线测试边界）；snapshot API 使用进程内有界 Map，不写盘。错误分别返回 400（输入）、413（超限）、404（未知 id）。

## Data flow

`SlicePlan -> provider -> normalize/filter observations -> fixed candles -> aggregate + markers + event returns -> provenance/hash -> snapshot/API`。

## Compatibility / rollback

`generateCandles` 增加可选 `endTimeSec` 参数，三参数调用保持原行为。`NewsItem.eventTime` 为可选字段，动态新闻生产者无需修改。删除本 change 新文件和可选参数即可回滚，不影响既有 `/api/news-analysis`。
