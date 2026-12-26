// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeArchivePort } from '../../warehouse/trade-archive.ts'
import type { TradeRow } from '../../warehouse/trade-frames.ts'
import { OKX_SOURCE_ID, type OkxMeta } from './mapping.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxTrade } from './types.ts'

// 逐笔存档的 OKX 口（#1786）：实时走公开的 trades 频道（与图表共用同一路订阅），往回补走 history-trades 按成交号翻页。都是公开接口，不要 Key。
// 频道一条可能合了几笔（count，tradeId 是最后一笔的号），REST 一笔一条；依据见 warehouse/trade-frames.ts 开头的实测。

const HISTORY_TRADES_PAGE = 100

/** 十进制字符串按 places 位小数放大成整数：先放大再取整，8 位以内的价格与数量在双精度里都精确。 */
const scaled = (text: string, places: number) => Math.round(Number(text) * 10 ** places)

const decimalsOf = (value: number): number => {
  for (let places = 0; places < 9; places++)
    if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-9) return places
  return 9
}

/** 一条成交 → 存档的一行；字段不全或方向不明的不要（号会空出来，由历史接口再给一次）。 */
export function toTradeRow(raw: OkxTrade, meta: OkxMeta, decimals: number): TradeRow | null {
  const id = Number(raw.tradeId)
  const time = Number(raw.ts)
  const price = scaled(raw.px, 9)
  const size = Math.round(Number(raw.sz) * meta.ctVal * 10 ** decimals)
  const count = raw.count === undefined || raw.count === '' ? 1 : Number(raw.count)
  if (![id, time, price, size, count].every(Number.isSafeInteger) || id <= 0 || count < 1 || price <= 0) return null
  if (raw.side !== 'buy' && raw.side !== 'sell') return null
  return { id, count, time, price, size, side: raw.side }
}

export function createOkxTradePort(options: {
  rest: OkxRest
  stream: OkxStream
  metaFor(ref: string): Promise<OkxMeta>
}): TradeArchivePort {
  const { rest, stream } = options
  const metas = new Map<string, OkxMeta>()
  const rowsOf = (list: readonly unknown[], meta: OkxMeta, decimals: number) =>
    list.flatMap((raw) => toTradeRow(raw as OkxTrade, meta, decimals) ?? []).sort((a, b) => a.id - b.id)
  let up = false
  const listeners = new Set<(up: boolean) => void>()
  // 在连上之前就听着：第一次连上也要知道。
  const stop = stream.onLink((state) => {
    up = state === 'up'
    for (const listener of listeners) listener(up)
  })

  return {
    source: OKX_SOURCE_ID,
    pageRows: HISTORY_TRADES_PAGE,
    async describe(ref) {
      const meta = await options.metaFor(ref)
      // 反向合约的基础币数量是除出来的，没有固定的步长，存不成整数；现货没有实测过成交号，先不录。
      if (meta.product !== 'perp' || meta.inverse) throw new Error(`只能录正向的永续合约：${ref}`)
      metas.set(ref, meta)
      return { decimals: decimalsOf(Number(((meta.lotSz ?? 1) * meta.ctVal).toPrecision(12))) }
    },
    subscribe(ref, decimals, on) {
      const meta = metas.get(ref)!
      return stream.subscribe({ channel: 'trades', instId: meta.instId }, (push) => {
        if (push.kind === 'data') on(rowsOf(push.data, meta, decimals))
      })
    },
    onLink(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) stop()
      }
    },
    linkUp: () => up,
    async page(ref, decimals, before) {
      const meta = metas.get(ref)!
      const list = await rest.historyTrades({
        instId: meta.instId,
        by: 'id',
        after: String(before),
        limit: HISTORY_TRADES_PAGE,
      })
      return rowsOf(list, meta, decimals)
    },
  }
}
