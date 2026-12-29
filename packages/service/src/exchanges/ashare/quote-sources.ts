// SPDX-License-Identifier: AGPL-3.0-only
// 实时行情与五档的两家公开来源：腾讯在前，新浪备用，自动换（failover.ts 是核心，这里是接线）。
// - 腾讯这一次没取到，同一轮马上问新浪；连着没取到就停用一段，到点再试，好了换回。
// - 腾讯有应答、但价格时刻停住了（盘中超过 STALE_MS 没往前走，或一只都没给）：问一次新浪，新浪确实更新才算腾讯坏了。
//   冷门票本来就可能几分钟没成交，两家时刻一样旧就不换；这种比对一分钟最多一次，不多打请求。
// - 换家前核对：同一天的昨收跟换之前给出去的不一样，这只票这一轮不给（宁可没有，不让涨跌幅跳）。
// 新浪行情字段（hq.sinajs.cn/list=sh600519，GBK）：0 名称、1 今开、2 昨收、3 现价、8 量（股）、9 额（元）、10–19 买一到买五（量、价）、
//   20–29 卖一到卖五（量、价）、30 日期、31 时刻。没有涨跌停价：当天腾讯给过就接着用，没有时界面回到规则表算（同腾讯给空时，见 quotes.ts）。
//   2026-12-30 与腾讯逐只核对过价、昨收、额、五档（主板、创业板、科创板、北交所、ETF、指数）。

import { decodeGbk, malformed, type Provider } from '../http.ts'
import { stampTime } from './depth.ts'
import { createHealthBook, PATIENCE_MS, samePrice, type Choice } from './failover.ts'
import { tradingFlow } from './periods.ts'
import { tencentSymbol, type AshareSymbol } from './symbols.ts'
import type { Tencent, TencentDepth, TencentQuote } from './tencent.ts'

/** 两家都给得出的那几项。 */
export type BoardQuote = Pick<
  TencentQuote,
  'last' | 'changePercent' | 'quoteVolume' | 'limitUp' | 'limitDown' | 'halted' | 'stamp'
> & { prevClose: number }

/** 连续竞价时价格时刻落后多少就去问另一家：同停用一次的时长（failover.ts 的 COOL_MS）。 */
const STALE_MS = 60_000

type SinaRow = { quote: BoardQuote; depth: TencentDepth }

export function parseSinaQuotes(text: string): Map<string, SinaRow> {
  const rows = new Map<string, SinaRow>()
  for (const match of text.matchAll(/hq_str_([a-z]{2}\d{6})="([^"]*)"/g)) {
    // 不认识的代码回空串。
    if (match[2] === '') continue
    const fields = match[2]!.split(',')
    const number = (index: number) => Number(fields[index])
    const prevClose = number(2)
    const stamp = `${fields[30]}${fields[31]}`.replaceAll(/[-:]/g, '')
    if (fields.length < 32 || !(prevClose > 0) || !Number.isFinite(number(3)) || !/^\d{14}$/.test(stamp))
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 错误原文和日志拼进 Error / 失败原因，不进界面的翻译
      throw malformed('新浪行情')
    // 还没成交时现价是 0：同腾讯，按昨收给，涨跌幅 0。
    const last = number(3) > 0 ? number(3) : prevClose
    const halted = stamp.slice(8, 12) >= '0930' && number(1) === 0 && number(8) === 0
    const side = (from: number) =>
      [0, 1, 2, 3, 4]
        .map((level) => ({ qty: number(from + level * 2), price: number(from + level * 2 + 1) }))
        .filter(({ qty, price }) => qty > 0 && price > 0)
    rows.set(match[1]!, {
      quote: {
        last,
        prevClose,
        changePercent: Math.round((last / prevClose - 1) * 10_000) / 100,
        quoteVolume: number(9),
        limitUp: null,
        limitDown: null,
        stamp,
        ...(halted ? { halted: true } : {}),
      },
      depth: { last, prevClose, stamp, halted, bids: side(10), asks: side(20) },
    })
  }
  return rows
}

export type QuoteSourceId = 'tencent' | 'sina'
const ORDER: readonly QuoteSourceId[] = ['tencent', 'sina']

export type QuoteSources = {
  quotes(symbols: readonly AshareSymbol[], signal?: AbortSignal): Promise<ReadonlyMap<string, BoardQuote>>
  depth(symbols: readonly AshareSymbol[], signal?: AbortSignal): Promise<ReadonlyMap<string, TencentDepth>>
  /** 现在用哪家、为什么。 */
  using(): Choice
}

