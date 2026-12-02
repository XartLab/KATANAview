# 0044 — 数据接口标准 v1：记录照 DBN 的 schema 体系，品种是「代码.场所」，数据源分 request 与 subscribe 两半

**状态：** 已采纳（方向用户 2026-11-06 定，见 #1613；下面「由 #1620 实现者定」标出的几处是实现细节，用户未逐条确认，可推翻） · **来源：** #1613（规格）、#1620（本票：决策、schema 定义、一致性套件）

取代 #1613 原来平铺路由方案里的「一个能力一个源」（照 TSP）。**这一票只立标准并能测**：线上协议、前端、现有连接器的行为都不动，迁移在后面的票。

## 背景

现在的数据层是照图表要什么长出来的，不是照「数据是什么」定的：

- `Datafeed`（[`datafeed.ts`](../../../packages/chart/src/data/datafeed.ts)）面向图表：K 线、逐笔、盘口各有一套形状，时间是毫秒、价格是 `number`，没有「事件发生」与「收到」两个时间，也没有交易状态、官方统计、品种定义的统一记录。
- （原状，已被 #1638 换掉）品种身份是 `代码@数据源`（[`instruments.ts`](../../../packages/market/src/instruments.ts) 的 `ref`）：同一个品种换个数据源就是另一个品种。
- 每个连接器自己的口径。现有的一致性测试（[`okx/conformance.test.ts`](../../../packages/service/src/exchanges/okx/conformance.test.ts)）比的是「直连 vs 经线路」是否逐项相等，不查「数据对不对」（低 ≤ 开、时间严格递增、A 股涨跌幅……），所以一个源把数写错了，测试照样绿。
- 路由按「一个能力一个源」平铺，没有「哪个场所 × 哪个 schema × 历史还是实时」这张表。

#1613 的目标：接口照行业现成的标准定，不自己发明；每种数据一份契约加一套一致性测试，任何源（内置、本地通达信、YAML 自定义源、以后的插件）过同一套测试才能接入。

## 决定

### 1. 记录格式：DBN 的 schema 体系

照 Databento 的 DBN 规范（databento/dbn，Apache-2.0）。字段名、含义、枚举值同 DBN；偏离的地方全在下面「偏离 DBN」一节。

| schema | rtype | DBN 记录 | 状态 |
|---|---|---|---|
| `ohlcv-1s` `ohlcv-1m` `ohlcv-1h` `ohlcv-1d` | 0x20–0x23 | `OhlcvMsg` | 实现 |
| `trades` | 0x00 | `TradeMsg` | 实现 |
| `mbp-1`、`mbp-10` | 0x01、0x0A | `Mbp1Msg`、`Mbp10Msg` | 实现 |
| `mbo` | 0xA0 | `MboMsg` | **只定义不实现**：没有源提供，套件不测，能力声明里写它会被判不合格 |
| `definition` | 0x13 | `InstrumentDefMsg` 的子集 | 实现；品种主表就是它 |
| `statistics` | 0x18 | `StatMsg` | 实现 |
| `status` | 0x12 | `StatusMsg` | 实现 |
| `cn-adjust-factor` | 0xE0 | 扩展 | 实现（A 股后复权因子） |
| `cn-corporate-action` | 0xE1 | 扩展 | 实现（A 股除权除息） |
| `x-liquidation` | 0xE2 | 扩展 | 实现（永续的强平，2026-11-06 主会话审查后补） |
| `x-book-delta` | 0xE3 | 扩展 | 实现（全深度盘口增量：按价位的绝对量，0 是这一档没了；照 NautilusTrader 的 `OrderBookDelta`，原文这次没重读，待核对；2026-11-06 同上） |

- **两个时间。** `hd.ts_event` 是事件在撮合那一侧发生的时间；`ts_recv` 是采集那一侧收到的时间。`ohlcv` 记录只有 `ts_event`，是这根柱的开始（含）。源不知道采集时间时写 `ts_recv = ts_event` 并带 `BAD_TS_RECV` 标记（DBN 的 flags 第 3 位「ts_recv 不准」）。
- **`ohlcv-1d` 是 UTC 日**（同 DBN），不是交易日。A 股的交易时段（上海 09:15–15:30，即 UTC 01:15–07:30）整个落在同一个 UTC 日里，所以两者一致；`cn-adjust-factor`、`cn-corporate-action` 的 `ts_event` 也是「当地日期的 UTC 零点」，跟日线同一个约定（沿用 [`adjust.ts`](../../../packages/market/src/adjust.ts)）。
- **没成交的时段没有柱**（同 DBN），不补空柱。
- **`ohlcv-*` 的可选扩展字段 `x_amount`**：计价币成交额（每笔「价 × 量」之和），1e-9 刻度的 bigint，同数量不设上限；源没有就不写。`trades` 不加（一笔的成交额 = 价 × 量）。DBN 没有成交额；1e-9 刻度的 i64 装不下 A 股热门股的日成交额，所以它是数量类型，不是价格类型。
- **`ohlcv-*` 的可选扩展字段 `x_buy_volume`**：主动买入量（成交里买方是主动方的那部分量；币安 K 线的 taker buy base volume），单位同 `volume`，1e-9 刻度的 bigint；源没有就不写。不变量 0 ≤ `x_buy_volume` ≤ `volume`，一致性套件查（`buy-volume-range`，带坏样本）。DBN 没有。加它的来由：图表已经在用主动买量（成交量柱按买卖分色），币安 K 线自带，只靠 `trades` 回算在历史上要逐笔拉取、代价太大；本地仓库（0045）需要它才能存下币安的 K 线（2026-11-06 主会话定，#1623 审查）。
- **`x-liquidation`**：`price`、`size`（基础币，同成交）、`side`（强平单的方向：`A` 卖单 = 多头被强平，`B` 买单 = 空头被强平，没有 `N`）、`flags`、`ts_recv`、可选 `x_trade_id`。参照 Tardis.dev 的 liquidation 与币安 forceOrder（2026-10-09 读自其文档，沿用 `Liquidation` 类型注释里的出处）。
- **`x-book-delta`**：一条记录把 `side` 一侧 `price` 这一价位的总量设为 `size`（绝对量，不是变化量），`size` 为 0 表示这一价位没了。一次更新的记录 `ts_event` 相同、最后一条带 `LAST`；整本快照的每条带 `SNAPSHOT`，快照的第一条之前先清空整本；`sequence`（u64）严格递增；流从快照开始。字段取自 NautilusTrader 的 `OrderBookDelta`（order 的 side、price、size，flags，sequence，ts_event），但按价位聚合、没有 `order_id`，清空用快照表示、不另设 Clear。`mbp-1`、`mbp-10` 留给真正只有 1 档、10 档的源。
- 记录的 zod 定义在 [`records.ts`](../../../packages/market/src/wire/standard/records.ts)，经 `@katanaview/market/wire` 导出。

