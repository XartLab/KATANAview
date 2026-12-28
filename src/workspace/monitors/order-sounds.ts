// SPDX-License-Identifier: AGPL-3.0-only
// 订单的提示音：下单、部分成交、成交、止损成交、撤单、改单、拒单。照 ATAS 的 Sound Settings 事件清单
// （https://help.atas.net/en/support/solutions/articles/72000602471-sound-settings ）。
// 只读：盯台账里委托的状态（交易所、模拟、回放的单都由网关写进台账），不经过下单、改单、撤单的任何代码。
// 只有页面开着以后才发生的变化响：台账读好时、镜像重新同步好时已经有的单只记下；之后才见到、但时间早于开始盯的单（补历史）也不响。
// 几个标签页只响一处：main.tsx 在选出来的那个标签页里启动它（同价格提醒）。
import type { Account, Order } from '@katanaview/ledger'
import { playEvent, type SoundEventId } from '../../panels/kit/alerts/sound-events'
import type { ConsoleController } from '../store'

/**
 * 这么久之内的几件事合成一声，取最要紧的：市价单的「下单」和「成交」几乎同时到，只该响成交。
 * 起始值：待定（本机服务推送一张市价单的两步在同一批或相邻几帧里）。
 */
export const ORDER_COALESCE_MS = 150
/** 新见到的单，时间比开始盯早出这么多的算补进来的历史（场所的时钟可能比本机慢一点）。起始值：待定。 */
const CLOCK_SLACK_MS = 60_000

/** 从要紧到不要紧。 */
const PRIORITY: readonly SoundEventId[] = [
  'orderRejected',
  'orderStopFilled',
  'orderFilled',
  'orderPartial',
  'orderCancelled',
  'orderModified',
  'orderPlaced',
]

type Snapshot = { state: Order['state']; filled: number; terms: string }
const snapshot = (order: Order): Snapshot => ({
  state: order.state,
  filled: Number(order.filledQty),
  terms: `${order.qty}|${order.price}|${order.stopPrice}`,
})

/** 止损单：带止损腿标记的，或者不是止盈腿的触发单。止盈成交按普通成交响。 */
const isStop = (order: Order) =>
  order.exit ? order.exit.leg === 'stopLoss' : order.type === 'stop' || order.type === 'stop_limit'

function changeOf(before: Snapshot | undefined, order: Order): SoundEventId | null {
  const now = snapshot(order)
  if (before?.state !== now.state) {
    if (now.state === 'rejected') return 'orderRejected'
    if (now.state === 'filled') return isStop(order) ? 'orderStopFilled' : 'orderFilled'
  }
  if (now.filled > (before?.filled ?? 0) && now.state !== 'filled') return 'orderPartial'
  if (before?.state !== now.state && (now.state === 'canceled' || now.state === 'expired')) return 'orderCancelled'
  if (!before) return now.state === 'working' ? 'orderPlaced' : null
  const live = now.state === 'working' || now.state === 'partial'
  return live && before.terms !== now.terms ? 'orderModified' : null
}

const timeOf = (order: Order) => Math.max(order.createdAt, order.endedAt ?? 0, order.events?.at(-1)?.time ?? 0)

export function followOrderSounds(
  controller: Pick<ConsoleController, 'ledger' | 'execution'>,
  deps: { play?: (event: SoundEventId) => void; now?: () => number; windowMs?: number } = {},
): () => void {
  const { ledger, execution } = controller
  const play = deps.play ?? playEvent
  const now = deps.now ?? Date.now
  const windowMs = deps.windowMs ?? ORDER_COALESCE_MS
  const seen = new Map<string, Snapshot>()
  const pending = new Set<SoundEventId>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let since = 0
  let ready = false
  let stopped = false
  let synced = false
  let version = -1

  const flush = () => {
    timer = undefined
    const loudest = PRIORITY.find((event) => pending.has(event))
    pending.clear()
    if (loudest) play(loudest)
  }

  const look = () => {
    if (!ready) return
    const nowSynced = execution.store.state.ledgerSynced
    if (ledger.store.state.version === version && nowSynced === synced) return
    version = ledger.store.state.version
    const justSynced = nowSynced && !synced
    synced = nowSynced
    const replays = new Set(
      (ledger.queryAll({ kind: 'accounts' }) as Account[])
        .filter((account) => account.source === 'replay')
        .map((account) => account.id),
    )
    for (const order of ledger.queryAll({ kind: 'orders' }) as Order[]) {
      // 只有网关写的单；手记、导入的不是刚发生的事。
      if (!order.origin.startsWith('adapter:')) continue
      const mirrored = ledger.isMirroredAccount(order.accountId)
      // 镜像还没推完：这时进来的是历史。
      if (mirrored && !nowSynced) continue
      const before = seen.get(order.id)
      seen.set(order.id, snapshot(order))
      if (mirrored && justSynced) continue
      // 回放账户的单记的是回放里的时刻，不能拿来比现在。
      if (!before && !replays.has(order.accountId) && timeOf(order) < since - CLOCK_SLACK_MS) continue
      const event = changeOf(before, order)
      if (event) pending.add(event)
    }
    if (pending.size > 0) timer ??= setTimeout(flush, windowMs)
  }

  const subscriptions = [ledger.store.subscribe(look), execution.store.subscribe(look)]
  void ledger.ready.then(() => {
    if (stopped) return
    since = now()
    synced = execution.store.state.ledgerSynced
    version = ledger.store.state.version
    for (const order of ledger.queryAll({ kind: 'orders' }) as Order[]) {
      if (!ledger.isMirroredAccount(order.accountId) || synced) seen.set(order.id, snapshot(order))
    }
    ready = true
  })

  return () => {
    stopped = true
    clearTimeout(timer)
    for (const subscription of subscriptions) subscription.unsubscribe()
  }
}
