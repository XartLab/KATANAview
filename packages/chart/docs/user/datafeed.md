# 数据源

数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔成交与盘口是可选的，形状照
Tardis.dev 的归一化数据（`trade`、`book_change`）与 TradingView 的 `DOMData`；成交前后的买一卖一照 ATAS 的 `CumulativeTrade`，
盘口历史照 OpenMarket 的订单簿热力图接口。图表包只认这个接口，不带任何交易所的实现；模拟市场的实现在 KatanaConsole 的
`@katanaview/market`。

所有时间都是 Unix 毫秒。

## 接口

```ts
type BarsRequest = {
  symbol: string
  interval: string
  start?: number        // 只要开盘时间 ≥ start 的；不传 = 不限
  end?: number          // 只要开盘时间 ≤ end 的；不传 = 最新
  limit: number
  signal: AbortSignal
}

type TradesRequest = { symbol: string; start?: number; end?: number; limit: number; signal: AbortSignal }

type DepthHistoryRequest = {
  symbol: string
  start: number         // 第一本的时刻
  end: number           // 最后一本不晚于它（也不晚于现在）
  step: number          // 采样间隔，毫秒
  group?: number        // 价格桶（价格单位），不传 = 最小价位
  depth?: number        // 每侧从最优价所在的桶往外数几个桶，不传 = 数据源默认
  signal: AbortSignal
}

type VolumeAtPriceRequest = { symbol: string; start: number; end: number; group?: number; signal: AbortSignal }

type Datafeed = {
  getBars(request: BarsRequest): Promise<Bar[]>
  subscribeBars(request: { symbol: string; interval: string }, onBar: (bar: Bar) => void, onStatus?: FeedStatusListener): () => void
  // 下面几个可选：数据源没有逐笔、盘口或汇总就不提供
  getTrades?(request: TradesRequest): Promise<Trade[]>
  subscribeTrades?(request: { symbol: string }, onTrades: (trades: Trade[]) => void, onStatus?: FeedStatusListener): () => void
  subscribeDepth?(request: { symbol: string }, onDepth: (update: DepthUpdate) => void, onStatus?: FeedStatusListener): () => void
  getDepthHistory?(request: DepthHistoryRequest): Promise<DepthSnapshot[]>
  getVolumeAtPrice?(request: VolumeAtPriceRequest): Promise<PriceVolume[]>
}

type FeedStatusListener = (live: boolean, message?: string) => void
```

### K 线

- `getBars` 按时间升序返回开盘时间在 [`start`, `end`] 里最近的最多 `limit` 根；要听 `signal`，摘掉数据源时进行中的请求会被取消。
  返回空数组表示再往前没有了。按时间段取（回测）就同时给 `start` 和 `end`。
- `subscribeBars` 推实时 K 线（同一根的更新与新开的一根都走 `onBar`），返回取消订阅的函数；`onStatus` 报连接状态（断线、重连）。
- `Bar`：`{ time, open, high, low, close, volume, buyVolume? }`，`time` 是开盘时间。`buyVolume` 是主动买入量，有了它 Delta、
  CVD 等指标才能算。

### 逐笔成交

- `Trade`：`{ id, time, price, amount, side, before?, after? }`。`amount` 是成交量（基础币），`side` 是主动方（吃单方）：
  `buy` 是主动买、`sell` 是主动卖，数据源分不出时是 `unknown`。
- `getTrades` 按时间升序返回时间在 [`start`, `end`] 里最近的最多 `limit` 笔；规则同 `getBars`。
- `subscribeTrades` 按批推实时成交，批内升序，批与批之间不重不漏。

#### 成交前后的买一卖一

- `before`、`after` 是成交前、成交后的买一卖一：`Quote = { bid, bidSize, ask, askSize }`，`bidSize`、`askSize` 是这两档的挂单量
  （单位同 `amount`）。照 ATAS `CumulativeTrade` 的 PreviousBid / PreviousAsk 与 NewBid / NewAsk。
- 由数据源在撮合顺序里算好、随成交一起下发。前端不拿盘口流去对：盘口与成交是两条流，各自成批推，对不准成交那一刻。
- 按撮合顺序，后一笔的 `before` 就是前一笔的 `after`。同一张主动单扫出的几笔（同一毫秒）盘口在整张单撮合完才变：
  前几笔的 `after` 与 `before` 相同，所以扫过卖一的那几笔价格高于 `before.ask`（扫过买一的低于 `before.bid`）。