### 2. 定点价格与数量：bigint，刻度 1e-9（由 #1620 实现者定）

价格是定点整数，1 个单位 = 1e-9（DBN 的 `FIXED_PRICE_SCALE`），i64，「未定义」是 `i64::MAX`（`UNDEF_PRICE`）。**TS 里用 `bigint`，不用按 1e-9 的整数 `number`。** 算式：

- `number` 能精确表示的整数到 2^53 − 1 = 9,007,199,254,740,991。刻度 1e-9 时，价格最大只能到 9,007,199.25。
- 够不着的价格是真实存在的：比特币对印尼盾（IDR）约 1.6e9、对韩元约 1e8（量级估算，没逐一核对行情）；A 股、美股的股价倒没问题。一个标准不能只管它眼前的品种。
- 哨兵 `i64::MAX` = 9,223,372,036,854,775,807 用 `number` 写出来会变成 9,223,372,036,854,775,808（单测里有这条），没法和「真有这个价」区分。
- `bigint` 与 i64 一一对应，没有取整，也没有哨兵问题。代价是 JSON 不认 bigint（下面的线上编码）和图表要的是 `number`：边界只在转换层 `toFixed` / `fromFixed`（[`fixed.ts`](../../../packages/market/src/wire/standard/fixed.ts)），超过 2^53 的精度损失只发生在显示，不发生在账上。`toFixed` 用 `Number.prototype.toFixed(9)` 按十进制四舍五入，所以 `0.1 + 0.2` 得到 `0.3` 而不是 `0.300000001`。

**数量**（成交量、委托量、盘口量）也用 1e-9 刻度的 bigint，**不设上限**。DBN 的数量是 u32 / u64 的整数（股、张）：装不下加密货币的小数；改成 1e-9 刻度后 u64 又装不下小币种的日成交量（1e-9 刻度的 u64 只到 1.8e10 个单位，量级上热门小币种永续一天就可能超过，没逐一核对）。所以数量不限 u64；要落成 DBN 二进制时由转换层重新缩放。统一一个刻度（价格、数量、因子、比例都是 1e-9）比每个字段各定刻度好记。

**线上（JSON）编码：** 64 位整数（价格、时间、数量、`order_id`）写成十进制字符串，其余整数是 number，单字符枚举（`action`、`side` 等）是一个字符的字符串，bigint 与线上形状之间用 zod 的 codec 转（`schema.parse(线上)` 得内存形状，`z.encode(schema, 内存)` 得线上形状）。DBN 自己的 JSON 输出里时间戳、`order_id`、价格同样是字符串、小整数是 number（`rust/dbn/src/encode/json/sync.rs` 的测试，2026-11-06 读；价格默认写成整数字符串还是十进制小数字符串没逐一核对）。导出的 JSON Schema 描述线上形状。

### 3. 品种 id 与场所

- **品种 id 是「代码.场所」**，照 NautilusTrader 的 `InstrumentId`（`SYMBOL.VENUE`，nautilustrader.io 概念文档 Instruments，2026-11-06 读）：`600519.XSHG`、`BTCUSDT-PERP.OKX`。场所取最后一个点之后的部分，所以代码里可以有点。原来的 `代码@sse` 整体换掉，不留兼容层（2026-11-07 #1638 已换完，见 [0047](./0047-instrument-master-and-codes.md)）。数据源不再是品种身份的一部分：同一个品种只有一个 id，用哪个源由路由选。
- **场所：** A 股用 ISO 10383 的 MIC：上交所 `XSHG`、深交所 `XSHE`；北交所 **`BJSE`**（2026-11-06 读 tradinghours.com/mic/s/bjse：OPERATING MIC、ACTIVE、BEIJING STOCK EXCHANGE；这是第三方镜像，ISO 官方 CSV 这个环境读不到，**待核对**。#1620 开工时的猜测是 `XBEI`，没有任何来源，作废）。加密交易所没有 MIC，用交易所英文名大写：`BINANCE`、`OKX`（NautilusTrader 同款）。`SIM` 是模拟市场，只给开发与测试。登记表在 [`venue.ts`](../../../packages/market/src/wire/standard/venue.ts)；品种目录（`catalog.ts`）的交易所 id 就是场所代码（#1638 起，不再有另一套交易所编号），交易规则与交易日历（`rules.ts`）也按它查。
- **代码：** 场所自己的原始代码；同一场所里现货与永续共用一个代码时（币安、OKX）永续加 `-PERP` 后缀（NautilusTrader 的写法，`BTCUSDT-PERP.BINANCE`）。OKX 的代码是我们规范化的 `BTCUSDT`（现货）与 `BTCUSDT-PERP`（永续），不是 OKX 原生的 instId（`BTC-USDT-SWAP`）：原生写法放在 OKX 的代码映射里（0047）。`definition.raw_symbol` 是 id 里的代码部分（含后缀）。界面显示的代码照旧（永续显示 `BTCUSDT.P`），由 id 派生。
- **代码映射**（更名、退市、代码变更，照 LEAN 的 map files，github.com/QuantConnect/Lean，2026-11-06 读，细节待核对）是「品种主表与代码映射」那一票的事，本条只定 id 的形状。

### 4. 数据源接口：request 与 subscribe 两半

