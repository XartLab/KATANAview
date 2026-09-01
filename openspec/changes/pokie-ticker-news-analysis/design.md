## Context

现有 `lib/market-data.ts` 提供 `NewsItem`（`headline`、`source`、`time`、`tag`）和确定性 `generateCandles`；`components/terminal/news-feed.tsx` 已消费分析 API，但需要把领域契约与实际交互一起记录。`components/terminal/price-chart.tsx` 在图表区域放置轻量 DOM marker overlay，`components/terminal/panel-registry.tsx` 负责面板注册与主联动组 symbol 注入。分析 API 必须让前端无需猜字段，同时对数据真实性和预测含义保持诚实。交易执行仍由既有 Execution Gateway 负责，本 change 只读，不进入订单路径。

## Goals / Non-Goals

**Goals:**

- 以一个纯领域入口 `analyzeNews(symbol, timeframe)` 覆盖五项能力。
- 事件契约显式暴露 `headline`、`source`、`time`、`category` 和可用于 K 线 marker 的 `candleIndex`。
- 支持 `1D`、`5D`、`1M`、`1Y`，并约束 marker 与 forecast 的范围。
- NewsFeed 在区间 toolbar 中请求 API，呈现五项能力；PriceChart 对同一 symbol/timeframe 绘制 marker overlay。
- 新闻面板消费主联动组 `groupQuotes.A` 的品种代码，图表 marker 使用当前 quote symbol，并以 `news-event-selected` 同步选中详情。
- loading、empty、error、selected detail、来源徽章及键盘 focus-visible 状态可见且可访问。
- 每个 API 结果携带 `FIXTURE PLAYBACK` provenance，明确 forecast 不是 ML。

**Non-Goals:**

- 真实新闻网络请求、供应商鉴权、许可管理或持久化。
- 机器学习、回测命中率、置信区间或自动交易。
- 修改交易锁、Execution Gateway、账户或任何订单生命周期。

## Decisions

### 1. 复用现有确定性 fixture 与 K 线生成器

`NEWS_ANALYSIS_FIXTURE` 指向 `INITIAL_NEWS`；K 线复用 `generateCandles`。事件 marker 在当前有界 fixture 内按索引映射到 candle，保证索引落在 candle 数组范围。这样可复现领域行为并避免伪造外部数据；真实发布时间对齐是后续 provider 的决策 gap。

### 2. 显式事件 schema

`NewsAnalysisEvent` 包含 `id`、`headline`、`source`、`time`、`category`（`NewsItem.tag` 的领域命名映射）、兼容性的 `title`、`impact` 和 `candleIndex`。`similarEvents` 使用 `eventId/title/similarity/outcome`；`forecast` 使用方向、概率、预期变化和方法声明。

### 3. 只读 API 与输入边界

`GET /api/news-analysis?symbol=...&timeframe=...` 对缺少 symbol 或非法 timeframe 返回 400；成功返回 `{ data }`，并设置 `Cache-Control: no-store`。API 不创建 provider、账户或执行副作用。

### 4. 诚实的预测表达

forecast 是标题规则情绪与 candle momentum 的确定性组合，`method` 写明 `not ML`，概率在领域层 clamp 到 `[0,1]`。它只能作为 hypothesis/review 展示，不能被解释为交易建议或执行指令。

### 5. Keep chart and NewsFeed coordination read-only

PriceChart fetches the same endpoint after chart readiness or symbol/timeframe changes and renders `news-chart-markers` above the chart. `newsMarkerStyle` clamps the backend index to a percentage; marker clicks dispatch `news-event-selected`, which NewsFeed resolves to the selected event. PanelRegistry passes `symbol: ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? ''` to the non-quote-bound NewsFeed, preserving the A (主组) link-group route without making NewsFeed an execution surface.

### 6. Preserve visible states and accessibility semantics

NewsFeed uses `role="toolbar"` and `aria-pressed` for timeframe controls, `role="status"` for loading/empty, `role="alert"` for errors, `aria-live="polite"` for impact detail, and labeled marker/list regions. CSS uses existing semantic tokens (`--term-up`, `--term-down`, system surface/outline/primary tokens); `:focus-visible` outlines remain available for keyboard operators. No trading-lock or order styles are changed.

## Risks / Trade-offs

- fixture 索引不是真实发布时刻 → provenance 与文档明确标记，真实 provider 必须另行定义时间对齐。
- 关键词分类无法处理语境 → R1 只作为确定性演示；供应商/分类器/人工审核尚未决定。
- `generatedAt` 反映响应生成时间而非数据新鲜度 → 后续 provider 需拆分 ingest time 与 event time。

## Migration / Rollback

无需数据迁移。回滚删除 `news-analysis` 领域/API/测试和本 change 文档即可，不影响既有行情或交易状态。真实 provider 接入前必须新建 change，补齐许可、失败态、回放与可复现证据。
