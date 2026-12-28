// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import type { FromFlow, ToFlow } from './flow-protocol'
import { openTradeSeries, type SeriesEnv } from '../order/trade-series'

// 订单流 Worker 里管柱序列的宿主：开、关，事件按序列 id 报回去。Worker 入口（flow-worker.ts）与面板测试台共用它。

/** source：按数据源 id 取行情与数据的时钟（柱按这个时钟算今天从哪儿起）；env 是其余的（计时、让出主线程）。 */
export type FlowHostOptions = {
  source(id: string): { feed: Datafeed; now(): number } | null
  post(message: FromFlow): void
  env: Omit<SeriesEnv, 'now'>
}

export function createFlowHost({ source: sourceOf, post, env }: FlowHostOptions): { handle(message: ToFlow): void } {
  const series = new Map<number, () => void>()
  return {
    handle(message) {
      if (message.type === 'close') {
        series.get(message.id)?.()
        series.delete(message.id)
        return
      }
      const { id, source, ...options } = message
      const emit = (event: FromFlow['event']) => post({ id, event })
      const found = sourceOf(source)
      if (!found) {
        emit({ type: 'error', message: /*i18n*/ { id: 'flow.sourceOffline', message: '数据源没连上。' } })
        return
      }
      try {
        series.set(id, openTradeSeries(found.feed, options, emit, { ...env, now: found.now }))
      } catch (error) {
        emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    },
  }
}
