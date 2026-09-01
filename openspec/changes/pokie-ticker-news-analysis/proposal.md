## Why

KATANAview 已有确定性行情与新闻 fixture，但缺少把新闻挂到 K 线并形成可解释分析的完整端到端契约。PokieTicker 的五项能力现已贯通领域/API 与终端表面：NewsFeed 展示分析，PriceChart 绘制 marker，PanelRegistry 按联动组品种注入上下文。它们先以不联网的演示数据交付一个可验证纵切片，为后续真实新闻 provider 留出明确边界，而不把 fixture 或分析假设误报为实时事实、机器学习或交易决策。

## What Changes

- 后端领域契约返回事件 marker、事件影响方向、区间解释、相似事件与下一根 K 线 forecast。
- `components/terminal/news-feed.tsx` 提供五能力 NewsFeed：区间切换、影响详情、区间解释、相似历史事件、新闻+技术指标预测，并显示来源徽章和 loading/empty/error 状态。
- `components/terminal/price-chart.tsx` 调用同一 API，在 K 线图上以轻量 DOM overlay 绘制 marker；marker 点击通过 `news-event-selected` 与 NewsFeed 联动。
- `components/terminal/panel-registry.tsx` 将 NewsFeed 接入面板注册表，并通过 `groupQuotes.A` 注入主联动组品种；图表使用自身 quote symbol。
- `app/terminal.css` 提供 marker、方向色、状态、工具栏、来源徽章、焦点轮廓与可访问性相关样式。
- 复用 `INITIAL_NEWS` 和 `generateCandles` 生成 `FIXTURE PLAYBACK` 结果，并公开 `headline`、`source`、`time`、`category` 等前端所需字段。
- 新增 `GET /api/news-analysis`，校验品种代码与 `1D|5D|1M|1Y` timeframe。
- 对 forecast probability 与 marker 索引提供有界契约和后端/前端测试证据。
- 当前聚焦前端证据为 `components/terminal/news-feed.test.ts` 与 `components/terminal/panel-registry.test.ts` 共 18 个 Vitest tests（NewsFeed 7、注册表 11）；这以实际运行结果为准，覆盖用户所述的 17 项前端契约/行为证据。

**Non-goals:** 本 change 不接入实时/付费新闻源，不实现 ML、回测、新闻全文存储、实时推送、账户/订单执行或交易信号。

## Capabilities

### New Capabilities

- `pokie-ticker-news-analysis`：FIXTURE PLAYBACK R1 的五项新闻分析能力与 HTTP 契约。

### Modified Capabilities

无。既有交易锁和执行权威语义保持不变。

## Impact

- `lib/news-analysis.ts`：领域类型、fixture provider、确定性分析。
- `app/api/news-analysis/route.ts`：同源只读分析 API。
- `lib/news-analysis.test.ts`、`app/api/news-analysis/route.test.ts`：行为和边界测试。
- `docs/ux/ATAS_COMPATIBILITY_MATRIX.md`：增加事件驱动新闻分析状态及数据徽章规则。
- `.scratch/pokie-ticker-news-analysis/map.md`：事实、证据、缺口和后续决策记录。