照 NautilusTrader 的 DataClient（`request_*` 与 `subscribe_*`）与 LEAN 的 `IHistoryProvider` / `IDataQueueHandler`；接入形状照 vectorbt PRO 的 `RemoteData`（只实现取一个品种，其余在框架里）。形状在 [`source.ts`](../../../packages/market/src/wire/standard/source.ts)：

- **`capabilities()`**：`{ schema, mode: 'history' | 'live', venues, classes? }` 的列表。声明了就得做到；没声明的 `request` / `subscribe` 一律抛 `DataSourceError('unsupported')`，不回空数组冒充（决策记录 0005）。
- **`request({ schema, instrument, start, end, limit? })`**：一个品种、一个 schema，时间段 `[start, end)`（按 `ts_event`，起点含、终点不含，同 DBN 的历史接口，纳秒 bigint），升序返回最早的 `limit` 条。长时段切成多次请求、多品种并发与限频、增量更新、灌进仓库在框架里做，源不管。
- **`subscribe({ schema, instrument }, onRecords, onStatus?)`**：从订阅那一刻起不重不漏，按批推，批内升序，返回取消订阅函数。
- **错误：** `unsupported`、`unknown_instrument`、`bad_request`（终点不晚于起点）、`unavailable`（上游取不到）、`truncated`（上游一次给不完这个时间窗，记录可能不全；只给一页的源页满了就报，不返回部分结果）。后面接到线上协议的 `ReasonCode` 时再映射。
- **实时 K 线可以重复推同一个 `ts_event`**（走动中的那根被替换，最后一条为准，`ts_event` 变大才说明上一根定了）。这是偏离 DBN（DBN 只推走完的柱），因为图表要看走动中的那根；套件有一条不变量守着：同一根的开盘不变、最高只升、最低只降、成交量只增。仓库回补「更新后最后一根被替换、不重复」（#1613 补充的 vectorbt 语义）也是这条的延伸，仓库的性质测试在仓库那一票。
- 协议带版本号：`DATA_STANDARD_VERSION = 1`（写进导出的 JSON Schema）。这一票不动线上协议的 `PROTOCOL_VERSION`；线上协议迁移到本标准时，握手里带标准版本号。

### 5. 契约只在一处，导出 JSON Schema

契约只在 `@katanaview/market/wire`（zod，`wire/standard/`），不带 Node 与 DOM（`market-wire-pure` 与 `scripts/market-wire-purity.test.ts` 管着）。JSON Schema 用 zod 4 自带的 `z.toJSONSchema`（draft-07，取输入形状），不加新依赖。`pnpm schema:data` 写出 [`packages/market/schema/data-standard-v1.json`](../../../packages/market/schema/data-standard-v1.json)，单测比对文件与定义，改了定义没重新生成会红。

### 6. 一致性套件（由 #1620 实现者定）

- **放在 `packages/market/src/conformance/`**（不是 `packages/service/src/conformance`）：套件只认标准（`wire/standard`）与市场包的交易规则（`rules.ts`），不认服务；模拟行情的转换层也在市场包。服务里的连接器迁移时用同一套。文件名用 `test-*.ts`（已有的 lint 与依赖规则把它们当测试文件）。
- **对外的工厂接口**（`test-suite.ts`）：

  ```ts
  defineConformanceSuite({
    name,
    create: () => ({ source, advance?, dispose? }),   // 每个测试造一个新的源；advance 推动实时源的时钟
    history: [{ schema, instrument, start, end, minRecords? }],   // 要问的窗口
    live: [{ schema, instrument, advanceMs, stepMs?, minRecords? }],
  })
  ```

  `create` 是「源的工厂」。`auditHistory`、`auditLive`、`auditCapabilities` 返回违反了哪条（`{ rule, message, index }`），不依赖测试框架，将来的「体检命令」直接用。不变量全在 `test-invariants.ts`，是纯函数。
