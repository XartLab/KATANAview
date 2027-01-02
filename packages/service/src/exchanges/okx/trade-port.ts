// SPDX-License-Identifier: AGPL-3.0-only
import { messageText, type Message } from '@katanaview/market/wire/message'
import type { TradeArchivePort } from '../../warehouse/trade-archive.ts'
import type { TradeRow } from '../../warehouse/trade-frames.ts'
import { OKX_SOURCE_ID, type OkxMeta } from './mapping.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxTrade } from './types.ts'

// 逐笔存档的 OKX 口（#1786）：实时走公开的 trades 频道（与图表共用同一路订阅），往回补走 history-trades 按成交号翻页。都是公开接口，不要 Key。
// 频道一条可能合了几笔（count，tradeId 是最后一笔的号），REST 一笔一条；依据见 warehouse/trade-frames.ts 开头的实测。

const HISTORY_TRADES_PAGE = 100

/**
 * 价格按 DBN 的 1e-9 定点存（warehouse/trade-frames.ts），小数位更多的存不准。2026-12-26 查 OKX 全部 558 个正向永续，只有两个超过：
 * PEPE（1e-10）、SATS（1e-12）；这样的不录，不存近似值。
 */
const PRICE_PLACES = 9
export const TOO_FINE: Message = /*i18n*/ {
  id: 'service.okx.tradePriceTooFine',
  message: '价格的小数位多于 {places} 位，存下来会不准，录不了',
  values: { places: PRICE_PLACES },
}
export const NOT_LINEAR: Message = /*i18n*/ { id: 'service.okx.tradeNotLinear', message: '只能录正向的永续合约' }

const placesOf = (text: string): number => text.split('.')[1]?.replace(/0+$/, '').length ?? 0

const decimalsOf = (value: number): number => {
  for (let places = 0; places < 9; places++)
    if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-9) return places
  return 9
}

/** 一条成交 → 存档的一行；字段不全或方向不明的不要（号会空出来，由历史接口再给一次）。价格存不准的抛错。 */
export function toTradeRow(raw: OkxTrade, meta: OkxMeta, decimals: number): TradeRow | null {
  const id = Number(raw.tradeId)
  const time = Number(raw.ts)
  if (placesOf(raw.px) > PRICE_PLACES) throw new Error(messageText(TOO_FINE))
  const price = Math.round(Number(raw.px) * 1e9)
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
      if (meta.product !== 'perp' || meta.inverse) return { refused: NOT_LINEAR }
      if ((meta.priceDecimals ?? 0) > PRICE_PLACES) return { refused: TOO_FINE }
      metas.set(ref, meta)
      return { decimals: decimalsOf(Number(((meta.lotSz ?? 1) * meta.ctVal).toPrecision(12))) }
    },
    subscribe(ref, decimals, on) {
      const meta = metas.get(ref)!
      return stream.subscribe({ channel: 'trades', instId: meta.instId }, (push) => {
        if (push.kind !== 'data') return
        let rows: TradeRow[]
        try {
          rows = rowsOf(push.data, meta, decimals)
        } catch {
          // 录着的时候 OKX 把价位调得更细了：这批不收，空出来的号由往回补去取，那边会把原因报到界面上。
          return
        }
        on(rows)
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
