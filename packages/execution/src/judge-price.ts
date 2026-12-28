// SPDX-License-Identifier: AGPL-3.0-only
import type { MarkSource } from './margin.ts'

// 模拟盘展示和撮合按各路交易所时间过滤。强平和独立标记价触发要等重连稳定（#3260、决策记录 0026）：
// - 只看来源指定的那一种价（标记价，或没有标记价的来源看成交价），没指定的来源不判；
// - 服务启动、换来源、任何一路行情断线重连，这家交易所所有品种的判断价一起清空，等满 SETTLE_MS；这段时间里到的不判；
// - 等满以后新到的、服务器时间不倒退的第一个价起才判；那一路还断着、超过 MAX_AGE_MS 没更新的不判。
// 计时用单调时钟，不看本机几点，也不跟交易所校时。

/** 重连时补发的旧快照都在这段时间里到（两家交易所的快照都随订阅马上推来），等过去就不会拿它们判。 */
export const SETTLE_MS = 5000
/** 标记价 3 秒来一条；一分钟没有新的，手上这个就不当现在的。 */
export const MAX_AGE_MS = 60_000

/** gap：重连以后的第一个价，越线写明是断线期间越过的。 */
export type JudgedPrice = { price: number; source: MarkSource; gap: boolean }

/** 同一品种的成交可能等盘口配对，两路各自判旧，重连时保留。 */
export class MarketTime {
  #tradeAt = -Infinity
  #markAt = -Infinity
  #markReceivedAt: number | undefined
  #markPrice: number | undefined

  trade(at: number): boolean {
    if (at < this.#tradeAt) return false
    this.#tradeAt = at
    return true
  }

  mark(at: number, receivedAt: number | undefined, price: number): boolean {
    if (at < this.#markAt) return false
    // 币安更新其他报价字段时也会重推整份快照，不能把等待期内的原标记当成新的一条。
    if (at === this.#markAt && receivedAt === this.#markReceivedAt && price === this.#markPrice) return false
    this.#markAt = at
    this.#markReceivedAt = receivedAt
    this.#markPrice = price
    return true
  }
}

type Row = {
  exchange: string
  kind: MarkSource
  up: Partial<Record<MarkSource, boolean>>
  /** 清空的时刻。 */
  since: number
  reconnected: boolean
  time: MarketTime
  held: (JudgedPrice & { heardAt: number }) | null
}

/** now 是单调时钟（毫秒）。settleMs 只给测试改。 */
export function createJudgePrices(now: () => number, settleMs = SETTLE_MS) {
  const rows = new Map<string, Row>()
  const listeners = new Set<(instrument: string, price: number, time: number) => void>()
  const restart = (row: Row, reconnected: boolean) => Object.assign(row, { since: now(), held: null, reconnected })
  const clear = (exchange: string) => {
    for (const row of rows.values()) if (row.exchange === exchange) restart(row, true)
  }
  const accept = (instrument: string, kind: MarkSource, price: number): boolean => {
    const row = rows.get(instrument)
    if (row?.kind !== kind || row.up[kind] === false || now() - row.since < settleMs) return false
    row.held = { price, source: kind, gap: row.reconnected && !row.held, heardAt: now() }
    return true
  }
  return {
    /** 返回接收行情时用的时间线。展示和撮合只消费通过检查的行情。 */
    open(instrument: string, exchange: string, kind: MarkSource) {
      const old = rows.get(instrument)
      if (old && old.exchange !== exchange) clear(exchange)
      const time = old?.exchange === exchange ? old.time : new MarketTime()
      rows.set(instrument, { exchange, kind, up: {}, since: now(), reconnected: false, time, held: null })
      return time
    },
    /** 有配置的品种已在服务入口分路过滤，等待期内也保留来源。 */
    source(instrument: string) {
      return rows.get(instrument)?.kind
    },
    /** 这个品种的一路行情（标记价那一路、成交那一路）通了或断了。 */
    link(instrument: string, stream: MarkSource, up: boolean) {
      const row = rows.get(instrument)
      if (!row) return
      const was = row.up[stream]
      row.up[stream] = up
      if (up && was === false) clear(row.exchange)
      // 刚订上，第一次连通
      else if (up && was === undefined) restart(row, row.reconnected)
    },
    /** 来了一条标记价。 */
    marked(instrument: string, price: number, at: number) {
      if (accept(instrument, 'mark', price)) for (const listener of listeners) listener(instrument, price, at)
    },
    /** 一笔成交轮到撮合了：撮合这一笔的地方自己接着判，不另外通知。 */
    traded(instrument: string, price: number) {
      accept(instrument, 'last', price)
    },
    /** 现在能拿来判的价；没有是 null。 */
    price(instrument: string): JudgedPrice | null {
      const row = rows.get(instrument)
      if (!row?.held || row.up[row.kind] === false || now() - row.held.heardAt > MAX_AGE_MS) return null
      return row.held
    },
    onMark(listener: (instrument: string, price: number, time: number) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export type JudgePrices = ReturnType<typeof createJudgePrices>