- **给不了就不填。** 依赖它的列与配色（价差内 / 价差外、成交时的挂单量）显示为空，不猜。

### 盘口

- `DepthUpdate`：`{ time, snapshot, bids, asks }`，每档 `{ price, amount }`。
- **`amount` 是这一价位现在的总量，不是变化量；`0` 表示这一价位没了。**
- `snapshot: true` 是整本：先清空再填。`subscribeDepth` 订上后先推一次整本，之后推增量（只含变了的价位）。两侧都不保证顺序。
- 序号与断档由数据源负责：发现断档就重新取整本，再推一次 `snapshot: true`；收到整本的一方照常重置即可。

`OrderBook` 照这些规则维护一本盘口：

```ts
const book = new OrderBook()
const stop = datafeed.subscribeDepth?.({ symbol: 'BTCUSDT' }, (update) => book.apply(update))
book.bestBid()   // 最高买价；没有是 null
book.bestAsk()   // 最低卖价
book.bids        // Map：价格 → 量
```

收到整本之前的增量没有底，`apply` 会丢掉。价位按价格本身作键，同一数据源对同一价位要给出同样的数。

### 盘口历史

- `getDepthHistory` 返回 `DepthSnapshot[]`（`{ time, bids, asks }`），时间升序：从 `start` 起每 `step` 毫秒一本，不晚于 `end`，
  也不晚于现在。每本是那一刻的整本（不是增量），`bids` 从高到低、`asks` 从低到高，量是绝对量，空桶不给；数据源没有记录的时刻，
  那一本两侧都是空的。
- `group` 是价格桶（价格单位，照 OpenMarket 的 `blockSize`）：买盘往下归到桶的下沿、卖盘往上归到上沿，跟 DOM 合并档位一样。
  不传就按最小价位，不合并。
- `depth` 是每侧从最优价所在的桶往外数几个桶（照 OpenMarket 的 `maxDepth`，每个桶宽 `group`）；不传按数据源的默认
  （模拟市场是 400）。
- 热力图的历史、订单簿 Delta、流动性统计用它；实时部分仍走 `subscribeDepth`。

### 按价位汇总的成交

- `getVolumeAtPrice` 返回 `PriceVolume[]`（`{ price, volume, trades, buyVolume, sellVolume }`）：成交时间在 [`start`, `end`]
  里的逐笔按价格桶加起来，价格升序，只给有成交的桶。`price` 是桶的下沿，桶是 [`price`, `price + group`)；`group` 不传就按最小价位。
- `volume = buyVolume + sellVolume + 方向不明的量`：`side` 是 `unknown` 的成交算进 `volume` 与 `trades`，不进两边。
- 由数据源算：一周、一个月的逐笔太多，不拉到前端再加；也不拿 K 线去凑。

## 接到图上

```ts
const feed = attachDatafeed(chart, datafeed, {
  symbol: 'BTCUSDT',
  interval: '1m',
  initial: 500,     // 第一次拉多少根，默认 500
  page: 500,        // 往左每页多少根，默认 500
  onStatus: (status) => { /* 显示加载中 / 实时 / 出错 */ },
})
```

`status` 是 `{ state, live, loadingHistory, exhausted, message? }`：

- `state`：`loading` / `ready` / `empty` / `error`。
- `live`：实时订阅是否连着。
- `loadingHistory`：正在往左补一页；`exhausted`：再往前没有了。

可见范围离左边 40 根以内时自动补下一页；补进来的部分淡入，视图不动。`feed.detach()` 取消订阅并取消进行中的请求。

## 写一个数据源

- 只做数据：不在数据源里改图、不画东西。
- 拿不到数据就报错或返回空，**不要退回样本数据**。产品里不放样本 K 线。
- 同一段时间的 K 线、逐笔、盘口要彼此对得上：一根 K 线的开高低收与量等于这段时间里的成交合起来；任意时刻盘口的买一卖一
  等于最近一笔成交的 `after`；盘口历史的每一本等于那一刻的整本；按价位汇总等于把那段时间的逐笔加起来。
- 测试里用录下的真实行情（标明来源与录制时间）或确定性的模拟市场，不要临时编造数据。
