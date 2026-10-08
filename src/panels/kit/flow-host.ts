import type { Datafeed } from '@katanaview/chart'
import type { FromFlow, ToFlow } from './flow-protocol'
import { openTradeSeries, type SeriesEnv } from './trade-series'

// 订单流 Worker 里管柱序列的宿主：开、关，事件按序列 id 报回去。Worker 入口（flow-worker.ts）与面板测试台共用它。

export type FlowHostOptions = { feed(source: string): Datafeed | null; post(message: FromFlow): void; env: SeriesEnv }

export function createFlowHost({ feed, post, env }: FlowHostOptions): { handle(message: ToFlow): void } {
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
      const datafeed = feed(source)
      if (!datafeed) { emit({ type: 'error', message: '数据源没连上。' }); return }
      try {
        series.set(id, openTradeSeries(datafeed, options, emit, env))
      } catch (error) {
        emit({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    },
  }
}