export function createQuoteSources(options: {
  tencent: Pick<Tencent, 'quotes' | 'depth'>
  sina: Provider
  sinaUrl: string
  sinaHeaders: Record<string, string>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}): QuoteSources {
  const { tencent, sina } = options
  const now = options.now ?? Date.now
  const book = createHealthBook((source, until) =>
    options.log?.(`A 股实时行情：${source} 停用到 ${new Date(until).toISOString()}，先用另一家`),
  )
  /** 给出去过的昨收：品种 → 哪天、多少、哪家给的。 */
  const given = new Map<string, { date: string; prevClose: number; source: QuoteSourceId }>()
  /** 腾讯给过的涨跌停价：新浪没有这两项，同一天的接着用（一天里不变），打板核对不至于没有涨停价。 */
  const limits = new Map<string, Pick<BoardQuote, 'limitUp' | 'limitDown'> & { date: string }>()
  let comparedAt = -Infinity

  const askSina = (symbols: readonly AshareSymbol[], signal?: AbortSignal) =>
    sina.request(options.sinaUrl + symbols.map(tencentSymbol).join(','), (body) => parseSinaQuotes(decodeGbk(body)), {
      signal,
      headers: options.sinaHeaders,
      timeoutMs: PATIENCE_MS,
    })

  const newest = (rows: ReadonlyMap<string, { stamp: string }>) =>
    [...rows.values()].reduce((latest, row) => Math.max(latest, stampTime(row.stamp)), -Infinity)

  function verified<T extends { stamp: string; prevClose: number }>(
    source: QuoteSourceId,
    rows: ReadonlyMap<string, T>,
  ) {
    const out = new Map<string, T>()
    for (const [key, row] of rows) {
      const date = row.stamp.slice(0, 8)
      const before = given.get(key)
      if (before && before.source !== source && before.date === date && !samePrice(before.prevClose, row.prevClose)) {
        options.log?.(`A 股实时行情：${key} 的昨收两家对不上（${before.prevClose} / ${row.prevClose}），这一轮不给`)
        continue
      }
      given.set(key, { date, prevClose: row.prevClose, source })
      out.set(key, row)
    }
    return out
  }

  async function ask<T extends { stamp: string; prevClose: number }>(
    sources: Record<QuoteSourceId, () => Promise<ReadonlyMap<string, T>>>,
    signal?: AbortSignal,
  ): Promise<ReadonlyMap<string, T>> {
    let first: unknown
    for (const source of book.plan(ORDER, now()) as QuoteSourceId[]) {
      let rows: ReadonlyMap<string, T>
      try {
        rows = await sources[source]()
      } catch (error) {
        if (signal?.aborted) throw error
        book.fail(source, now())
        first ??= error
        continue
      }
      const at = now()
      const other = ORDER.find((item) => item !== source)!
      if (
        tradingFlow(at) &&
        at - newest(rows) > STALE_MS &&
        at - comparedAt > STALE_MS &&
        book.of(other).downUntil <= at
      ) {
        comparedAt = at
        const fresher = await sources[other]().catch(() => null)
        signal?.throwIfAborted()
        if (fresher && newest(fresher) - newest(rows) > STALE_MS) {
          book.trip(source, at)
          book.ok(other, at)
          return verified(other, fresher)
        }
      }
      book.ok(source, at)
      return verified(source, rows)
    }
    throw first
  }

  return {
    quotes: (symbols, signal) =>
      ask<BoardQuote>(
        {
          tencent: async () => {
            const rows = await tencent.quotes(symbols, signal, PATIENCE_MS)
            for (const [key, { limitUp, limitDown, stamp }] of rows)
              if (limitUp && limitDown) limits.set(key, { limitUp, limitDown, date: stamp.slice(0, 8) })
            return rows
          },
          sina: async () =>
            new Map(
              [...(await askSina(symbols, signal))].map(([key, { quote }]) => {
                const known = limits.get(key)
                return known?.date === quote.stamp.slice(0, 8)
                  ? [key, { ...quote, limitUp: known.limitUp, limitDown: known.limitDown }]
                  : [key, quote]
              }),
            ),
        },
        signal,
      ),
    depth: (symbols, signal) =>
      ask<TencentDepth>(
        {
          tencent: () => tencent.depth(symbols, signal, PATIENCE_MS),
          sina: async () => new Map([...(await askSina(symbols, signal))].map(([key, row]) => [key, row.depth])),
        },
        signal,
      ),
    using: () => book.choose(ORDER, now()),
  }
}
