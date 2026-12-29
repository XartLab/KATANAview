// SPDX-License-Identifier: AGPL-3.0-only
// TDXCLI 0.4.0，2026-12-26 实测 /securities、/quote、/allquotes。ts 是采集时间。
import { z } from 'zod'
import { CN_SNAPSHOT } from '@katanaview/market/wire/cn/market'
import { pollDepth } from '../ashare/depth.ts'
import { pollQuotes } from '../ashare/quotes.ts'
import { parseRef, refOf, toInstrument } from '../ashare/symbols.ts'
import type { AshareProvider } from '../ashare/routing.ts'
import { QUOTE_BATCH } from '../ashare/tencent.ts'
import { createProvider } from '../http.ts'

const venues = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' } as const
const security = z.object({
  code: z.string().regex(/^\d{6}$/),
  market: z.enum(['SH', 'SZ', 'BJ']),
  name: z.string().trim().min(1),
})
const price = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .transform(Number),
  ])
  .pipe(z.number().nonnegative())
// TDXCLI 给手，含科创板。688096 的 90947 手、5.25 元与成交额 49224064 元核对。
const shares = (lots: number) => lots * 100
const levels = z
  .array(z.object({ price, volume: z.number().nonnegative() }))
  .transform((rows) =>
    rows.filter((row) => row.price > 0 && row.volume > 0).map((row) => ({ price: row.price, qty: shares(row.volume) })),
  )
const quote = security.extend({
  price: price.pipe(z.number().positive()),
  prevClose: price.pipe(z.number().positive()),
  changePct: z.number(),
  amount: price,
  volume: z.number().nonnegative(),
  ts: z.number().positive(),
  bids: levels,
  asks: levels,
  suspended_hint: z.boolean(),
})
const envelope = z.object({
  ok: z.literal(true),
  schema: z.string(),
  items: z.array(z.unknown()),
  partial: z.boolean(),
  freshness: z.string(),
})
const symbolOf = (row: z.infer<typeof security>) => ({ venue: venues[row.market], code: row.code })

