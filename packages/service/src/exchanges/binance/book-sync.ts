// SPDX-License-Identifier: AGPL-3.0-only
// 订单簿的本地维护：把「差量流 + REST 快照」对齐成一本可信的簿，序号断了就要求重取快照。纯函数式的状态机，不碰网络，回放录下的消息就能测。
//
// 步骤严格照币安文档（2026-10-17 读取）：
// - 现货：binance-spot-api-docs 的 web-socket-streams.md「How to manage a local order book correctly」。
//   缓冲流里的事件 → 取快照 → 快照的 lastUpdateId 比缓冲里第一个事件的 U 还小就重取 → 丢掉 u ≤ lastUpdateId 的事件 →
//   第一个留下的事件必须满足 U ≤ lastUpdateId+1 ≤ u → 以后每个事件：u < 本地 id 忽略，U > 本地 id + 1 说明漏了，整个重来，否则应用并把本地 id 设成 u。
// - U 本位：developers.binance.com 的 USDⓈ-M Futures「How to manage a local order book correctly」。
//   丢掉 u < lastUpdateId 的事件 → 第一个处理的事件必须 U ≤ lastUpdateId 且 u ≥ lastUpdateId → 以后每个事件的 pu 必须等于上一个事件的 u，否则重来。
// 两边共同的：事件里的数量是这个价位的绝对量，0 表示删掉这个价位；删一个本地簿里没有的价位是正常的。

import type { DepthLevel } from '@katanaview/market/datafeed'
import type { Message } from '@katanaview/market/wire/message'

export type Variant = 'spot' | 'futures'

/** 价位 [价格, 数量]，币安给的是字符串。 */
export type RawLevel = readonly [string, string]

export type DepthEvent = {
  /** U：这个事件的第一个更新 id。 */
  first: number
  /** u：这个事件的最后一个更新 id。 */
  last: number
  /** pu：上一个事件的最后一个更新 id（只有 U 本位有）。 */
  previous?: number
  time: number
  bids: readonly RawLevel[]
  asks: readonly RawLevel[]
}

export type DepthSnapshotRaw = {
  lastUpdateId: number
  time: number
  bids: readonly RawLevel[]
  asks: readonly RawLevel[]
}

export type Applied = { time: number; bids: DepthLevel[]; asks: DepthLevel[] }

/** 状态机每一步的结果。 */
export type Step =
  /** 没有什么要对外说的（还在等快照，或事件已经包含在快照里）。 */
  | { type: 'none' }
  /** 簿对齐了：book 是整本。 */
  | { type: 'ready'; time: number; bids: DepthLevel[]; asks: DepthLevel[] }
  /** 对齐后的一个差量：只含变了的价位（数量 0 表示这个价位没了）。 */
  | { type: 'delta'; time: number; bids: DepthLevel[]; asks: DepthLevel[] }
  /** 现有的快照不够新（比缓冲里第一个事件还旧）或对不上：要重新取快照。 */
  | { type: 'refetch'; reason: Message }
  /** 序号断了：本地簿作废，从头来（先缓冲、再取快照）。 */
  | { type: 'resync'; reason: Message }

export type BookSync = {
  /** 一个流事件。 */
  event(event: DepthEvent): Step
  /** 快照取到了。 */
  snapshot(snapshot: DepthSnapshotRaw): Step
  /** 作废一切，回到缓冲状态（重连后、或收到 resync 以后）。 */
  reset(): void
  /** 缓冲里排着多少个事件（等快照太久时调用方据此放弃）。 */
  buffered(): number
  /** 对齐了没有。 */
  ready(): boolean
  /** 当前整本（对齐了才有意义）。 */
  book(): { bids: DepthLevel[]; asks: DepthLevel[] }
}

const levelOf = ([price, amount]: RawLevel): DepthLevel => ({ price: Number(price), amount: Number(amount) })

