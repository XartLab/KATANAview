# 数据源

数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线。图表包只认这个接口，不带任何
交易所的实现；模拟市场的实现在 KatanaConsole 的 `@katanaview/market`。

## 接口

```ts
type BarsRequest = {
  symbol: string
  interval: string
  end?: number          // 只要开盘时间 ≤ end 的；不传 = 最新
  limit: number
  signal: AbortSignal
}

type Datafeed = {
  getBars(request: BarsRequest): Promise<Bar[]>
  subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: (live: boolean, message?: string) => void,
  ): () => void
}
```

- `getBars` 按时间升序返回，最多 `limit` 根；要听 `signal`，摘掉数据源时进行中的请求会被取消。返回空数组表示再往前没有了。
- `subscribeBars` 推实时 K 线（同一根的更新与新开的一根都走 `onBar`），返回取消订阅的函数；`onStatus` 报连接状态（断线、重连）。
- `Bar`：`{ time, open, high, low, close, volume, buyVolume? }`，`time` 是开盘时间（Unix 毫秒）。`buyVolume` 是主动买入量，
  有了它 Delta、CVD 等指标才能算。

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
- 测试里用录下的真实行情（标明来源与录制时间），不要临时编造数据。
