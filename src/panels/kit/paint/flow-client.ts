// SPDX-License-Identifier: AGPL-3.0-only
import { createContext, useContext } from 'react'
import type { WorkerErrorMessage } from '../../../logging/worker-errors'
import type { FlowOpen, FromFlow, ToFlow } from './flow-protocol'
import type { SeriesEvent } from '../order/trade-series'

// 主线程这边跟订单流 Worker 说话的客户端：开一条柱序列、收它的事件、关掉。Worker 第一次用到时才建（connect 给出端口），
// 由入口（main.tsx）经 FlowContext 交给面板；面板只经 useFlow() 拿客户端。

/** Worker 满足的那一点接口（测试台用页面里的假端口）。 */
export type FlowPort = {
  postMessage(message: ToFlow): void
  addEventListener(type: 'message', listener: (event: MessageEvent<FromFlow | WorkerErrorMessage>) => void): void
}

export type FlowClient = {
  /** 开一条柱序列，返回关闭函数。 */
  open(init: Omit<FlowOpen, 'id'>, onEvent: (event: SeriesEvent) => void): () => void
}

export function createFlowClient(connect: () => FlowPort): FlowClient {
  let port: FlowPort | null = null
  let next = 1
  const listeners = new Map<number, (event: SeriesEvent) => void>()
  return {
    open(init, onEvent) {
      if (!port) {
        port = connect()
        port.addEventListener('message', ({ data }) => {
          // Worker 里的异常（worker-error）由 logging/global.ts 记，这里不管。
          if ('event' in data) listeners.get(data.id)?.(data.event)
        })
      }
      const id = next++
      listeners.set(id, onEvent)
      port.postMessage({ type: 'open', id, ...init })
      return () => {
        if (!listeners.delete(id)) return
        port!.postMessage({ type: 'close', id })
      }
    },
  }
}

export const FlowContext = createContext<FlowClient | null>(null)

export const useFlow = () => useContext(FlowContext)
