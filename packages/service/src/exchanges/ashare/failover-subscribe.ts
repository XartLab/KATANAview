// SPDX-License-Identifier: AGPL-3.0-only
// 一个订阅背后有几家来源时怎么换（核心规则在 failover.ts）：在用的断了，先把下一家订上，它给出数据才换过去，中间不报断开；
// 前面那家停用到点了，悄悄订上试，给出数据才换回，给不出就接着用现在的。全都断了才报断开，带最早那家的原因。

import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { Text } from '@katanaview/market/wire/message'
import { COOL_MAX_MS, PATIENCE_MS, type HealthBook } from './failover.ts'

/** 多久看一次前面那家能不能换回：比停用一次（60 秒）短，到点后不多等。 */
const RETURN_CHECK_MS = 15_000
/** 备用订上后最多等多久给出能用的数据：取一次加核对口径取一段，各等一份耐心。到点还没有就算它给不了。 */
const JOIN_MS = 2 * PATIENCE_MS

export type Sink = {
  /** 来了一份数据：deliver 把它交给订阅方。 */
  data(deliver: () => void): void
  /** 断开或恢复；不带原因的断开是「少了几只」，不算这家坏了。 */
  status(live: boolean, message?: Text): void
}

type Line = {
  source: string
  stop: (() => void) | null
  /** 备用的时限。 */
  expiry: () => void
  closed: boolean
  pending: (() => void)[]
  joining: boolean
}

export function subscribeWithFailover(options: {
  /** 现在能用的来源，按固定顺序。 */
  order: () => readonly string[]
  book: HealthBook
  /** 真实时间（不是回放的时钟）：停用多久是对上游说的。 */
  clock: ServiceClock
  /** 订上一家；这家没有这项能力就抛。 */
  open: (source: string, sink: Sink) => () => void
  /** 换过去之前的口径核对；不给就是不用核对。 */
  admit?: (source: string) => Promise<boolean>
  onStatus?: (live: boolean, message?: Text) => void
}): () => void {
  const { order, book, clock, open, admit, onStatus } = options
  // 角色在回调里改：写成断言，免得类型检查以为一直是空的。
  let active = null as Line | null
  let standby = null as Line | null
  let lost: { message?: Text } | null = null
  /** 这个订阅上给不了的（口径对不上、一直不出声）到什么时候：只是这几只品种的事，不停用整家。 */
  const refused = new Map<string, number>()
  let reported = false
  let stopped = false

  const close = (line: Line | null) => {
    if (!line || line.closed) return
    line.closed = true
    line.expiry()
    line.stop?.()
    if (line === standby) standby = null
  }
  const report = () => {
    if (!lost || reported) return
    reported = true
    onStatus?.(false, lost.message)
  }

  /** 订上一家。先登记角色再订：订的同时就可能来数据或报断开。 */
  function connect(source: string, role: 'active' | 'standby') {
    const line: Line = { source, stop: null, expiry: () => {}, closed: false, pending: [], joining: false }
    if (role === 'active') active = line
    else {
      standby = line
      line.expiry = clock.every(JOIN_MS, () => refuse(line))
    }
    const stop = open(source, {
      data(deliver) {
        if (stopped || line.closed) return
        if (line === active) {
          book.ok(source, clock.now())
          deliver()
        } else {
          line.pending.push(deliver)
          void join(line)
        }
      },
      status(live, message) {
        if (stopped || line.closed) return
        if (line === active) activeStatus(line, live, message)
        else if (!live && message !== undefined) drop(line)
      },
    })
    // 订的途中就收掉了的（马上报断开）：订完再停。
    if (line.closed) stop()
    else line.stop = stop
  }

  /** 备用的这家不行：停用它；在用的也断着就接着找下一家。 */
  function drop(line: Line) {
    book.trip(line.source, clock.now())
    close(line)
    if (lost) next()
  }

  /** 备用的这家在这个订阅上给不了：放一段时间不试它，别的订阅照用。 */
  function refuse(line: Line) {
    if (line !== standby) return
    refused.set(line.source, clock.now() + COOL_MAX_MS)
    close(line)
    if (lost) next()
  }

  const usable = (source: string) =>
    book.of(source).downUntil <= clock.now() && (refused.get(source) ?? 0) <= clock.now()

  function activeStatus(line: Line, live: boolean, message?: Text) {
    if (live) {
      book.ok(line.source, clock.now())
      lost = null
      reported = false
      close(standby)
      onStatus?.(true)
      return
    }
    if (message === undefined) {
      onStatus?.(false)
      return
    }
    book.trip(line.source, clock.now())
    lost = { message }
    reported = false
    if (!standby) next()
  }

  /** 在用的断了：订下一家没停用的；没有就报断开。 */
  function next() {
    for (const source of order()) {
      if (source === active?.source || !usable(source)) continue
      if (tryStandby(source)) return
    }
    report()
  }

  function tryStandby(source: string): boolean {
    try {
      connect(source, 'standby')
      return true
    } catch {
      close(standby)
      book.trip(source, clock.now())
      return false
    }
  }

  async function join(line: Line) {
    if (line.joining) return
    line.joining = true
    const fine = admit ? await admit(line.source).catch(() => false) : true
    if (stopped || line !== standby) return
    if (!fine) return refuse(line)
    line.expiry()
    const old = active
    active = line
    standby = null
    close(old)
    book.ok(line.source, clock.now())
    lost = null
    if (reported) onStatus?.(true)
    reported = false
    for (const deliver of line.pending.splice(0)) deliver()
  }

  let first: unknown
  for (const source of book.plan(order(), clock.now())) {
    try {
      connect(source, 'active')
      break
    } catch (error) {
      active = null
      book.trip(source, clock.now())
      first ??= error
    }
  }
  if (!active) throw first
  const stopCheck =
    order().length > 1
      ? clock.every(RETURN_CHECK_MS, () => {
          if (standby || !active) return
          if (lost) return next()
          const list = order()
          const better = list.slice(0, Math.max(0, list.indexOf(active.source))).find(usable)
          if (better) tryStandby(better)
        })
      : () => {}
  return () => {
    stopped = true
    stopCheck()
    close(active)
    close(standby)
  }
}
