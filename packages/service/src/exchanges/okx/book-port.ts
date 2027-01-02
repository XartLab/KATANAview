// SPDX-License-Identifier: AGPL-3.0-only
import type { BookArchivePort, BookPortEvent } from '../../warehouse/book-archive.ts'
import type { BookLevelRow } from '../../warehouse/book-frames.ts'
import { createBook, type RawLevel } from './book.ts'
import { BOOK_CHANNEL } from './depth.ts'
import { OKX_SOURCE_ID, type OkxMeta } from './mapping.ts'
import type { OkxStream } from './stream.ts'
import { NOT_LINEAR, TOO_FINE } from './trade-port.ts'
import type { OkxBookData } from './types.ts'

// 盘口存档的 OKX 口（#4040）：复用公开的 books 频道（400 档，不需要 Key）与 book.ts 的序号/校验和检查。
// 断线、序号跳号或校验失败时立刻向存档发出显式 gap 事件并重订整本，绝不静默跳过。

const PRICE_PLACES = 9

const decimalsOf = (value: number): number => {
  for (let places = 0; places < 9; places++)
    if (Math.abs(Math.round(value * 10 ** places) - value * 10 ** places) < 1e-9) return places
  return 9
}

export function toBookLevelRows(
  bids: readonly RawLevel[],
  asks: readonly RawLevel[],
  meta: OkxMeta,
  decimals: number,
  depthLimit?: number,
): BookLevelRow[] {
  const scale = 10 ** decimals
  const out: BookLevelRow[] = []
  const convert = (list: readonly RawLevel[], side: 0 | 1) => {
    const capped = depthLimit ? list.slice(0, depthLimit) : list
    for (const raw of capped) {
      const priceFixed = Math.round(Number(raw.price) * 1e9)
      const sizeScaled = Math.round(Number(raw.size) * meta.ctVal * scale)
      if (!Number.isSafeInteger(priceFixed) || priceFixed <= 0) continue
      if (!Number.isSafeInteger(sizeScaled) || sizeScaled < 0) continue
      out.push({ priceFixed, sizeScaled, side })
    }
  }
  convert(bids, 0)
  convert(asks, 1)
  return out
}

export function createOkxBookPort(options: {
  stream: OkxStream
  metaFor(ref: string): Promise<OkxMeta>
  now?: () => number
}): BookArchivePort {
  const { stream } = options
  const now = options.now ?? (() => Date.now())
  const metas = new Map<string, OkxMeta>()

  return {
    source: OKX_SOURCE_ID,
    async describe(ref) {
      const meta = await options.metaFor(ref)
      if (meta.product !== 'perp' || meta.inverse) return { refused: NOT_LINEAR }
      if ((meta.priceDecimals ?? 0) > PRICE_PLACES) return { refused: TOO_FINE }
      metas.set(ref, meta)
      return { decimals: decimalsOf(Number(((meta.lotSz ?? 1) * meta.ctVal).toPrecision(12))) }
    },
    subscribe(ref, decimals, depthLimit, onEvent: (ev: BookPortEvent) => void) {
      const meta = metas.get(ref)!
      const topic = { channel: BOOK_CHANNEL, instId: meta.instId }
      const book = createBook()
      let awaiting = true
      let hadBook = false
      let stopped = false

      const joining = stream.subscribers(topic) > 0
      const stopStream = stream.subscribe(topic, (push) => {
        if (stopped || push.kind !== 'data') return
        if (awaiting && push.action !== 'snapshot') return
        for (const item of push.data) {
          const data = item as OkxBookData
          const result = book.apply(push.action, data)
          if (!result.ok) {
            book.reset()
            awaiting = true
            if (hadBook) {
              const reason = result.reason === 'checksum' ? 'checksum' : 'seq_gap'
              onEvent({ kind: 'gap', time: now(), reason })
            }
            stream.resubscribe(topic)
            return
          }
          const time = Number.isFinite(result.time) ? result.time : now()
          const seq = typeof data.seqId === 'number' && Number.isSafeInteger(data.seqId) ? data.seqId : -1
          if (push.action === 'snapshot') {
            awaiting = false
            hadBook = true
            const whole = book.levels()
            onEvent({
              kind: 'book',
              time,
              seq,
              snapshot: true,
              levels: toBookLevelRows(whole.bids, whole.asks, meta, decimals, depthLimit),
            })
          } else if (result.changed.bids.length > 0 || result.changed.asks.length > 0) {
            onEvent({
              kind: 'book',
              time,
              seq,
              snapshot: false,
              levels: toBookLevelRows(result.changed.bids, result.changed.asks, meta, decimals),
            })
          }
        }
      })

      if (joining) stream.resubscribe(topic)

      const stopLink = stream.onLink((state) => {
        if (stopped) return
        if (state === 'down') {
          book.reset()
          awaiting = true
          if (hadBook) onEvent({ kind: 'gap', time: now(), reason: 'disconnect' })
        }
      })

      return () => {
        stopped = true
        stopLink()
        stopStream()
      }
    },
  }
}
