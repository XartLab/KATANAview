// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { Bar, BarProgress, FeedStatus, UpdateKind } from '@katanaview/chart'
import { formatQuantity } from '@katana-ui/react/quant/format'
import type { FlowClient } from '../../kit/paint/flow-client'
import type { FlowOpen } from '../../kit/paint/flow-protocol'
import type { SeriesCoverage } from '../../kit/order/trade-series'
import { translateText } from '../../../i18n/translate-message'

// 非时间柱接到图上（#102）：在订单流 Worker 里开一条柱序列，今天的柱建好了整份放上去，实时成交改了哪几根就更新哪几根，
// 更早的一天建好了接在左边。跟 attachDatafeed 报同样的状态，外加今天建到几成（building）。
// 现价标签下面写这一根还差多少收柱（#110，照 ATAS 的 Bar Timer：时间柱写倒计时的那一行），断开时擦掉。

/** 图表面板看的状态：数据源的状态，加上今天的柱建到了几成（0–1；不在建时没有），更早的柱为什么没补上，数据源存着的逐笔补到了哪儿（recorded）。 */
export type ChartStatus = FeedStatus & { building?: number; history?: string; recorded?: SeriesCoverage }

/** 接柱的图：柱放进主序列，还差多少收柱写进现价标签的第二行。 */
type TradeChart = {
  mainSeries(): {
    setData(bars: readonly Bar[]): void
    prependData(bars: readonly Bar[]): number
    update(bar: Bar, kind?: UpdateKind, back?: number): void
    pop(count: number): void
  }
  applyOptions(patch: { lastPrice: { note: string | null } }): void
}

/** 还差多少收柱的写法：还差 12 笔、还差 0.53（量与 Delta 按基础币）、还差 3 跳；不知道时不写。 */
export function progressNote(progress: BarProgress | null): string | null {
  if (!progress) return null
  const left = Math.max(0, progress.left)
  switch (progress.unit) {
    case 'trades':
      return t`${plural(left, { other: '还差 # 笔' })}`
    case 'ticks':
      return t`${plural(left, { other: '还差 # 跳' })}`
    case 'volume':
    case 'delta':
      return t`还差 ${formatQuantity(left, 'base')}`
  }
}

export function attachTradeBars(
  chart: TradeChart,
  client: FlowClient,
  init: Omit<FlowOpen, 'id'>,
  onStatus: (status: ChartStatus) => void,
): () => void {
  let status: ChartStatus = { state: 'loading', live: false, loadingHistory: false, exhausted: false, building: 0 }
  let detached = false
  // 图上今天那条序列有几根（更早的几天接在它左边，不算）：实时更新的序号以它为准。
  let today = 0
  /** 左边接上过更早的几天。 */
  let older = false
  const report = (patch: Partial<ChartStatus>) => {
    status = { ...status, ...patch }
    if (!detached) onStatus(status)
  }
  report({})
  const series = chart.mainSeries()
  // 先清掉上一种柱：今天的柱要建好几秒，这期间不该在新的周期名下显示旧的柱。
  series.setData([])
  let note: string | null = null
  const showNote = (progress: BarProgress | null) => {
    const next = progressNote(progress)
    if (next !== note) chart.applyOptions({ lastPrice: { note: (note = next) } })
  }
  const close = client.open(init, (event) => {
    if (detached) return
    switch (event.type) {
      case 'building':
        if (event.day === 0) report({ building: event.done })
        // 存着的逐笔还在后台补（recorded）时写的是补到哪儿了，不再叠一句「正在补」。
        else report({ loadingHistory: status.recorded?.filling !== true })
        break
      case 'bars':
        series.setData(event.bars)
        showNote(event.progress)
        today = event.bars.length
        report({ state: today > 0 ? 'ready' : 'empty', building: undefined })
        break
      case 'update': {
        // 暂定的线（Line break）又不成立时柱比刚才少：先拿掉多出来的，再一根一根换。
        const count = event.from + event.bars.length
        if (count < today) series.pop(today - count)
        today = Math.min(today, count)
        event.bars.forEach((bar, offset) => {
          const index = event.from + offset
          if (index < today) series.update(bar, 'replace', today - 1 - index)
          else series.update(bar, 'append')
          today = Math.max(today, index + 1)
        })
        showNote(event.progress)
        if (status.state === 'empty' && today > 0) report({ state: 'ready' })
        else if (status.state === 'ready' && today === 0 && !older) report({ state: 'empty' })
        break
      }
      case 'older':
        series.prependData(event.bars)
        older = true
        if (status.state === 'empty') report({ state: 'ready' })
        break
      case 'coverage':
        report({ recorded: event.coverage, ...(event.coverage.filling ? { loadingHistory: false } : {}) })
        break
      case 'done':
        report({
          loadingHistory: false,
          exhausted: true,
          history: event.message === undefined ? undefined : translateText(event.message),
        })
        break
      case 'live':
        report({ live: event.live, message: event.message === undefined ? undefined : translateText(event.message) })
        break
      case 'error':
        report({ state: 'error', message: translateText(event.message), building: undefined, loadingHistory: false })
        break
    }
  })
  return () => {
    detached = true
    close()
    if (note !== null) chart.applyOptions({ lastPrice: { note: null } })
  }
}
