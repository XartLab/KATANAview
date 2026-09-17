# ADR-0003：按市场分区——交易品种带交易所身份、工作区绑定单一市场、行情连接不绑券商账号

- **状态**：**草稿，待 principal 接受**（回应 CERE-508；用户 2026-09-18 原话见 Context）
- **日期**：2026-09-18
- **相关**：ADR-0002（agent-first 四层）、台账 D-013 / D-014 / D-015、`docs/agent-first/L1-verbs.md`
  （`panel.pinSymbol` / `group.setSymbol` 行）、`docs/agent-first/L0-state.schema.json`（`交易品种` / `行情连接`）、
  `lib/market-data-read-port.ts`（`InstrumentRef { venue, symbolCode, marketType }`、`canonicalVenue`）、
  `lib/market-data.ts`（`MarketUniverse`）、`lib/tv-datafeed-adapter.ts`（TV 的 `exchange` / `listed_exchange`）

## Context

W3-b 按 L1 表把 `panel.pinSymbol` / `group.setSymbol` 的前置断言实现成"品种可解析 = 沪深（sina-quote）或
Binance（market-data-real-sources）命中"；W3-c 把 GUI 手势接到同一动词后，独立面板钉 `AAPL` 被拒——而本仓
`DEFAULT_GROUP_QUOTES` 是 `AAPL`，fixture 面板大量用美股代码（CERE-503 审计、CERE-508）。

用户原话（2026-09-18）：

> 这些就是大问题 得根据市场做分割 整理参考 TV 而且 A 股票跟其他的不能掺和 比如说 ATAS 是绑定账号券商才有相对应的
> 数据比如说 OKX 但是我觉得作为 agent 量化工具这样设计是不可的

三个判断：

1. **品种身份必须带市场**。TradingView 的品种身份是 `EXCHANGE:SYMBOL`（`NASDAQ:AAPL`、`SSE:600519`、
   `BINANCE:BTCUSDT`），搜索、行情订阅、交易时段、tick 规则都按交易所分；本仓已经在 `InstrumentRef.venue`、
   TV adapter 的 `exchange` 里这么做了一半，L1/L0 却只写了裸代码 + 事后猜 venue（两份 `instrumentFromCode`
   各猜各的，见 CERE-502 审计遗留）。
2. **A 股不能和其他市场掺在一个工作区里**。交易时段、涨跌停、T+1、lot、行情源都不同；一个联动组里同时
   有 `600519` 和 `BTCUSDT` 没有任何盯盘意义，只会让 lane 状态、回放、证据对不上。
3. **行情不能像 ATAS 那样绑在券商账号上**。ATAS 的数据来自你绑定的经纪商连接（OKX 账号 → OKX 数据）；
   对一个 agent 量化工具，agent 看行情、跑回放、产证据不该以"有没有开户"为前提。行情连接是**市场**的属性，
   交易账户是**执行网关**的属性（台账 D-005 / D-009：Execution Gateway 唯一执行权威），两者正交。

## Decision（草稿）

### 1. 交易品种 = `VENUE:CODE`，唯一规范化器

- 规范字符串 `VENUE:CODE`（TV 写法）：`SSE:600519`、`SZSE:000001`、`BSE:430047`、`BINANCE:BTCUSDT`、
  `NASDAQ:AAPL`。L0 `交易品种` 保持 `{ code, venue, marketType? }`，新增派生字段 `market`（见 §2）。
- 唯一入口 `lib/instrument-id.ts`：`parseInstrument(text, { defaultVenues })`。接受规范串；接受历史写法
  `600519.SS` / `000001.SZ` / `BTC-USDT` 并归一；**裸代码只在工作区市场能唯一定位时接受**（A 股工作区里
  `600519` → `SSE:600519`；美股工作区里 `AAPL` → 需要 `defaultVenues` 命中，`NASDAQ` 优先），否则拒绝并说明
  "缺交易所前缀"。删掉 `lib/agent-first/l0-snapshot.ts` 与 `lib/agent-first/verbs/state.ts` 各自的
  `instrumentFromCode`，都改调它。

### 2. 市场注册表 `lib/markets.ts`

| market id | venues | 行情连接（LIVE 源） | 说明 |
|---|---|---|---|
| `cn-a` | `SSE` `SZSE` `BSE` | `kd-feed`（tdx / sina） | 现有 `MarketUniverse` 的 `cn` |
| `crypto` | `BINANCE`（后续 `OKX` …） | `binance-depth` / `use-binance-l2` | 现有 `crypto` |
| `us` | `NASDAQ` `NYSE` `AMEX` | **无**（只有 FIXTURE） | 现有 `global` 里的美股部分 |
| `hk` / `etf` / `forex` / `commodity` / `us_futures` | 按需 | 按需 | 先登记，行情 = FIXTURE |

