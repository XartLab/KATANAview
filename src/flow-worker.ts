// SPDX-License-Identifier: AGPL-3.0-only
import { applyClockMessage, type ClockMessage } from './connections/clock'
import { setReplay, type ReplayMessage } from './connections/sources/replay'
import { reportFeedTraffic } from './connections/sources/feed-traffic'
import { applyServiceMessage, type ServiceMessage } from './connections/sources/service-feeds'
import { sourceById } from './connections/sources/sources'
import { reportWorkerErrors } from './logging/worker-errors'
import { waitFor } from './panels/kit/order/trade-series'
import { createFlowHost } from './panels/kit/paint/flow-host'
import type { FromFlow, ToFlow } from './panels/kit/paint/flow-protocol'
import {
  WorkerAccelBridge,
  type WorkerAccelControlMessage,
  type WorkerAccelOutbound,
} from './panels/kit/paint/worker-accel-bridge'

// 订单流 Worker 的入口（#101、#102）：按数据源 id 自己建数据源，在后台取逐笔、建非时间柱，建好的柱报给主线程的图表。
// 主线程由 main.tsx 在第一次用到时建这个 Worker，经 panels/kit/paint/flow-client 说话。

type FlowInbound = ToFlow | ReplayMessage | ServiceMessage | ClockMessage | WorkerAccelControlMessage
type FlowOutbound = FromFlow | WorkerAccelOutbound

function postToMain(message: FlowOutbound, transfer?: Transferable[]): void {
  Reflect.apply(self.postMessage, self, transfer ? [message, transfer] : [message])
}

reportWorkerErrors('flow')
reportFeedTraffic('flow')

const accel = new WorkerAccelBridge(
  'flow',
  (envelope, transfer) => postToMain(envelope, transfer),
  (telemetry) => postToMain(telemetry),
)

const host = createFlowHost({
  source: (id) => {
    const source = sourceById(id)
    return source && { feed: source.feed(), now: source.now }
  },
  post: (message) => {
    const t0 = performance.now()
    postToMain(message)
    accel.telemetry.record('transfer', performance.now() - t0)
  },
  env: {
    clock: () => performance.now(),
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    wait: waitFor,
  },
})

// 回放变了（main.tsx 发来）：同画图 Worker。
self.addEventListener('message', (event: MessageEvent) => {
  const data = event.data as FlowInbound
  if (accel.handleControl(data)) return
  if (data.type === 'replay') setReplay(data.replay)
  else if (data.type === 'clock') applyClockMessage(data)
  else if (data.type === 'service') applyServiceMessage(data)
  else host.handle(data)
})
