# 0009 — 逐笔与盘口进同一个数据源接口，盘口给绝对量、断档由数据源负责

**状态：** 已采纳 · **来源：** 2026-10-07，Claude 照参考定（用户把技术选择交给 Claude；方向见 KatanaConsole `docs/decisions.md` 2026-10-06）

## 背景

DOM、Tape、盘口热力图与成交气泡、回测都要逐笔成交与全深度盘口。KatanaConsole 定了「前端只认一个数据接口」，正式数据走自己的
后端。形状要选一个成熟的，不自己发明。

参考（2026-10-07 读自各家文档）：

- TradingView Trading Platform 把盘口放在 datafeed 上：`subscribeDepth`，`DOMData = { snapshot, asks, bids }`，`snapshot: false`
  时只含变了的价位。
- Tardis.dev 的归一化数据：`trade { id, price, amount, side: buy | sell | unknown }`；`book_change { isSnapshot, bids, asks }`，
  价位给更新后的绝对量、0 删除；采集端发现断档就重推整本，消费方见到整本就重置；回放按 `from` / `to`。
- NautilusTrader：成交主动方允许 `NO_AGGRESSOR`；快照 = 清空 + 一组新增。
- CCXT、OpenMarket：成交 `{ id, price, amount, side }`；价位 `[price, amount]`。

## 决定

- `Datafeed` 加三个可选方法：`getTrades`（按时间段取逐笔）、`subscribeTrades`（按批推实时逐笔）、`subscribeDepth`（先整本后增量）；
  `getBars` 的请求加 `start`，跟 `end`、`limit` 一起按时间段取。数据源没有逐笔或盘口就不提供对应方法。
- 形状照 Tardis：`Trade = { id, time, price, amount, side }`，`side` 可以是 `unknown`；`DepthUpdate = { time, snapshot, bids, asks }`，
  价位 `{ price, amount }`。时间一律 Unix 毫秒，跟 `Bar.time` 一致。
- 序号、断档、重同步留在数据源里（Tardis 的做法），接口里不暴露序号：断了就再推一次整本。
- `OrderBook` 放在 `data/`，按这些规则维护一本盘口，DOM 与热力图共用。

## 后果与取舍

- 接口小：消费方只需「整本即重置、绝对量覆盖、0 删除」三条规则，不用处理序号。
- 数据源（正式是自己的后端）要负责重同步；后端照交易所的序号规则对齐后再推。
- 价位按价格本身作键，要求同一数据源对同一价位给出同样的数；不做容差匹配。
- 历史盘口（热力图回填）这次不定，等热力图按渲染需要定形状（后来在 [0010](./0010-quotes-depth-history-volume-at-price.md) 定了）。

## 不变量

**盘口更新给每个价位的当前总量，0 表示删掉；`snapshot: true` 一律先清空；序号与断档不出数据源。逐笔与盘口的方法都是可选的，
没有就不提供，不拿 K 线去凑。**