每个市场登记：venues、交易时段/日历、tick & lot 规则、**行情连接能力**（`FIXTURE` 对每个市场永远可用；`LIVE`
只在有具名源时）、可路由的执行网关（可为空）。**行情连接能力只看市场，不看交易账户**；`tradingAccount`
仍在 Execution Gateway 一侧，动词永远不为"能不能看数据"去查账户。

### 3. 工作区绑定单一市场

- `Workspace.universe: MarketUniverse` 改为 `Workspace.market: MarketId`（`'all'` 退役；旧存档按面板品种的
  多数市场迁移，迁移不了的进 `cn-a`）。模板按市场分家：`WORKSPACE_TEMPLATES[market]`。
- 联动组品种、面板钉品种、回放会话品种都必须 `instrument.market === workspace.market`，否则动词前置失败
  `Market mismatch: <instrument> is <market>, workspace is <market>`。**这条替换 L1 里"品种可解析"**：
  `panel.pinSymbol` / `group.setSymbol` / `replay.load` 的前置改为"品种可解析为规范 `VENUE:CODE` 且与工作区同市场"。
- 跨市场对比不是同一工作区的事：开两个工作区，或后续做专门的"多市场对比"面板（自带市场标签，不入联动组）。

### 4. L0 的 `行情连接` 按市场分

- `feedConnection` → `feedConnections: Record<MarketId, 行情连接>`；每个市场自己的 `mode / quality / lanes`。
  `state.snapshot(workspaceId)` 的投影里，`feedConnections` 只保留该工作区市场的那一条（其余市场对该工作区无意义）。
- `tradingLock` / `tradingAccount` 不动，仍是全局且与市场正交。

### 5. Fixture 政策

每个市场都有 FIXTURE 连接，所以 `NASDAQ:AAPL` 在 `us` 工作区合法，lane 状态是 `FIXTURE`（不是 `LIVE`）；agent
从 `feedConnections.us.mode = 'FIXTURE PLAYBACK'` 就知道这是演示数据。默认组品种改为**按市场的默认品种表**
（`cn-a` → `SSE:600519`，`crypto` → `BINANCE:BTCUSDT`，`us` → `NASDAQ:AAPL`），不再有全局 `AAPL`。

## Consequences

- **L1-verbs.md**：`panel.pinSymbol` / `group.setSymbol` / `replay.load` 前置改写；`workspace.create` 增加
  `market` 参数（必填）；`state.snapshot` 投影说明补 `feedConnections`。计数不变。
- **L0 schema**：`workspace.market`（必填，旧存档迁移）；`feedConnections` 替换 `feedConnection`；`交易品种.market`
  派生字段。`l0-snapshot.ts` / `workspace-state-port` 测试跟着改。
- **动词**：W3-b 的 `resolveInstrument` 改调 `parseInstrument` + 同市场检查；W3-b 一条负例改为"市场不匹配"。
- **GUI**：`universe` 选择器改成市场选择器；GO bar / 自选点击带 venue；模板按市场分家。W3-d（CERE-507）在此之后。
- **TV datafeed**：`searchSymbols` 的 `exchange` 参数、`resolveSymbol` 的 `listed_exchange` 直接吃注册表。
- **不做**：不把行情能力挂到交易账户；不做"一个工作区多市场"。

## 实施顺序（拆票用）

1. `lib/instrument-id.ts` + `lib/markets.ts` + 测试；删两份 `instrumentFromCode`（纯 lib，无 GUI）
2. L1-verbs.md / L0 schema / `l0-snapshot.ts` / 端口测试（文档 + 契约）
3. 动词前置改写 + 负例；`state.snapshot` 投影 `feedConnections`
4. 工作区 `market` 字段 + 旧存档迁移 + 模板分家 + 默认品种表
5. GUI：市场选择器、GO bar / 自选带 venue、TV datafeed 接注册表
6. W3-d（CERE-507）

## 待 principal 拍板的点

- `hk` 是独立市场还是并入 `cn-a`（`MarketUniverse` 里 `cn` 现在把 `hk` 一起过滤）？草稿：独立。
- `us` 只有 FIXTURE——要不要留一个"未来接 LIVE 源"的位置（如 Polygon / Alpaca）还是明确不做？草稿：留位置、不接。
- 裸代码在工作区市场内自动补 venue（`600519` → `SSE:600519`）是否可接受？草稿：接受，但只在 GUI；MCP 入口要求规范串。
