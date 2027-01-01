// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  decodeAlerts,
  type AlertAction,
  type AlertBook,
  type AlertResult,
  type AlertTrigger,
  type WatchFault,
} from '@katanaview/alerts'
import { createStore } from '@tanstack/react-store'
import { MONITOR_POLL_MS, monitorClient, parseAlertResult, type AlertsRead } from './monitor'

// 价格告警在页面里只有一份只读镜像（#732，决策记录 0041）：告警簿、判定与触发记录都在本机服务里，页面关着也照常；
// 这里每秒读一次 GET /monitor/alerts（带上次的指纹，没变服务回 304），面板、图上的告警线、自选的铃、提示条都从这一份读。
// 建、改、停、恢复、删只经 runAlertAction（控制器的 alertAction 调它）：发给服务，写完立刻再读一次，界面不等下一秒。
// 连不上时 link 是 offline：book 还留着最后一次读到的，但界面不拿它当现在的（useAlertBook 在没连上时给空簿）。

export type AlertMirrorState = {
  book: AlertBook
  /** 已升级通知（推送后没人确认）的告警 id。 */
  escalated: readonly string[]
  /** 生效中、但服务现在没有行情源可盯（数据源掉线、认不得品种）的告警 id。 */
  unjudged: readonly string[]
  /** 看图上指标、画线的提醒现在为什么没在看。 */
  faults: Readonly<Record<string, WatchFault>>
  /** pending：还没读到过；online：最近一次读到了；offline：最近一次读不到。 */
  link: 'pending' | 'online' | 'offline'
  rev: string | null
}

export type AlertMirror = {
  store: ReturnType<typeof createStore<AlertMirrorState>>
  get(): AlertMirrorState
  /** 开始每秒读一次（几个地方各开各的，最后一个关掉才停）；返回关掉的函数。 */
  start(): () => void
  /** 立刻读一次；已经有一次在路上时，等它读完再补读一次（写操作之后调，免得拿到写之前的内容）。 */
  refresh(): Promise<void>
  /** 订触发：这次读到的、上次没有的触发记录（新的在后）。第一次读到的只当起点，不报（刷新页面不会把旧触发再弹一遍）。 */
  onFired(listener: (fired: readonly AlertTrigger[]) => void): () => void
}

const EMPTY_BOOK: AlertBook = decodeAlerts(null)

export const initialAlertMirror = (): AlertMirrorState => ({
  book: EMPTY_BOOK,
  escalated: [],
  unjudged: [],
  faults: {},
  link: 'pending',
  rev: null,
})

export function createAlertMirror(
  read: (rev: string | null) => Promise<AlertsRead> = (rev) => monitorClient.alerts(rev),
  pollMs: number = MONITOR_POLL_MS,
): AlertMirror {
  const store = createStore<AlertMirrorState>(initialAlertMirror())
  const listeners = new Set<(fired: readonly AlertTrigger[]) => void>()
  let seen: Set<string> | null = null
  let running: Promise<void> | null = null
  let again = false
  let users = 0
  let timer: ReturnType<typeof setInterval> | null = null

  const once = async () => {
    const result = await read(store.state.rev)
    if (result === null) {
      if (store.state.link !== 'offline') store.setState((state) => ({ ...state, link: 'offline' }))
      return
    }
    if (result.kind === 'same') {
      if (store.state.link !== 'online') store.setState((state) => ({ ...state, link: 'online' }))
      return
    }
    const { view } = result
    const fresh = seen === null ? [] : view.book.log.filter((item) => !seen!.has(item.id)).reverse()
    seen = new Set(view.book.log.map((item) => item.id))
    store.setState(() => ({
      book: view.book,
      escalated: view.escalated,
      unjudged: view.unjudged,
      faults: view.faults,
      link: 'online',
      rev: view.rev,
    }))
    // 补记的（跳过去的 K 线后来又到了）只留在记录里：不弹、不出声。
    const fired = fresh.filter((item) => !item.watch?.late)
    if (fired.length > 0) for (const listener of listeners) listener(fired)
  }

  const refresh = (): Promise<void> => {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      do {
        again = false
        await once()
      } while (again)
    })().finally(() => {
      running = null
    })
    return running
  }

  return {
    store,
    get: () => store.state,
    start() {
      users += 1
      if (users === 1) {
        void refresh()
        timer = setInterval(() => void refresh(), pollMs)
      }
      let stopped = false
      return () => {
        if (stopped) return
        stopped = true
        users -= 1
        if (users === 0 && timer !== null) {
          clearInterval(timer)
          timer = null
        }
      }
    },
    refresh,
    onFired(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const alertMirror = createAlertMirror()

/** 连不上本机服务时界面上写的那一句（面板、建告警窗、写操作的失败都用它）。 */
export const alertsOffline = () => t`告警由本机服务判断，现在连不上`

export type AlertActionOutcome = { ok: true; result: AlertResult } | { ok: false; reason: 'offline' | 'refused' }

/** 把一次增删改发给服务。发成功（服务回了答案）后立刻刷新镜像；没连上是 offline，服务拒收或回答认不得是 refused。 */
export async function runAlertAction(
  action: AlertAction,
  deps: {
    act?: (action: AlertAction) => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
    mirror?: Pick<AlertMirror, 'refresh'>
    idempotencyKey?: string
  } = {},
): Promise<AlertActionOutcome> {
  const act = deps.act ?? ((next) => monitorClient.act(next, deps.idempotencyKey))
  const sent = await act(action)
  if (!sent.ok) return { ok: false, reason: sent.error === 'offline' ? 'offline' : 'refused' }
  const result = parseAlertResult(sent.value)
  if (!result) return { ok: false, reason: 'refused' }
  await (deps.mirror ?? alertMirror).refresh()
  return { ok: true, result }
}
