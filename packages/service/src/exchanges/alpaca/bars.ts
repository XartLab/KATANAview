// SPDX-License-Identifier: AGPL-3.0-only
// K 线：历史（REST /v2/stocks/bars）和实时（bars 流、dailyBars 流，加成交流拼出走动中的那一根）。
// 历史：sort=desc 加 end 是「不晚于 end 的最近 limit 根」，正是 Datafeed.getBars 要的语义；start 不给 Alpaca 默认当天开头，所以总是给（默认 2016，历史回溯的起点）。
//   一页最多 10000 根，翻页用 next_page_token。feed 用密钥选的（iex 或 sip）；没有订阅时 SIP 的 end 要在 15 分钟以前（market-data-faq），那种情况 Alpaca 回 4xx，原因原样报。
//   复权：一律 adjustment=split（拆股调整，不含分红）。取舍：美股拆股会让原始价格出现断崖（NVDA 一拆十），raw 的长周期图没法看；
//   拆股调整是图表平台的常见默认（TradingView 默认只调拆股、分红另有开关，凭记忆，原页没读，待核对），分红调整改的是历史价格的绝对值，
//   不该悄悄改，所以不做；能力声明里 adjust 是 false，界面不出复权开关（Alpaca 的 all 是调到最新价的口径，只对得上我们的前复权，没有后复权，等要做复权开关再接）。
//   实时的柱是真实成交价，历史的拆股调整到现在为止：一致。拆股当天正在看的图以重连为界，调整系数变了不会自动重取，待核对。
// 实时：Alpaca 的 bars 流只在每个整分后推「刚走完的那一分钟」，没有走动中的柱。图要看到最后一根随成交动，所以订阅 1 分钟线时同时订成交：
//   成交拼出走动中的这一分钟（第一笔当开盘，之后更新高低收和量；I、Z、4、W 这几类条件码的成交只加量（VOLUME_ONLY）），
//   整分后收到官方那一根就以它为准替换。拼出来的与官方的可能有出入（订阅之前这一分钟已有的成交不在里面，开盘价与量偏小），官方一到就对齐。
//   日线用 dailyBars 流（每分钟推一次当日累计），不用成交拼。别的周期由 withResample 从这两个合出来。
// 重连：断开期间错过的柱，连上以后用 REST 从最后一根的开盘时间起补（同一根被替换）。

import { feedText } from './feed-text.ts'
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import type { ServedStatusListener } from '@katanaview/market/wire/source'
import { BARS_PAGE_MAX, FIRST_TIME, MAX_BARS_PER_CALL, alpacaTimeframe } from './endpoints.ts'
import type { CredentialSource } from './credentials.ts'
import { subscribeLive } from './live.ts'
import { barOf, parseNs } from './records.ts'
import { AlpacaError, type RestClient } from './rest.ts'
import type { StreamHub } from './stream.ts'
import { parseRef } from './symbols.ts'

const MINUTE = 60_000

export type BarsDeps = {
  rest: RestClient
  hub: StreamHub
  credentials: CredentialSource
}

const symbolOf = (ref: string): string => {
  const parsed = parseRef(ref)
  if (!parsed) throw new Error(`不是 Alpaca 的品种：${ref}`)
  return parsed.symbol
}

/**
 * 只加量、不更新开高低收的成交条件码：I 奇数手、Z 场外乱序、4 衍生定价、W 均价（CTA 条件码表里「不更新最新价 / 高低」的几类里最常见的；
 * Alpaca 的 FAQ「哪些成交更新价格」那张表这次只读到「奇数手不更新」，别的码照 CTA/UTP 的条件码表凭记忆写，待核对，#2012 的核对项）。
 */
const VOLUME_ONLY: ReadonlySet<string> = new Set(['I', 'Z', '4', 'W'])

/** 一条成交流消息（t）→ 价、量、时间、是不是只加量的成交。 */
function printOf(
  message: Record<string, unknown>,
): { time: number; price: number; size: number; volumeOnly: boolean } | null {
  const ns = parseNs(message.t)
  const price = message.p
  const size = message.s
  if (ns === null || typeof price !== 'number' || typeof size !== 'number' || !(price > 0) || !(size > 0)) return null
  const volumeOnly = Array.isArray(message.c) && message.c.some((code) => VOLUME_ONLY.has(String(code)))
  return { time: Number(ns / 1_000_000n), price, size, volumeOnly }
}