- **出口：** 这一票不加 `@katanaview/market/conformance` 出口（套件引测试框架，进出口要先定怎么发布）；第一个服务里的连接器迁移时再加。（2026-11-06 #1627：体检命令成了第一个用户，审计拆成不引测试框架的 `test-audit.ts`，加了一个不发布的出口，见 [0046](./0046-data-check-command.md)。）
- **不变量**（每条一个规则名，每个规则名一个故意坏的样本，机械检查：`invariants.test.ts` 与 `suite.test.ts` 读源码，规则名没有坏样本就红）：

  | 范围 | 规则 | 内容 |
  |---|---|---|
  | 所有记录 | `schema` | 能写成线上形状再解回来、一样；字段齐全、无多余字段、定点整数在范围里、枚举合法 |
  | | `instrument`、`rtype`、`window` | 品种与 rtype 对得上请求；历史记录的 `ts_event` 在 `[start, end)` 里 |
  | | `order` | K 线与复权因子 `ts_event` 严格递增（实时 K 线不倒退）；其余 `ts_recv` 不倒退 |
  | | `recv-before-event` | `ts_event ≤ ts_recv`，除非带 `BAD_TS_RECV` |
  | | `aligned` | K 线 `ts_event` 是周期的整数倍（UTC） |
  | `ohlcv-*` | `ohlc-order`、`positive-price`、`volume-nonneg` | 低 ≤ 开、收 ≤ 高；价格 > 0（v1 不含价差合约）；量 ≥ 0 |
  | | `calendar` | 落在交易时段与交易日历里（A 股按 `rules.ts`；加密 7×24 不查） |
  | | `amount-range`、`amount-zero` | 有 `x_amount` 时：成交额在 [最低 × 量, 最高 × 量] 里（两头各容 1 个定点单位，因为转换层向下取整）；成交额与成交量同为 0 或同不为 0 |
  | | `buy-volume-range` | 有 `x_buy_volume` 时：0 ≤ 主动买入量 ≤ 成交量 |
  | | `price-limit`、`price-limit-formula`、`price-limit-derived` | A 股涨跌幅，**每一天按三条路径找涨跌停价**（见下「涨跌幅的核对路径」）。规则里当天不设涨跌幅的（新股前几个交易日，按 `x_listed_on`）记为例外 |
  | `x-liquidation` | `liquidation-price`、`-size`、`-id` | 强平价、量 > 0；`x_trade_id` 不重复 |
  | `x-book-delta` | `delta-price`、`-sequence`、`-time`、`-group`、`-start`、`-snapshot-zero`、`-phantom`、`-crossed`、`-last` | 价位 > 0；sequence 严格递增、ts_event 不倒退；一次更新（到 `LAST` 为止）里 ts_event 相同、同是或同不是快照；流从快照开始；快照里没有量为 0 的价位；删的价位原来在盘里；每次更新后盘口不交叉；最后一次更新以 `LAST` 结尾 |
  | `trades` | `trade-price`、`trade-size`、`calendar` | 价、量 > 0；A 股成交不在午休与休市 |
  | `mbp-*` | `book-sorted`、`book-gaps`、`book-crossed`、`book-event` | 买盘降序、卖盘升序；空档只在尾部且量与笔数是 0、有价的档量 > 0；事件最后一条（`LAST`）不交叉；A / C / M 事件有方向、价、量，depth 在档数内，新增后那一档就是事件价 |
  | `definition` | `definition-id`、`-tick`、`-quantity`、`-lifetime`、`-board` | id = `raw_symbol.exchange`；最小价位 > 0 且是显示精度的整数倍；数量步长 > 0；到期晚于激活；A 股股票要给板块且与代码段一致 |
  | `statistics` | `stat-known`、`-value`、`-ref`、`-limits` | 类型已知；价格类统计给 `price`、数量类给 `quantity`；按日的统计给 `ts_ref`；0 < 跌停 ≤ 涨停 |
  | `status` | `status-known`、`-trading` | 状态已知；`is_trading` 与 action 不矛盾 |
  | `cn-corporate-action` | `corp-reference` | 除权参考价 =（前收 − 每股红利 + 配股价 × 每股配股）÷（1 + 每股送转 + 每股配股），差不超过半个价位（公式与出处见 `adjust.ts`） |
  | `cn-adjust-factor` | `factor-ex-date`、`factor-ratio` | 因子只在有除权事件的日子变，没变就不该有记录；变化 = 前收 ÷ 参考价 |
  | 请求本身 | `empty`、`repeatable`、`partition`、`limit` | 至少有 `minRecords` 条（不让「空」也算过）；同一请求问两次一样；窗口一切为二两半拼起来等于整段；`limit` 取最早的 |
  | 实时 | `live-empty`、`live-unsubscribe`、`live-ohlcv-replace` | 收得到；退订后不再收到；同一根 K 线只能往「更极端」走 |
  | 能力声明 | `capability`、`uncovered`、`unsupported`、`unknown-instrument`、`bad-window`、`case` | 声明格式对、有对应方法、`mbo` 不声明；每项声明有用例覆盖；没声明的、不认识的品种、终点早于起点各报对的错 |

  **涨跌幅的核对路径**（`checkPriceLimits`，不要求源给 `statistics`；2026-11-06 主会话审查后改，原先没给就判不合格，本地通达信与多数第三方接口会被挡在门外）。每一天，按次序找涨跌停价，找到哪条用哪条：

  1. 源以 `statistics` 给了涨跌停价（`UPPER_PRICE_LIMIT`、`LOWER_PRICE_LIMIT`）：用它核对 K 线（`price-limit`）；同时给了前收盘价（`X_PREV_CLOSE`）的，再核对涨跌停价本身等于按规则算的（`price-limit-formula`）。
  2. 没给：当天有 `cn-corporate-action`（除权除息）的**不推**（前收盘价是除权参考价，不是昨收，深交所交易规则 5.2.3），记「未核对」。
  3. 否则**日线**取同一序列里紧挨着的前一个交易日那一根的收盘价当前收盘价，按规则算涨跌停价核对（`price-limit-derived`）。算法就是 [`rules.ts`](../../../packages/market/src/rules.ts) 的 `limitPrices`：前收盘价 ×（1 ± 涨跌幅）四舍五入到最小价位（出处：深交所《交易规则（2026年修订）》3.3.14、3.3.19，涨跌幅比例的出处在 `RULE_LAYERS`）。窗口的第一根往前多取 12 天当「前一根」（12 天 = 最长的假期加周末再留余量，没有更严的依据）；前一个交易日没有这一根（停牌后复牌首日）不推，记「未核对」。
  4. 分钟线等非日线又没给涨跌停价的：记「未核对」。

  「未核对」不判不合格：`auditHistoryReport` 返回 `notes`（规则名 `price-limit-unchecked`，写明哪天、什么原因），体检报告里列出。每条路径一个好样本、一个坏样本：1、3 在 `invariants.test.ts` 的规则表里；除权日不推（同一份数据：有除权事件不报，没有就报超出涨跌停）、没前一根、停牌后、分钟线不推在同一个文件的路径测试里；套件层面「源不给 `statistics`」在 `suite.test.ts`。

- **模拟行情过全套**，通过一层转换（[`sim/standard.ts`](../../../packages/market/src/sim/standard.ts)，只给开发与测试）：模拟市场与 `Datafeed` 都不动，转换层把它们的输出换成标准记录。产出 `ohlcv-*`、`trades`（历史与实时）、`mbp-1/10`（只有实时：`Datafeed` 的盘口历史是按间隔采样的整本，不是事件；转换层维护整本，把每次 `DepthUpdate` 换成逐价位事件）、`definition`，以及模拟 A 股的 `statistics`（前收、涨跌停、收盘）、`status`、`cn-*`（一次除权除息）；加上永续的 `x-liquidation`（历史与实时）与 `x-book-delta`（实时）；`ohlcv-*` 带 `x_amount`（模拟市场没有成交额，转换层按典型价 × 成交量估，只为过不变量，不是逐笔累出来的）。模拟没有的：`mbo`、加密品种的统计与状态。

### 7. 现有类型到新 schema 的映射

下表是后面迁移的依据；「对不上」一列写怎么处理，没有就是一一对应。

