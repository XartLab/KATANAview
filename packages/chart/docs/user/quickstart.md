# 快速上手

从零到一张接着实时行情、带指标和委托线的图。

## 一眼看完

1. 给容器一个非零的宽高，`createChart(container, options)` 挂上图。
2. 用 `attachDatafeed` 接上一个数据源，或者自己往主序列里 `setData` / `update`。
3. `setStudies` 加指标，`createPriceLine` 加价格线，`subscribeClick` 等订阅事件。
4. 卸载时先摘数据源，再 `chart.remove()`。

## 第 1 步：挂图

```ts
import { createChart } from '@katanaview/chart'

const chart = createChart(container, { intervalMs: 60_000, timeZone: 'local' })
```

`intervalMs` 是周期的毫秒数，用来算现价标签上的倒计时；不知道周期就给 `null`，不显示倒计时。其余选项见 [选项](options.md)。
图会跟着容器大小变；容器宽高为 0 时不画。

## 第 2 步：接数据

有数据源（实现了 [Datafeed](datafeed.md) 接口）时：

```ts
import { attachDatafeed } from '@katanaview/chart'

const feed = attachDatafeed(chart, datafeed, {
  symbol: 'BTCUSDT',
  interval: '1m',
  onStatus: (status) => console.log(status.state, status.live),
})
```

它先拉最新的 500 根，往左滚到离左边 40 根以内时自动再补一页，同时订阅实时 K 线。

自己管加载时：

```ts
const main = chart.mainSeries()
main.setData(bars)           // 整份换（换品种、换周期），视图复位
main.prependData(older)      // 往左补历史，视图不动，返回实际补了几根
main.update(latest)          // 同一根更新或新开一根；比最后一根旧的忽略
```

K 线的 `time` 是开盘时间（Unix 毫秒），按时间升序。没有数据就不画，引擎不放任何样本数据。

## 第 3 步：指标、价格线、事件

```ts
chart.setStudies([{ id: 'ema', type: 'ema', inputs: { length: 50 } }, { id: 'rsi', type: 'rsi' }])

const order = chart.createPriceLine({ price: 85_000, color: '#4fa3ff', title: '委托', id: 'order-1' })

chart.subscribeClick((event) => {
  if (event.hovered === 'order-1') order.applyOptions({ lineStyle: 'solid' })
})
```

叠加指标（均线、布林带等）画在主图，其余各占一格副图。指标清单见 [接口参考](api-reference.md#指标)。

## 第 4 步：卸载

```ts
feed.detach()
chart.remove()
```

## 完整例子

```ts
import { attachDatafeed, createChart, type Datafeed } from '@katanaview/chart'

export function mountChart(container: HTMLElement, datafeed: Datafeed, symbol: string) {
  const chart = createChart(container, { intervalMs: 60_000, timeZone: 'local' })
  const feed = attachDatafeed(chart, datafeed, { symbol, interval: '1m' })
  chart.setStudies([{ id: 'ema', type: 'ema' }, { id: 'rsi', type: 'rsi' }])
  return () => { feed.detach(); chart.remove() }
}
```

## 接下来

- 接自己的行情 → [数据源](datafeed.md)
- 在图上画东西 → [可画层](primitives.md)
- 全部接口 → [接口参考](api-reference.md)
