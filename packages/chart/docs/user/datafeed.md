# 数据源

数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔成交与盘口是可选的，形状照
Tardis.dev 的归一化数据（`trade`、`book_change`）与 TradingView 的 `DOMData`。图表包只认这个接口，不带任何交易所的实现；
模拟市场的实现在 KatanaConsole 的 `@katanaview/market`。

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

type Datafeed = {
  getBars(request: BarsRequest): Promise<Bar[]>
  subscribeBars(request: { symbol: string; interval: string }, onBar: (bar: Bar) => void, onStatus?: FeedStatusListener): () => void
  // 下面三个可选：数据源没有逐笔或盘口就不提供
  getTrades?(request: TradesRequest): Promise<Trade[]>
  subscribeTrades?(request: { symbol: string }, onTrades: (trades: Trade[]) => void, onStatus?: FeedStatusListener): () => void
  subscribeDepth?(request: { symbol: string }, onDepth: (update: DepthUpdate) => void, onStatus?: FeedStatusListener): () => void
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

- `Trade`：`{ id, time, price, amount, side }`。`amount` 是成交量（基础币），`side` 是主动方（吃单方）：`buy` 是主动买、
  `sell` 是主动卖，数据源分不出时是 `unknown`。
- `getTrades` 按时间升序返回时间在 [`start`, `end`] 里最近的最多 `limit` 笔；规则同 `getBars`。
- `subscribeTrades` 按批推实时成交，批内升序，批与批之间不重不漏。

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
- 同一段时间的 K 线、逐笔、盘口要彼此对得上：一根 K 线的开高低收与量等于这段时间里的成交合起来。
- 测试里用录下的真实行情（标明来源与录制时间）或确定性的模拟市场，不要临时编造数据。
