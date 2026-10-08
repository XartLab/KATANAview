import type { Bar, FeedStatus, UpdateKind } from '@katanaview/chart'
import type { FlowClient } from '../kit/flow-client'
import type { FlowOpen } from '../kit/flow-protocol'

// 非时间柱接到图上（#102）：在订单流 Worker 里开一条柱序列，今天的柱建好了整份放上去，实时成交改了哪几根就更新哪几根，
// 更早的一天建好了接在左边。跟 attachDatafeed 报同样的状态，外加今天建到几成（building）。

/** 图表面板看的状态：数据源的状态，加上今天的柱建到了几成（0–1；不在建时没有），以及更早的柱为什么没补上。 */
export type ChartStatus = FeedStatus & { building?: number; history?: string }

type TradeChart = {
  setData(bars: readonly Bar[]): void
  prependData(bars: readonly Bar[]): number
  update(bar: Bar, kind?: UpdateKind): void
}

export function attachTradeBars(chart: TradeChart, client: FlowClient, init: Omit<FlowOpen, 'id'>, onStatus: (status: ChartStatus) => void): () => void {
  let status: ChartStatus = { state: 'loading', live: false, loadingHistory: false, exhausted: false, building: 0 }
  let detached = false
  // 图上今天那条序列有几根（更早的几天接在它左边，不算）：实时更新的序号以它为准。
  let today = 0
  const report = (patch: Partial<ChartStatus>) => {
    status = { ...status, ...patch }
    if (!detached) onStatus(status)
  }
  report({})
  // 先清掉上一种柱：今天的柱要建好几秒，这期间不该在新的周期名下显示旧的柱。
  chart.setData([])
  const close = client.open(init, (event) => {
    if (detached) return
    switch (event.type) {
      case 'building':
        if (event.day === 0) report({ building: event.done })
        else report({ loadingHistory: true })
        break
      case 'bars':
        chart.setData(event.bars)
        today = event.bars.length
        report({ state: today > 0 ? 'ready' : 'empty', building: undefined })
        break
      case 'update':
        event.bars.forEach((bar, offset) => {
          const index = event.from + offset
          chart.update(bar, index < today ? 'replace' : 'append')
          today = Math.max(today, index + 1)
        })
        if (status.state === 'empty') report({ state: 'ready' })
        break
      case 'older':
        chart.prependData(event.bars)
        if (status.state === 'empty') report({ state: 'ready' })
        break
      case 'done':
        report({ loadingHistory: false, exhausted: true, history: event.message })
        break
      case 'live':
        report({ live: event.live, message: event.message })
        break
      case 'error':
        report({ state: 'error', message: event.message, building: undefined, loadingHistory: false })
        break
    }
  })
  return () => {
    detached = true
    close()
  }
}