**K 线、逐笔、盘口：**

| 现有 | → | 字段与处理 |
|---|---|---|
| `Bar`（`time` 毫秒） | `ohlcv-*` | `time` → `hd.ts_event`（纳秒）；`open/high/low/close/volume` → 同名（定点、数量）；现有 `Bar` 没有成交额，上游给了就写 `x_amount`；`buyVolume` → `x_buy_volume`（1e-9 刻度，不变量见上）。**对不上：** ① 周期：现在任意周期（M7、S45、D2、W、MN、Y），标准只有 1s/1m/1h/1d，其余由框架从原生周期合成（现有 `resample.ts`，`intervals.synthesized` 的意思不变），源不用实现；② （原先「`buyVolume`：DBN 没有」已由 `x_buy_volume` 解决，2026-11-06）；③ `priceVolumes`、`spreads`、`maxDelta`、`minDelta`、`lastTime`：足迹，由 `trades` 算，不进标准；④ `box`、`yang`、`turn`（点数图、卡吉）与非时间柱：图表从逐笔或 K 线算，不是数据；⑤ `adjust` 参数：`ohlcv` 永远不复权，复权在框架里用 `cn-adjust-factor` 算（`adjust.ts` 不变） |
| `Trade` | `trades` | `time` → `ts_event`（`ts_recv` = 同值加 `BAD_TS_RECV`）；`price` → `price`；`amount` → `size`；`side` buy/sell/unknown → `B`/`A`/`N`（主动方，同 DBN）。**对不上：** ① `id`：DBN 没有成交号，放扩展字段 `x_trade_id`（去重要用）；② `before`/`after`（成交前后的买一卖一）：`before` 对应 DBN 的 `tbbo`（形状同 `mbp-1`，`action` 恒为 T，`levels` 是成交前的买一卖一），**v1 只留名字不定义**；`after` 没有对应（DBN 只给成交前，成交后的买一卖一在下一条 `mbp-1` 里），足迹要它就从 `mbp-1` 流取 |
| `Liquidation` | `x-liquidation` | 扩展 schema：`id` → `x_trade_id`；`side` `sell` → `A`、`buy` → `B`；`amount` → `size` |
| `DepthUpdate`（按价位的绝对量，全深度） | `x-book-delta` | 几乎一对一：每个价位一条记录，`amount` → `size`（绝对量，0 是没了），`snapshot` → 每条带 `SNAPSHOT`，一次更新的最后一条带 `LAST`，`sequence` 由转换层按记录递增；转换层丢掉「删本来就不在的价位」「量没变」的空动作。**深度不再有缺口**（原先放不进 `mbp-10` 是本标准最大的缺口，2026-11-06 补了这个扩展） |
| `DepthUpdate`，只要前 1 档或 10 档 | `mbp-10`、`mbp-1` | 整本（`snapshot`）→ 一条 `R`（清空，`SNAPSHOT` 标记）加前 N 档的 `A`；增量里每个变了量的价位 → 一条 `A`（量变多，`size` = 增量）或 `C`（量变少或价位没了，`size` = 减量），`levels` = 事件后的前 N 档。**对不上：** ① 深度：DBN 最深 10 档，现有盘口每侧可达上百到几千档（模拟 4000），所以全深度走上一行的 `x-book-delta`，`mbp-*` 只给真的只有 1 档、10 档的源；② `bid_ct/ask_ct`（笔数）现有数据没有，写 0 = 不知道；③ DBN 的 `size` 是单个订单的量，聚合盘口只有价位总量，事件的 `size` 是变化量 |
| `DepthSnapshot`、`getDepthHistory` | 无 | 不是 schema：按间隔采样、按价格桶合并的整本，是 `mbp-*` 事件回放后的派生值，框架从仓库算 |
| `PriceVolume`、`getVolumeAtPrice` | 无 | 派生自 `trades`，不进标准 |

**品种与行情：**

