# 0047 — 品种主表与代码映射：品种 id 全面换成「代码.场所」

**状态：** 已采纳 · **来源：** #1638（父规格 #1613 的采用的标准 2；契约 [0044](./0044-data-interface-standard-v1.md) 第 3 条），2026-11-07；用户 2026-11-06 确认方向，细节由实现者定、待主会话审

## 背景

0044 定了品种 id 的形状（`600519.XSHG`），但全仓库还在用 `代码@数据源`（`600519@sse`、`BTCUSDT.P@binance`）：数据源写在品种身份里，同一个品种换个源就是另一个品种；
前端、服务、存档、测试夹具里到处是这种字符串，靠 `bars-standard.ts` 的两个换算函数勉强接着仓库。这一票把它整个换掉，不留兼容层（AGENTS.md）。

## 决定

1. **`Instrument.ref` 就是品种 id（`代码.场所`）。** 字段名没改（改名会动几百处，没有收益），含义改了：不再带数据源。
   - 永续在代码上加 `-PERP`（`BTCUSDT-PERP.BINANCE`、`BTCUSDT-PERP.OKX`、`SIM1USDT-PERP.SIM`），现货不加。0044 原来只写了币安，这里把 OKX 与模拟市场也定下：现货与永续在同一场所共用一个代码的都这样分。
   - OKX 的代码是我们规范化的 `BTCUSDT`，不是 OKX 的原生 instId（`BTC-USDT-SWAP`）：原生写法属于「OKX 的代码映射」，不在品种身份里。0044 第 3 条的示例原来写 `BTC-USDT-SWAP.OKX`，已改。
   - 模拟 A 股的 id 是真实场所：`605990.XSHG`、`004998.XSHE`、`920999.BJSE`（原来是 `605990@sim`）。数据源不在身份里，所以以后真实 A 股源与模拟源给的是同一个 id，用哪个源由路由选（#1617）；代价是模拟与真实源同时连着时，同一场所由先连的那个管（`sourceFor` 原来就是这个规矩，只是以前模拟 A 股用 `@sim` 躲开了）。
2. **目录里的交易所 id 就是场所代码。** `catalog.ts` 的 `Venue.id` 从 `sse`、`binance`、`nasdaq` 换成 `XSHG`、`BINANCE`、`XNAS`，0044 的「现在品种目录里的交易所编号」（`legacyId`）和两个换算函数删了。没有 MIC 的加密交易所用英文名大写（`HYPERLIQUID`、`COINBASE`……），传统交易所用 ISO 10383 的 MIC：`XNAS`、`XNYS`、`XCBO`（Cboe 期权）、`XCME`、`XHKG`（都是众所周知的写法，**没逐个核对 ISO 官方表，待核对**；北交所 `BJSE` 的待核对见 0044）。搜索词与「更多」词表里的写法不变：`Venue.word`（`sse`、`binance`）是搜索主词，用户不用敲场所代码，界面也不显示它。
3. **显示照旧。** 界面上给人看的代码从 id 派生（`parseSymbolRef(ref).code`：永续的 `-PERP` 显示成 `.P`，`BTCUSDT-PERP.BINANCE` 显示 `BTCUSDT.P`）；`refOfDisplayCode` 是它的逆（自选 .txt 导入用）。
4. **品种主表与代码映射**（`packages/market/src/instrument-master.ts`，纯内存）：
   - 主表就是 `definition` 记录：一个 id 一串版本，版本的 `ts_event` 是这一版开始生效的时间；名称、板块这类变化记一版 `M`，退市记一版 `D`，旧版本不改。目录只知道「现在」，所以灌进来的第一版生效时间记 0（未知）。
   - 每个源一张代码映射：源里的原代码 ↔ 品种 id，带生效日期（含）与失效日期（不含），`null` 是「从有记录起」「至今」。同一个原代码在不同日期可以指向不同的 id，同一个 id 在不同日期可以对应不同的原代码（照 LEAN 的 map files：每行「生效日期,当时的代码」，最后一行是退市日，2026-11-06 读，细节待核对）。
   - 代码变更不是改 id：旧 id 退市、新 id 从变更日起，沿革（`lineage`）把它们连起来。id 里带代码，所以没法像 LEAN 那样让一个永久编号跨代码变更；要把变更前后的历史连成一条线，由 `lineage` 查，仓库与图表这一票不做。
   - 现在每个源只给得出「当前」这一条（`from`、`to` 都是 null），更名、退市、代码变更的结构先留着、有测试，没有真实数据灌进去：没有哪个现有连接器的目录带这些历史。
   - 原代码的写法各源不同：币安现货与永续共用 `BTCUSDT`（映射里要带上产品才分得开）、A 股腾讯用 `sh600519`（沪深同号靠前缀分开）、OKX 用原生 instId `BTC-USDT-SWAP`。这些换算现在还各自在连接器里（`parseRef` 等）；连接器把真实的原代码灌进主表留给路由那一票（#1617）。**这一票里主表的使用方只有体检命令**（`data-check/feed-source.ts` 从主表取 `definition`，原代码暂用品种 id），没有别的调用方，不假装接通了。
5. **工作区存档版本加一（`WORKSPACE_VERSION = 2`）。** 旧的 1 读到直接当没有（同 `decodeWorkspaceState` 一贯的做法），用户升级后要重建工作区。
   存档里的品种 id 不做迁移。个人偏好（自选、告警、收藏、笔记）与台账里已存的旧 id 这一票**没动**：它们不带版本号，旧 id 读进来会是认不得的品种（显示原字符串、没有数据）；要不要清掉由主会话定（清台账是删数据，只有人能做，AGENTS.md）。
6. **一致性套件加 `instrument-id` 不变量：** 请求的品种 id 要是「代码.场所」且场所在登记表里（`isKnownVenue`）。模拟行情过全套。
7. **路由：** 交易模块里「这个品种归哪个数据源」原来读 id 里 `@` 后面的数据源号，现在按数据源能力声明的 `venues` 找（`trading/venues.ts`）；前端的 `sourceFor` 本来就是按场所找，只是场所 id 变了。

## 后果与取舍

- 一次改遍全仓库，PR 大；机械替换占大头（测试夹具），真正的逻辑改动集中在 `catalog.ts`、各连接器的 `symbols.ts` / `mapping.ts`、`trading/venues.ts`、`workspace/model.ts`、数据集参数里的 `venue`（`sse` 换成 `XSHG`，A 股热门榜的交易所药丸、`cn.snapshot` 的 `venue` 参数、自定义源的 `ref` 写法都跟着换）。
- 存档与偏好里的旧 id 会失效（见上），这是不留兼容层的代价。
- 主表没有真实的更名、退市数据，结构是按 LEAN 的做法预留的，是否够用等第一个带历史的源（A 股存档、通达信本地包）接进来再看。

## 不变量

- 全仓库没有 `@(sse|szse|bse|binance|okx|sim)` 的品种写法（`grep -rnE "@(sse|szse|bse|binance|okx)\b" src packages --include=*.ts --include=*.tsx` 只剩说明性文字）。
- 品种 id 过 `instrumentIdSchema`，场所过 `isKnownVenue`；永续一律 `-PERP`。
- `parseSymbolRef(formatSymbolRef(代码, 场所, 产品)).code` 与目录里的 `code` 一致（永续显示 `.P`）。

## 怎么验

```
pnpm exec vp test run packages/market/src/instrument-master.test.ts packages/market/src/catalog.test.ts packages/market/src/conformance
pnpm exec vp test run src/workspace/store.test.ts          # 版本 1 的存档读不出来
pnpm test && pnpm typecheck && pnpm build
```
