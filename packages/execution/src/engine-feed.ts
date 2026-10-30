// SPDX-License-Identifier: AGPL-3.0-only
import { dec, type Order, type Trade } from '@katanaview/ledger'

// 引擎下的单，状态一变、一有成交就推一帧给引擎（#1493，ADR 0042 第 1 条）：order.update（订单状态）、order.fill（一笔成交）。
// 纯逻辑：数据由网关的 engineBook() 从台账取，没有自己的存储。上一次推到哪里记在内存里，每次 scan() 只推新出现的变化；
// 帧按发出的次序留在一个有上限的日志里，引擎重连发 order.resume 时按 ts 补发。ts 是发出时的墙钟毫秒，严格递增（同一毫秒里的下一帧加一）。
// 服务重启后内存清空：第一次 scan 把现有的引擎单各推一次当前状态和全部成交，引擎按 trade_id 去重（连接内同一笔成交只推一次）。
// 形状与 @katanaview/market/wire 的 engine-orders.ts 一致（那边有 schema）；本包不依赖线上约定，所以类型在这里单列。

// 帧名跟台账的改委托动作 order.update 同名（single-entrance.test.ts 查那个动作只有网关发）：这里是桥上的帧，不是台账动作，用常量写，免得被那条检查当成动作。
const UPDATE_FRAME = 'order.update' as const
const FILL_FRAME = 'order.fill' as const

export type EngineFeedUpdate = {
  type: typeof UPDATE_FRAME
  client_order_id: string
  venue_order_id: string
  status: 'ACCEPTED' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED' | 'EXPIRED'
  filled_qty: string
  avg_px: string | null
  ts: number
}

export type EngineFeedFill = {
  type: typeof FILL_FRAME
  client_order_id: string
  venue_order_id: string
  trade_id: string
  last_qty: string
  last_px: string
  fee: string
  fee_currency: string | null
  liquidity: 'maker' | 'taker' | 'none'
  ts: number
}

export type EngineFeedItem = EngineFeedUpdate | EngineFeedFill

export type EngineBookEntry = { order: Order; instance: string; fills: Trade[] }

const STATUS: Record<Order['state'], EngineFeedUpdate['status']> = {
  working: 'ACCEPTED',
  partial: 'PARTIALLY_FILLED',
  filled: 'FILLED',
  canceled: 'CANCELED',
  rejected: 'REJECTED',
  expired: 'EXPIRED',
}

/** 日志留多少帧：引擎断线再久，也只补这么多；更早的丢了就丢了（引擎自己的订单状态以重连后的 order.update 为准）。 */
export const ENGINE_FEED_LOG = 2000

export type EngineFeed = {
  /** 读一遍台账，把新的变化推出去。 */
  scan(): void
  watch(listener: (items: EngineFeedItem[]) => void): () => void
  backlog(since: number): EngineFeedItem[]
}

export function createEngineFeed(options: { book: () => EngineBookEntry[]; now: () => number }): EngineFeed {
  const listeners = new Set<(items: EngineFeedItem[]) => void>()
  const log: EngineFeedItem[] = []
  const pushed = new Map<string, string>()
  const seenFills = new Set<string>()
  let lastTs = 0

  const stamp = () => {
    lastTs = Math.max(options.now(), lastTs + 1)
    return lastTs
  }

  const feeOf = (trade: Trade): { fee: string; currency: string | null } => {
    const currency = trade.fees[0]?.currency ?? null
    // 同一币种的相加；币种不同的（少见）不混算，只算第一个币种的
    let sum = dec('0')
    for (const fee of trade.fees) if (fee.currency === currency) sum = sum.plus(dec(fee.amount))
    return { fee: sum.toFixed(), currency }
  }

  return {
    scan() {
      if (listeners.size === 0) return
      const items: EngineFeedItem[] = []
      for (const { order, fills } of options.book()) {
        const venueOrderId = order.id
        const clientOrderId = order.clientId as string
        // 先成交、后状态：引擎收到成交帧时订单还没到终态，状态帧最后到
        for (const trade of fills) {
          if (seenFills.has(trade.id)) continue
          seenFills.add(trade.id)
          const { fee, currency } = feeOf(trade)
          items.push({
            type: FILL_FRAME,
            client_order_id: clientOrderId,
            venue_order_id: venueOrderId,
            trade_id: trade.id,
            last_qty: trade.qty,
            last_px: trade.price,
            fee,
            fee_currency: currency,
            liquidity: trade.liquidity ?? 'none',
            ts: stamp(),
          })
        }
        const key = `${order.state}|${order.filledQty}|${order.avgPrice ?? ''}`
        if (pushed.get(order.id) === key) continue
        pushed.set(order.id, key)
        items.push({
          type: UPDATE_FRAME,
          client_order_id: clientOrderId,
          venue_order_id: venueOrderId,
          status: STATUS[order.state],
          filled_qty: order.filledQty,
          avg_px: order.avgPrice,
          ts: stamp(),
        })
      }
      if (items.length === 0) return
      log.push(...items)
      if (log.length > ENGINE_FEED_LOG) log.splice(0, log.length - ENGINE_FEED_LOG)
      for (const listener of [...listeners]) listener(items)
    },
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    backlog: (since) => log.filter((item) => item.ts > since),
  }
}
