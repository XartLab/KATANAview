// SPDX-License-Identifier: AGPL-3.0-only
import type { MarkSource } from './margin.ts'

// 模拟盘判强平用的价（#3260、决策记录 0026）。跟界面显示、撮合用的价是两回事，那边不看这里。规则只有这几条：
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

type Row = {
  exchange: string
  kind: MarkSource
  up: Partial<Record<MarkSource, boolean>>
  /** 清空的时刻。 */
  since: number
  reconnected: boolean
  price: { newest: number; held: (JudgedPrice & { heardAt: number }) | null }
}

/** now 是单调时钟（毫秒）。settleMs 只给测试改。 */
export function createJudgePrices(now: () => number, settleMs = SETTLE_MS) {
  const rows = new Map<string, Row>()
  const initial = (newest = -Infinity): Row['price'] => ({ newest, held: null })
  const listeners = new Set<(instrument: string) => void>()
  const restart = (row: Row, reconnected: boolean) => {
    row.since = now()
    row.reconnected = reconnected
    row.price.held = null
  }
  const clear = (exchange: string) => {
    for (const row of rows.values()) if (row.exchange === exchange) restart(row, true)
  }
  const accept = (instrument: string, kind: MarkSource, price: number, at: number): boolean => {
    const row = rows.get(instrument)
    if (row?.kind !== kind) return false
    const seen = row.price
    if (at < seen.newest) return false
    // 同一毫秒可以有几笔成交；标记价同一时间再来一遍是同一条
    if (at === seen.newest && (kind === 'mark' || !seen.held)) return false
    seen.newest = at
    if (now() - row.since < settleMs) return false
    seen.held = { price, source: kind, gap: row.reconnected && !seen.held, heardAt: now() }
    return true
  }
  return {
    // 场所重新启动时数据源仍然连着，保留连接的就绪时刻。
    reset() {
      for (const row of rows.values()) row.price = initial()
    },
    /** 开始收一个品种的行情。 */
    open(instrument: string, exchange: string, kind: MarkSource) {
      const old = rows.get(instrument)
      if (old && old.exchange !== exchange) clear(exchange)
      const price = initial(old?.exchange === exchange ? old.price.newest : undefined)
      rows.set(instrument, { exchange, kind, up: {}, since: now(), reconnected: false, price })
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
      if (accept(instrument, 'mark', price, at)) for (const listener of listeners) listener(instrument)
    },
    /** 一笔成交轮到撮合了：撮合这一笔的地方自己接着判，不另外通知。 */
    traded(instrument: string, price: number, at: number) {
      accept(instrument, 'last', price, at)
    },
    /** 现在能拿来判的价；没有是 null。 */
    price(instrument: string): JudgedPrice | null {
      const row = rows.get(instrument)
      const held = row?.price.held
      if (!held || row.up[row.kind] === false || now() - held.heardAt > MAX_AGE_MS) return null
      return held
    },
    onMark(listener: (instrument: string) => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

export type JudgePrices = ReturnType<typeof createJudgePrices>
