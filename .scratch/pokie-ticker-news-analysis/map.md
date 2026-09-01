# PokieTicker 新闻分析纵切片路线图

Status: active
Label: wayfinder:map

## 目标

把 PokieTicker 的五项能力接入 KATANAview 的行情分析语境，先交付可复现、可审计的 `FIXTURE PLAYBACK` R1：

1. K 线上的新闻事件标记（`candleIndex`）。
2. 新闻影响分类与多空方向（`bullish` / `bearish` / `neutral`）。
3. 区间涨跌解释（区间变化与可读驱动列表）。
4. 相似历史事件（确定性相似度与随后方向摘要）。
5. 新闻 + 技术指标的下一根 K 线假设预测。

本路线不宣称接入真实新闻源，不宣称机器学习预测，也不改变交易锁、订单执行或账户语义。

## 当前实现事实与证据

- `lib/news-analysis.ts` 的 `analyzeNews(symbol, timeframe)` 复用 `lib/market-data.ts` 的 `INITIAL_NEWS` 和 `generateCandles`，不引入网络副作用。
- `NewsAnalysisEvent` 显式提供 `id`、`headline`、`source`、`time`、`category`（由 `NewsItem.tag` 映射）、`impact` 和 `candleIndex`，并保留 `title` 兼容字段。
- `app/api/news-analysis/route.ts` 提供 `GET /api/news-analysis?symbol=<品种代码>&timeframe=1D|5D|1M|1Y`，缺少品种代码或非法 timeframe 返回 400。
- `lib/news-analysis.test.ts` 覆盖五项能力、正负方向、显式事件字段、1Y marker 范围和 forecast probability 边界。
- `app/api/news-analysis/route.test.ts` 覆盖成功响应、输入校验、1Y 响应、marker `[0,156)` 与 probability `[0,1]`。
- 聚焦验证：`pnpm exec vitest run lib/news-analysis.test.ts app/api/news-analysis/route.test.ts`，2 files / 7 tests passed（契约加固后的证据）。
## 终端表面与交互证据

- `components/terminal/news-feed.tsx` 是五能力 NewsFeed：toolbar 切换四种 timeframe，显示 marker/影响详情、区间解释、相似历史事件和新闻+技术指标 forecast；同时处理 loading、empty、error，并显示 `provenance.sourceMode`。
- `components/terminal/price-chart.tsx` 请求当前 quote symbol/timeframe，在 `.news-chart-markers` DOM overlay 绘制 marker；marker 以 `newsMarkerStyle` 映射 `candleIndex`，点击派发 `news-event-selected`。
- `components/terminal/panel-registry.tsx` 注册 `NEWS_FEED_SPEC`；NewsFeed 的 symbol 来自 `ctx.groupQuotes.A ?? ctx.quotes[0]?.symbol ?? ''`，符合 A 主联动组语义。
- `app/terminal.css` 为 marker、方向色、来源徽章、状态面板、toolbar、focus-visible 和可读状态提供样式，使用既有系统/`--term-up`/`--term-down` token，不触碰交易锁样式。
- 前端聚焦验证：`pnpm exec vitest run components/terminal/news-feed.test.ts components/terminal/panel-registry.test.ts`，2 files / 18 tests passed（NewsFeed 7、registry 11）。用户需求提到的 17 项前端证据在当前工作树对应这组行为覆盖；记录采用实际 Vitest 计数，避免虚报。

## 数据与 provenance 边界

API 每次响应都带 `provenance.sourceMode: "FIXTURE PLAYBACK"`、provider、evidenceId 和 generatedAt。现有 fixture 的标题、来源和时间来自 `INITIAL_NEWS`；K 线来自确定性 `generateCandles`（时间戳随运行时生成，但数值由品种和 timeframe 种子生成）。`forecast.method` 明确为 deterministic fixture 的新闻情绪 + candle momentum，不是 ML。

fixture 不是实时新闻、不是投资建议、不是成交信号。前端必须展示来源徽章，并把 forecast 呈现为 hypothesis/review，不得渲染成已确认决策。

## 现状差距

- 事件与 K 线的时间语义目前以有界的确定性索引映射，尚未按真实新闻发布时间与 K 线时间戳对齐。
- 情绪分类是标题关键词规则，尚无实体识别、去重、语言覆盖、置信度校准或人工复核记录。
- 相似事件是 fixture 内的确定性候选摘要，不是可查询的历史事件库，也没有可解释的特征距离。
- forecast 只组合 fixture 情绪和 candle momentum，不是回测验证的预测模型；没有命中率、置信区间或交易执行含义。
- API 没有持久化运行证据、分页、鉴权或实时推送；这些不属于本 R1。

## 后续真实 provider 决策 gap

进入真实数据 provider 前必须由产品/数据权威决定：

1. 新闻供应商、许可/entitlement、地区与语言覆盖，以及可否存储和回放原文。
2. canonical 新闻 schema：发布时间时区、source、headline、正文摘要、实体/品种映射、修订与撤稿。
3. 事件与行情的时间对齐规则（发布、收到、可交易时间）及缺口/乱序处理。
4. 多空分类的可解释性、人工审核与模型输出 provenance；未经接受不得成为产品承诺或交易指令。
5. 相似历史事件库的索引、相似度算法、版本/seed 与结果证据；forecast 的回测指标和失败态。
6. provider 不可用、限流、许可失效时是否回退 fixture，以及 UI 数据徽章如何避免误标。

## 停止条件

R1 仅在上述 API、类型、fixture provenance 和聚焦测试保持一致时视为完成；真实 provider、ML、回测、实时推送和交易联动必须另立 change 并先解决决策 gap。