export function createTdxcli(
  url: string,
  options: Parameters<typeof pollQuotes>[0] & { fetch?: typeof fetch } = {},
): AshareProvider {
  const endpoint = new URL(url)
  if (
    endpoint.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname) ||
    endpoint.username ||
    endpoint.password
  )
    throw new Error('TDXCLI 只允许本机 HTTP 地址')
  const now = options.now ?? Date.now
  const http = createProvider({
    name: 'TDXCLI',
    now,
    gapMs: 0,
    fetch: (input, init) => (options.fetch ?? fetch)(input, { ...init, redirect: 'error' }),
  })
  function read(path: string, schema: string, signal?: AbortSignal) {
    return http.request(
      endpoint.origin + path,
      (bytes) => {
        const data = envelope.parse(JSON.parse(new TextDecoder().decode(bytes)))
        if (data.schema !== schema) throw new Error('TDXCLI 接口版本不符')
        return data
      },
      { signal },
    )
  }
  async function instruments(signal?: AbortSignal) {
    const result = await read('/securities', 'tdx-serve.securities.v1', signal)
    const rows = result.items.flatMap((item) => {
      const parsed = security.safeParse(item)
      if (!parsed.success) return []
      const instrument = toInstrument(symbolOf(parsed.data), parsed.data.name)
      return instrument ? [instrument] : []
    })
    if (!rows.length) throw new Error('TDXCLI 没有证券目录')
    return rows
  }
  async function prices(refs: readonly string[], signal: AbortSignal, all = false) {
    const codes = refs.flatMap((ref) => parseRef(ref)?.code ?? [])
    const data = all
      ? await read('/allquotes', 'tdx-serve.allquotes.v2', signal)
      : await read('/quote?codes=' + codes.join(','), 'tdx-serve.cached-quote.v2', signal)
    const rows = new Map<string, z.infer<typeof quote>>()
    const requested = new Set(refs)
    for (const item of data.items) {
      const key = security.safeParse(item)
      if (!key.success) continue
      const ref = refOf(symbolOf(key.data))
      if (!requested.has(ref)) continue
      const parsed = quote.safeParse(item)
      if (parsed.success) rows.set(ref, parsed.data)
    }
    return { rows, partial: data.partial || data.freshness === 'unknown' }
  }
  async function depthBatch(refs: readonly string[], signal: AbortSignal) {
    const found = new Map<string, z.infer<typeof quote>>()
    for (let i = 0; i < refs.length; i += QUOTE_BATCH) {
      const { rows } = await prices(refs.slice(i, i + QUOTE_BATCH), signal)
      for (const [ref, row] of rows) found.set(ref, row)
    }
    return new Map(
      [...found].map(([ref, row]) => [
        ref,
        {
          time: row.ts,
          last: row.price,
          prevClose: row.prevClose,
          halted: row.suspended_hint,
          bids: row.bids,
          asks: row.asks,
        },
      ]),
    )
  }
  return {
    id: 'tdxcli',
    name: /*i18n*/ { id: 'service.tdxcli.name', message: 'TDXCLI 本机行情快照' },
    provides: ['directory', 'quotes', 'depth5'],
    auto: true,
    open: () => {
      const quotes = pollQuotes(options, async (batch, signal) => {
        const { rows } = await prices(
          batch.map(([ref]) => ref),
          signal,
        )
        return new Map(
          [...rows].map(([ref, row]) => [
            ref,
            {
              last: row.price,
              prevClose: row.prevClose,
              changePercent: row.changePct,
              quoteVolume: row.amount,
              // 采集时刻，不是交易所的：休市时刚采到的也可能是上一交易日的价，所以这个源不声明 exchangeTimed。
              quoteTime: row.ts,
              ...(row.suspended_hint ? { halted: true } : {}),
            },
          ]),
        )
      })
      return {
        directory: async () => ({ instruments: await instruments(), quotes: new Map() }),
        subscribeQuotes: quotes.subscribe,
        // 价没变也每轮推：持仓提醒靠它知道行情还在来。
        watchQuotes: quotes.subscribeEvery,
        subscribeDepth: pollDepth(options, async (refs, signal) => {
          const result = await depthBatch(refs, signal)
          if (!result.size) throw new Error('TDXCLI 缺少所选品种的五档')
          return result
        }),
        depthBatch,
      }
    },
    snapshot: {
      origin: { provider: 'tdxcli', official: false, note: 'TDXCLI cached quotes, timestamped at collection' },
      async load(signal) {
        const stocks = (await instruments(signal)).filter((i) => i.board)
        const data = await prices(
          stocks.map((i) => i.ref),
          signal,
          true,
        )
        let asOf = 0
        const rows = stocks.map((stock) => {
          const row = data.rows.get(stock.ref)
          if (row) asOf = Math.max(asOf, row.ts)
          return {
            symbol: stock.ref,
            name: stock.name ?? null,
            board: stock.board ?? null,
            last: row?.price ?? null,
            changePercent: row?.changePct ?? null,
            amount: row?.amount ?? null,
            volume: row ? shares(row.volume) : null,
            turnoverRate: null,
            volumeRatio: null,
            marketCap: null,
            floatMarketCap: null,
          }
        })
        if (!asOf) throw new Error('TDXCLI 没有可用的 A 股快照')
        const incomplete = data.partial || rows.some((row) => row.last === null)
        return {
          dataset: CN_SNAPSHOT.id,
          asOf,
          availableAt: now(),
          rows,
          source: {
            provider: 'tdxcli',
            fallback: false,
            ...(incomplete
              ? { incomplete: 'TDXCLI cached snapshot is incomplete or has no known trading timestamp' }
              : {}),
          },
        }
      },
    },
  }
}