| 现有 | → | 处理 |
|---|---|---|
| `Instrument.ref`（原来是 `代码@数据源`，#1638 起就是 `代码.场所`） | `hd.instrument`（同一个字符串） | 数据源退出品种身份 |
| `symbol` | `raw_symbol` | 永续加 `-PERP`；`code`（显示用，永续加 `.P`）是派生值，不存 |
| `venue` | `exchange`（场所代码） | 见第 3 条的登记表 |
| `category` | `x_asset_class` | 扩展 |
| `product`（spot/perp/future/option） | `instrument_class` + `x_product` | 现货股票 `K`；永续 `F` 且 `expiration` 未定义；加密现货 DBN 没有对应的类，暂记 `X`（外汇现货，最接近，**待核对** Databento 的做法），`x_product` 给精确的值 |
| `base`、`quote` | `asset`、`currency` | `currency` 不限 3 个字符（DBN 是 C 数组，稳定币 FDUSD 要 5 个） |
| `precision` | `x_price_precision` | 扩展：不能从最小价位推（币安有精度 2、最小价位 0.1 的合约） |
| `tickSize` | `min_price_increment` | 定点 |
| `qtyStep`、`minQty` | `x_qty_increment`、`min_trade_vol` | DBN 的 `min_trade_vol` 是 u32 整数，这里用数量类型；步长没有 DBN 对应，扩展 |
| `name`、`board`、`flags`、`kind`、`listedOn` | `x_name`、`x_board`、`x_flags`、`x_kind`、`x_listed_on` | 扩展：交易规则（涨跌幅、新股例外）按它们分层 |
| `rules`（`RulesPatch`） | 无 | **对不上：** 规则按场所、板块、标记分层（决策记录 0019），不是每个品种一份；数据源按品种覆盖的那部分，留在规则层，`definition` 不带 |
| `contractMultiplier` | `contract_multiplier` | 同 DBN：i32 整数（2026-11-15 修订：小数乘数不能写这里） |
| `unitOfMeasureQty`、`unitOfMeasure` | `unit_of_measure_qty`、`unit_of_measure` | 同 DBN（2026-11-15 修订）：每张合约的标的数量（1e-9 定点）与单位 |
| `delaySeconds` | `x_delay_seconds` | 扩展 |
| `Quote24h.openInterest` | `statistics`：`OPEN_INTEREST`（`quantity`） | 同 DBN |
| `Quote24h.fundingRate`、`markPrice` | `statistics`：`X_FUNDING_RATE`、`X_MARK_PRICE`（`price`） | DBN 没有，扩展统计类型（32769 起） |
| `Quote24h.prevClose` | `statistics`：`X_PREV_CLOSE`（`ts_ref` = 交易日） | 扩展：DBN 的 `CLOSE_PRICE` 是上一个交易时段的最后成交价，A 股除权日、新股首日的「前收」是参考价或发行价，两者不同；涨跌停价以它为基准 |
| `Quote24h.last`、`changePercent` | 无 | 派生：最新的 `trades` 或 `ohlcv` 收盘价；24 小时滚动涨跌幅由 K 线算 |
| `Quote24h.quoteVolume`（成交额）、K 线的成交额 | `ohlcv-*` 的 `x_amount` | 扩展字段，计价币，1e-9 刻度、不设上限的 bigint（装不进 i64：1e-9 刻度的 i64 只到 92 亿计价货币，A 股热门股单日成交额可以到百亿以上，量级判断，没核对具体数）。24 小时的 `quoteVolume` 由 `ohlcv-1d` 或滚动的 K 线汇总；`trades` 不带 |
| `AdjustFactor`（`adjust.ts`，毫秒） | `cn-adjust-factor` | `time` → `ts_event`，`factor` → 定点；口径不变（后复权累计乘数） |
| （只有模拟市场的 `exRights`） | `cn-corporate-action` | 新：每股红利、送转、配股、配股价、前收、除权参考价 |
| `DatasetTable`（涨停池、龙虎榜等） | 不变 | 继续是数据集（决策记录 0030），不是记录 schema |
| `SourceInfo.capabilities` | `capabilities()` | `bars` → `ohlcv-*`；`trades` → `trades`；`tradeQuotes` → `tbbo`（未定义）；`depth` → `x-book-delta`（全深度）或 `mbp-*`（只有 1、10 档的源）（实时）；`liquidations` → `x-liquidation`；`directory` → `definition`；`quotes` → `statistics` 加派生值；`depthHistory`、`volumeAtPrice`、`replay` 是派生或框架的事，不是数据接口的能力；`account`、`trading`、`query` 另有自己的约定，不在数据接口里 |

### 8. A 股扩展 schema

- **`cn-adjust-factor`**：`ts_event` = 除权除息日；`factor` = 从这一天起生效的后复权累计乘数（最早一项之前是 1）。后复权价 = 不复权价 × 当天的因子；前复权价 = 不复权价 × 当天的因子 ÷ 最新的因子（口径沿用 `adjust.ts`，出处在那里）。
- **`cn-corporate-action`**：`ts_event` = 除权除息日；`cash_per_share`（每股现金红利）、`bonus_per_share`（每股送转，10 送 3 是 0.3）、`rights_per_share`（每股配股）、`rights_price`、`prev_close`（除权日前一交易日的不复权收盘）、`reference_price`（交易所公布的除权参考价）。
- 两者的关系写成不变量（见上表）：因子只在除权日变，且变化等于前收 ÷ 参考价。

## 偏离 DBN

| DBN | 我们 | 为什么 |
|---|---|---|
| 二进制布局，JSON 是附带输出 | 线上是 JSON，64 位整数是字符串 | 前端与本机服务走 JSON 线协议 |
| 数量是 u32 / u64 整数 | 数量是 1e-9 刻度的 bigint，不设上限 | 加密货币有小数 |
| 记录头 `publisher_id` + 数值 `instrument_id`，靠 `SymbolMappingMsg` 还原代码 | 记录头带 `instrument`（`代码.场所`）；数值 `instrument_id` 只在 `definition` 里，可选，由本地仓库分配 | JSON 线上直接带 id 最省事；落盘时仓库自己编号 |
| `length`（记录长度）、`ts_in_delta`、`channel_id`、`ts_out` | 不留 | 二进制布局与 Databento 采集链路的字段，没有等价物 |
| `InstrumentDefMsg` 全部字段 | 子集 + `x_` 扩展 | DBN 的定义以期货期权为主；`currency` 等 C 数组长度限制不继承 |
| `trades` 没有成交号 | 加 `x_trade_id` | 去重 |
| 实时 K 线只推走完的 | 可以重复推同一个 `ts_event` | 图表要走动中的那根 |
| `sequence`、`bid_ct`、`ask_ct` 来自场所 | 没有来源时写 0 | 没有的就写「不知道」，不编 |
| MBP 的 `size` 是订单量 | 聚合源的 `size` 是变化量 | 聚合盘口没有订单 |
| 其他 schema（`tbbo`、`imbalance`、`cmbp-1`、`cbbo-*`、`bbo-*`、`ohlcv-eod`） | 不定义（`tbbo` 留名字） | v1 用不上 |
| `StatType`、`rtype` 枚举 | 照抄，加扩展：统计类型 32769 起，rtype 0xE0 起 | 不与 DBN 现有值冲突（DBN 以后若占用，待核对） |
| 价格可以为负（价差合约） | 类型允许，不变量要求 > 0 | v1 只有现货、永续与股票；加价差合约时放宽 |

## 出处与读取日期

- DBN：databento/dbn，Apache-2.0，提交 `a776930`（克隆于 2026-11-06）。读了 `rust/dbn/src/record.rs`（各记录字段）、`enums.rs`（`Schema`、`RType`、`Action`、`Side`、`StatType`、`StatusAction`、`InstrumentClass`）、`flags.rs`、`lib.rs`（`FIXED_PRICE_SCALE`、`UNDEF_*`）、`encode/json/sync.rs`（JSON 输出的测试）。**没读：** databento.com 的 schemas 与「Standards and conventions」文档页（环境限制），字段含义以源码注释为准，页面上的细节待核对。
- NautilusTrader（`InstrumentId`、`DataClient`、`ParquetDataCatalog`）、LEAN（`IHistoryProvider`、`IDataQueueHandler`、map files、factor files）、vectorbt PRO（`RemoteData`）：2026-11-06 按 #1613 正文与评论里的摘要引用，**没有重新读原文**，细节待核对。
- ISO 10383：XSHG、XSHE 是众所周知的 MIC；BJSE 见第 3 条，待核对。
- 涨跌幅、交易时段、交易日历的数值与出处不在本条：它们在 `rules.ts`、`rules-cn.ts`，那里写了出处与读取日期，套件只引用它们，不另存一份。