export function createBars(deps: BarsDeps) {
  const feed = () => deps.credentials.current()?.feed

  async function page(
    symbol: string,
    timeframe: string,
    window: { start: number; end?: number; limit: number; token?: string },
    signal?: AbortSignal,
  ): Promise<{ bars: Bar[]; next: string | null }> {
    const body = (await deps.rest.get(
      'data',
      '/v2/stocks/bars',
      {
        symbols: symbol,
        timeframe,
        start: new Date(window.start).toISOString(),
        ...(window.end === undefined ? {} : { end: new Date(window.end).toISOString() }),
        limit: window.limit,
        sort: 'desc',
        adjustment: 'split',
        feed: feed(),
        ...(window.token ? { page_token: window.token } : {}),
      },
      signal,
    )) as { bars?: Record<string, unknown[]> | null; next_page_token?: unknown }
    if (typeof body !== 'object' || body === null) throw new AlpacaError('format', 'Alpaca 的 K 线不是对象')
    const rows = body.bars?.[symbol] ?? []
    if (!Array.isArray(rows)) throw new AlpacaError('format', 'Alpaca 的 K 线里这个品种不是数组')
    return {
      bars: rows.flatMap((row) => barOf(row as Record<string, unknown>) ?? []),
      next: typeof body.next_page_token === 'string' && body.next_page_token !== '' ? body.next_page_token : null,
    }
  }

  async function getBars({ symbol: ref, interval, start, end, limit, signal }: BarsRequest): Promise<Bar[]> {
    signal.throwIfAborted()
    const symbol = symbolOf(ref)
    const timeframe = alpacaTimeframe(interval)
    if (!timeframe) throw new Error(`Alpaca 没有这个周期：${interval}`)
    if (!(limit > 0)) return []
    const want = Math.min(limit, MAX_BARS_PER_CALL)
    const found: Bar[] = []
    let token: string | undefined
    while (found.length < want) {
      const result = await page(
        symbol,
        timeframe,
        {
          start: start ?? FIRST_TIME,
          ...(end === undefined ? {} : { end }),
          limit: Math.min(BARS_PAGE_MAX, want - found.length),
          ...(token ? { token } : {}),
        },
        signal,
      )
      // 倒序的页：新 → 老。start 与 end 在请求里已经限了，这里再卡一遍（时间字符串是毫秒精度，边界上不会多取）。
      for (const bar of result.bars) {
        if ((start !== undefined && bar.time < start) || (end !== undefined && bar.time > end)) continue
        found.push(bar)
      }
      if (result.next === null || result.bars.length === 0) break
      token = result.next
    }
    return found.slice(0, want).reverse()
  }

  /** 断开期间错过的柱：按缺口大小定上限，缺口超过一次能取的就报错（live.ts 据此丢缓存重取），不悄悄丢最早的一段。 */
  async function gapBars(
    ref: string,
    interval: 'M1' | 'D',
    from: number,
    step: number,
    signal: AbortSignal,
  ): Promise<Bar[]> {
    const need = Math.ceil((Date.now() - from) / step) + 2
    if (need > MAX_BARS_PER_CALL) throw new AlpacaError('api', 'gap too large to backfill')
    return getBars({ symbol: ref, interval, start: from, limit: need, signal })
  }

  function subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar, backfill?: boolean) => void,
    onStatus?: ServedStatusListener,
    onResetCacheNeeded?: () => void,
  ): () => void {
    let symbol: string
    try {
      symbol = symbolOf(request.symbol)
    } catch (error) {
      onStatus?.(false, error instanceof Error ? error.message : String(error))
      return () => {}
    }
    if (request.interval === 'D') {
      return subscribeLive<Bar>({
        hub: deps.hub,
        channel: 'dailyBars',
        symbol,
        parse: (message) => barOf(message),
        backfill: (last, signal) => gapBars(request.symbol, 'D', last.time, 24 * 60 * MINUTE, signal),
        push: (bars, backfill) => bars.forEach((bar) => onBar(bar, backfill)),
        onStatus,
        onReset: onResetCacheNeeded,
      })
    }
    if (request.interval !== 'M1') {
      onStatus?.(false, feedText.liveIntervals(request.interval))
      return () => {}
    }
    // 走动中的这一分钟：成交拼的；官方那一根到了就以它为准。
    let developing: Bar | null = null
    /** 官方那一根已经到过的最晚一分钟：迟到的成交不能再把它拼成走动中的柱盖掉官方的。 */
    let official = Number.NEGATIVE_INFINITY
    const stopBars = subscribeLive<Bar>({
      hub: deps.hub,
      channel: 'bars',
      symbol,
      parse: (message) => {
        const bar = barOf(message)
        if (bar) official = Math.max(official, bar.time)
        if (bar && developing && bar.time >= developing.time) developing = null
        return bar
      },
      backfill: (last, signal) => gapBars(request.symbol, 'M1', last.time, MINUTE, signal),
      push: (bars, backfill) => bars.forEach((bar) => onBar(bar, backfill)),
      onStatus,
      onReset: onResetCacheNeeded,
    })
    const stopTrades = subscribeLive<Bar>({
      hub: deps.hub,
      channel: 'trades',
      symbol,
      parse: (message) => {
        const print = printOf(message)
        if (!print) return null
        const time = Math.floor(print.time / MINUTE) * MINUTE
        if (time <= official || (developing && time < developing.time)) return null
        if (!developing || time > developing.time) {
          // 这一分钟的第一笔就是只加量的成交：不开柱（价不能当开盘价），这一笔的量丢了，官方柱到时补回。
          if (print.volumeOnly) return null
          developing = {
            time,
            open: print.price,
            high: print.price,
            low: print.price,
            close: print.price,
            volume: print.size,
          }
        } else {
          developing = print.volumeOnly
            ? { ...developing, volume: developing.volume + print.size }
            : {
                ...developing,
                high: Math.max(developing.high, print.price),
                low: Math.min(developing.low, print.price),
                close: print.price,
                volume: developing.volume + print.size,
              }
        }
        return developing
      },
      // 成交流的空档由 bars 的补数管（补回来的柱是官方的）；这里补不了成交拼的柱，不补。
      backfill: async () => [],
      push: (bars, backfill) => bars.forEach((bar) => onBar(bar, backfill)),
    })
    return () => {
      stopBars()
      stopTrades()
    }
  }

  return { getBars, subscribeBars }
}