export function createBookSync(variant: Variant): BookSync {
  type Side = Map<number, number>
  let bids: Side = new Map()
  let asks: Side = new Map()
  let buffer: DepthEvent[] = []
  let synced = false
  /** 本地簿的更新 id。 */
  let localId = 0
  /** 对齐后还没处理过第一个事件。 */
  let first = false
  let previousLast = 0

  const put = (side: Side, levels: readonly RawLevel[], out: DepthLevel[]) => {
    for (const raw of levels) {
      const level = levelOf(raw)
      if (!Number.isFinite(level.price) || !Number.isFinite(level.amount)) continue
      if (level.amount === 0) side.delete(level.price)
      else side.set(level.price, level.amount)
      out.push(level)
    }
  }

  const whole = (side: Side): DepthLevel[] => [...side].map(([price, amount]) => ({ price, amount }))

  /** 应用一个事件（已经通过了对齐检查）；返回变了的价位。 */
  const apply = (event: DepthEvent): Applied => {
    const changedBids: DepthLevel[] = []
    const changedAsks: DepthLevel[] = []
    put(bids, event.bids, changedBids)
    put(asks, event.asks, changedAsks)
    localId = event.last
    previousLast = event.last
    return { time: event.time, bids: changedBids, asks: changedAsks }
  }

  /** 对齐后的事件检查：返回 'skip'（忽略）、'gap'（断了）或 'ok'。 */
  const check = (event: DepthEvent): 'skip' | 'gap' | 'ok' => {
    if (variant === 'spot') {
      if (event.last <= localId) return 'skip'
      if (event.first > localId + 1) return 'gap'
      return 'ok'
    }
    if (first) {
      if (event.last < localId) return 'skip'
      return event.first <= localId && event.last >= localId ? 'ok' : 'gap'
    }
    return event.previous === previousLast ? 'ok' : 'gap'
  }

  const lose = (reason: Message): Step => {
    synced = false
    buffer = []
    return { type: 'resync', reason }
  }

  return {
    reset() {
      bids = new Map()
      asks = new Map()
      buffer = []
      synced = false
      first = false
    },
    buffered: () => buffer.length,
    ready: () => synced,
    book: () => ({ bids: whole(bids), asks: whole(asks) }),
    event(event) {
      if (!synced) {
        buffer.push(event)
        return { type: 'none' }
      }
      const verdict = check(event)
      if (verdict === 'skip') return { type: 'none' }
      if (verdict === 'gap')
        return lose(
          variant === 'spot'
            ? /*i18n*/ {
                id: 'service.binance.book.gapSpot',
                message: '订单簿序号断了：本地 {local}，收到 U={first}',
                values: { local: localId, first: event.first },
              }
            : /*i18n*/ {
                id: 'service.binance.book.gapFutures',
                message: '订单簿序号断了：上一个 u={previous}，收到 pu={received}',
                values: { previous: previousLast, received: String(event.previous) },
              },
        )
      first = false
      const applied = apply(event)
      return { type: 'delta', ...applied }
    },
    snapshot(snapshot): Step {
      const earliest = buffer[0]
      // 快照比缓冲里第一个事件还旧：事件接不上它，换一份新的。
      if (earliest && snapshot.lastUpdateId < earliest.first && variant === 'spot')
        return {
          type: 'refetch',
          reason: /*i18n*/ {
            id: 'service.binance.book.snapshotOld',
            message: '快照 {snapshot} 比第一个缓冲事件 U={first} 还旧',
            values: { snapshot: snapshot.lastUpdateId, first: earliest.first },
          },
        }
      if (earliest && variant === 'futures' && earliest.first > snapshot.lastUpdateId)
        return {
          type: 'refetch',
          reason: /*i18n*/ {
            id: 'service.binance.book.snapshotOld',
            message: '快照 {snapshot} 比第一个缓冲事件 U={first} 还旧',
            values: { snapshot: snapshot.lastUpdateId, first: earliest.first },
          },
        }
      bids = new Map()
      asks = new Map()
      put(bids, snapshot.bids, [])
      put(asks, snapshot.asks, [])
      localId = snapshot.lastUpdateId
      previousLast = snapshot.lastUpdateId
      first = true
      synced = true
      const waiting = buffer
      buffer = []
      let time = snapshot.time
      for (const event of waiting) {
        const verdict = check(event)
        if (verdict === 'skip') continue
        if (verdict === 'gap') {
          // 缓冲里的事件接不上这份快照（第一个留下的事件必须跨过快照的 id）：这份快照不能用，缓冲留着，重取。
          synced = false
          buffer = waiting
          return {
            type: 'refetch',
            reason: /*i18n*/ {
              id: 'service.binance.book.bufferMismatch',
              message: '缓冲事件 U={first} u={last} 接不上快照 {snapshot}',
              values: { first: event.first, last: event.last, snapshot: snapshot.lastUpdateId },
            },
          }
        }
        first = false
        apply(event)
        time = event.time
      }
      return { type: 'ready', time, bids: whole(bids), asks: whole(asks) }
    },
  }
}