## 后果与取舍

- **标准多了一层转换。** 现有 `Datafeed` 与连接器不动，所以模拟行情要靠 `sim/standard.ts` 转；真连接器迁移时各自写这层（或直接产出标准记录）。好处是这一票不碰任何线上行为。
- **bigint 的使用成本。** 图表与面板仍然用 `number`，边界在 `toFixed` / `fromFixed`；标准内部（仓库、路由、套件）不用 `number` 算价格。
- **涨跌幅核对对源宽容、对核对本身诚实：** 源不给 `statistics` 也能过，推得出的日子照样核对，推不出的记「未核对」列在体检报告里；代价是只有日线有推算路径，分钟线没有涨跌停价就一天也核对不到。
- **`x_amount` 的容差是 1 个定点单位：** 它来自转换层的取整，不是真上游的取整误差。真上游（例如把成交额取整到元）可能因此不过；第一个服务连接器迁移时按实测放宽，那一票再定。

## 不变量

- 价格、数量、时间在内存里是 bigint，线上是十进制字符串；`number` 只出现在显示与图表的边界。
- 每个 schema 的字段名要么同 DBN，要么带 `x_` 前缀，要么是上面「偏离 DBN」写明的几处（单测对照 DBN 的字段表）。
- 标准的定义只在 `wire/standard/`；生成的 JSON Schema 与定义一致（单测比对）。
- 套件里的每条规则都有一个故意坏的样本（单测读源码核对）。
- 声明了的能力就得做到，没声明的一律 `unsupported`，不回空。

## 这一票没做

- 线上协议、前端、现有连接器的迁移：`@` 换 `.` 已由 #1638 做完（0047）；`Datafeed` 换 `request` / `subscribe`、能力声明换键还没做。
- `mbo`、`tbbo`。
- 套件的跨周期一致性（1 分钟线汇总等于日线）、跨源对比、体检命令：见 #1613 的拆票。仓库的性质测试（灌两次不变、回补后无缺口、写到一半被杀）已在 [0045](./0045-local-warehouse.md) 的仓库里做了（K 线部分）。
- 逐笔价格的涨跌幅核对：模拟市场的逐笔是路径价、没按涨跌停夹（`sim/ashare.ts` 的注释写了除权日之前的逐笔是路径价；实测 2026-11-06，模拟 A 股 2026-06-09 至 06-16 的逐笔，ST 的 004997 有 13 万笔、除权的 004998 有 29 万笔超出当日涨跌停价），所以 v1 只核对 K 线。

## 怎么验

```
pnpm exec vp test run packages/market/src/wire/standard      # schema 解析、字段对照 DBN、JSON Schema 与文件一致
pnpm exec vp test run packages/market/src/conformance        # 模拟行情过全套；每条不变量的坏样本
pnpm schema:data                                             # 重新生成 packages/market/schema/data-standard-v1.json
pnpm lint:docs
```

## 修订 2026-11-15 · 合约大小：加 `unit_of_measure_qty`（#1961，主会话定，用户授权自行判断）

- **问题：** #1757 把 OKX 永续的 ctVal（0.01）写进 `contract_multiplier`；它在 DBN 里是 i32，小数过不去，data-check 的 okx 永续「契约 definition」往返红。直接丢掉会让下游按默认 1 算，永续数量差 100 倍。
- **做法：** 照 DBN `InstrumentDefMsg`，补两个 DBN 本来就有的字段，不另造：`unit_of_measure_qty`（int64，1e-9 定点，每张合约的标的数量）与可选的 `unit_of_measure`（char[31]，如 `BTC`）。OKX 正向永续：`unit_of_measure_qty` = ctVal，`contract_multiplier` = 1，`unit_of_measure` = 基础币；币安 U 本位、现货、股票不填（数量本来就是基础币）。反向合约一张是 ctVal 美元、折多少币随价格变，不填。
- **统一读法：** 市场包的 `contractSize(instrument)` = `unit_of_measure_qty × contract_multiplier`，两个都没有是 1；要区分「没给」的读者用 `hasContractSize`。下单面板的「张」、品种信息窗、OKX 目录映射都走它，不再各自读 `contractMultiplier`。
- **出处：** Databento 文档「Instrument definitions」页（databento.com/docs/schemas-and-data-formats/instrument-definitions，2026-11-15 读）：`unit_of_measure_qty` int64_t，「The contract size for each instrument, in combination with `unit_of_measure`」，单位 1e-9；`unit_of_measure` char[31]，「The unit of measure for the instrument's original contract size, e.g. USD or LBS」；`contract_multiplier` int32_t。页面没写这两个字段的未定义哨兵值，所以我们只在有值时才写这两个字段。
- **与 DBN 的一点不同：** `unit_of_measure_qty` 的线上类型是正的 1e-9 定点（`positiveFixedSchema`，i64 内、大于 0），DBN 没写限制。

## 用户源（2026-11-21 · #2258）

用户自己的数据（交易所接口、本地文件）按同一个标准接进来，不另开一套松的口子。

