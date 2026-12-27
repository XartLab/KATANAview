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

// 订单流 Worker 的入口（#101、#102）：按数据源 id 自己建数据源，在后台取逐笔、建非时间柱，建好的柱报给主线程的图表。
// 主线程由 main.tsx 在第一次用到时建这个 Worker，经 panels/kit/paint/flow-client 说话。

type Scope = {
  postMessage(message: FromFlow): void
  onmessage: ((event: MessageEvent<ToFlow | ReplayMessage | ServiceMessage | ClockMessage>) => void) | null
}
const scope = self as unknown as Scope
reportWorkerErrors('flow')
reportFeedTraffic('flow')

const host = createFlowHost({
  source: (id) => {
    const source = sourceById(id)
    return source && { feed: source.feed(), now: source.now }
  },
  post: (message) => scope.postMessage(message),
  env: {
    clock: () => performance.now(),
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
    wait: waitFor,
  },
})

// 回放变了（main.tsx 发来）：同画图 Worker。
scope.onmessage = ({ data }) => {
  if (data.type === 'replay') setReplay(data.replay)
  else if (data.type === 'clock') applyClockMessage(data)
  else if (data.type === 'service') applyServiceMessage(data)
  else host.handle(data)
}