- **形状：** 一份 v2 YAML（沿用 [用户文档](../../user/custom-data-sources.md)）声明 `venue`、`instruments`、`records.<schema>`。每个声明了历史的 schema 是一项 `history` 能力，实现 `request`：按 `partition`（品种怎么传给上游）与时间窗参数请求，`paginator`（cursor、page、offset、time）翻页，或声明 `single_page.max_records`（上游单页上限，没法翻页时的另一条路：二选一，两样都没有保存时报错；单页的源上游给满上限就报 `truncated`，`limit_order: latest` 的上游只给最近 N 条，页里没有早于 start 的记录就同样报）；按 `[start, end)` 再切、`ts_event` 升序、最早的 `limit` 条；价格与数量从十进制文本直接换成 1e-9 定点（不经浮点，第 10 位小数起四舍六入五成双），时间换成纳秒，时间与买卖方向必须声明上游的写法。上游取不到或响应对不上配置报 `unavailable` 带原因，没声明的 schema 报 `unsupported`，品种不在 `instruments` 里或场所不对报 `unknown_instrument`。
- **实时 v1 = 声明式轮询：** `poll: { interval, lookback }` 的 schema 才有 `live` 能力；每 `interval` 秒重新取最近 `lookback` 秒的历史，K 线推走动中的那一根（同一个 `ts_event` 重复推，后到的替换，不倒退），别的 schema 只推订阅之后的、按 `x_trade_id` 或整条记录去重；一次轮询没回来下一次跳过，取不到状态报断开带原因。界面与数据源说明写「靠轮询、每 N 秒」，不冒充推送。间隔不能短于 `rpm` 限频的最小间隔（`ceil(60000 / rpm)` 毫秒；推导出的临时下限：每次轮询是一次历史请求，短了只是在限频队列里排队）；合理的下限待测（#2259）。声明式 WebSocket 不在这一版。
- **场所：** 用户可以登记自己的场所（自定义码，同内置的形状，不能与内置同名；可带 MIC 与时区，现在只登记与显示），存服务数据目录的 `venues.json`；品种仍是「代码.场所」。套件的 `instrument-id` 不变量认「内置的与这个源另外声明的」场所；内置场所表（`venue.ts`）不动。界面一侧：品种 id 里的场所靠数据源清单认——服务报的每个数据源声明的场所代码，内置表（`catalog.ts` 的 `VENUES`）里没有的，由 `setRuntimeVenues` 按清单整批登记成运行时场所（只认代码，名字就是代码，时区按 UTC，不进交易所筛选）；不登记的话 `parseSymbolRef` 认不出场所，面板把这个品种当「不认识」，选了品种图表也不接（#2258 的根因）。
- **本地文件：** `dir` 加 `records.<schema>.file`（`dbn`、`parquet`、`csv`），只声明历史，只读目录里的文件。`dbn` 读 Databento 的标准文件（版本 1 到 3，zstd 多帧，`ohlcv-*`、`trades`、`mbp-1`）：价格原样，数量是整数个单位、乘 1e9 换成定点；`parquet`、`csv` 的列照与 HTTP 同一套 `field_map`、`formats`、`constants` 映射。
- **用户源能碰到什么（2026-11-24 · #2262 的独立审查）：** 本地文件的 `dir` 要是绝对路径（Windows 上以盘符开头，UNC 与设备路径不收），不能是根目录、主目录与它的上级、应用数据目录（本服务的数据目录及其上级、AppData、`~/Library`）、系统目录、点开头的目录；先解开符号链接再用 `path.relative` 比（Windows 上不分大小写），保存时与每次读文件时各判一遍（`custom/file-access.ts`）。文件的扩展名要对上格式，解开链接后不能落在点开头的目录里；打开之后核对打开的就是路径现在指向的文件；单个文件有整读上限（临时值，#2261）。HTTP 的 `url`：本机与内网照常可以——用户自己的服务是主要用法，代价是一份配置能让服务请求用户网络里的任何地址，由用户担（用户文档写明）；链路本地与云主机元数据地址不连（字面地址保存时拒，域名请求前解析再判），不跟随跳转（`custom/url-guard.ts`）。没堵的两处：DNS 两次解析给不同地址（rebinding），目录里指向外面的硬链接。
- **准入：** 登记前对每项声明的能力跑 `packages/market/src/conformance/` 的同一套审计：`auditCapabilities`（声明格式、每项有用例覆盖、没声明的请求被拒、不认识的品种与反的窗口报对的错）、`auditHistoryReport`（`probe` 窗口里取到至少 `min_records` 条，形状、次序、各 schema 的不变量）、实时用 `auditLiveSettled`（订阅等第一次取落地：连上、记录合标准、退订后不再收到；休市收不到记录只记提示）。有一条不合格就不登记，并写明 schema、规则、记录下标（从 0 起）；结果跟配置一起存。套件为用户源做了两处小改：场所可以另外声明；实时审计拆出不依赖手动时钟的形式（真上游要等响应）。
- **周期合成（2026-11-22）：** 用户源只声明较细的 ohlcv（如只有 `ohlcv-1m`）时，图表要的较粗周期由桥套 `withResample` 从「已声明的、能整除目标周期的最粗周期」合成（5 分钟从 1 分钟，4 小时从 1 小时），规则同本文第 144 行的①：开=第一根开、高=最大高、低=最小低、收=最后一根收、量求和，桶按 UTC 对齐（日线以上按场所时区待定，#193），缺的子柱不补，走动中的那一根实时更新；单页的源每页取数比上限少两根，免得合成自己撞上 `truncated`。图上在状态牌里标「由 1m 合成」。没有能整除的已声明周期（如只有 1 分钟却要日线：日以上不从日内合）才报「这个数据源没有 X 周期」并列出源有哪些周期。
- **与 Datafeed 的桥：** 现有连接器还没迁到 `request` / `subscribe`（见「这一票没做」），图表按旧的 `Datafeed` 取数，所以用户的源在服务里换一次：`ohlcv-*` ↔ `Bar`，品种目录来自 `instruments`。只有 K 线进图表；逐笔、盘口、定义、统计目前只进准入与数据检查。用户场所上的 K 线不进本地历史仓库的存档（仓库只认内置场所）。
- **没验的：** 官方 `dbn` 命令行读我们读的文件这件事没做（环境里没有，`dbn-read.ts` 的测试字节是按同一份布局另写的编码器造的）；`trades`、`mbp-1` 的 DBN 写（编码）没做，仓库自己的 `warehouse/dbn.ts` 仍只有 `ohlcv`。

