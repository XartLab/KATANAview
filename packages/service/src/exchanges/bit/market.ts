// SPDX-License-Identifier: AGPL-3.0-only
// 行情上下文由 BIT 会话提供，配置、凭据、域名与关闭原生会话都由它管理。
import { CAPABILITY_IDS, WireError, type SourceInfo } from '@katanaview/market/wire/protocol'
import type { Message } from '@katanaview/market/wire/message'
import type { ServedSource, ServedStatusListener } from '@katanaview/market/wire/source'
import type { SourceAdapter } from '../../sources.ts'
import {
  bitIntervals,
  changed,
  directory,
  periodOf,
  quoteError,
  quoteStreams,
  readBars,
  symbolMap,
  symbolOf,
  type BitQuoteSession,
} from './quotes.ts'

export const BIT_SOURCE_ID = 'bit'
export type BitMarketOptions = {
  configured(): boolean
  get(): Promise<BitQuoteSession>
  watch?(listener: () => void): () => void
}

const setup: Message = /*i18n*/ { id: 'service.bit.notConfigured', message: '请先在连接中配置 BIT 证券账户' }
const unsupported: Message = /*i18n*/ { id: 'service.bit.noData', message: 'BIT 美股行情源不提供这项数据' }
const unavailable = () => new WireError('unavailable', changed.message, { code: 'disconnected', text: changed })

export function bitAdapter(options: BitMarketOptions): SourceAdapter & { dispose(): void } {
  let active = new AbortController()
  let disposed = false
  const observers = new Set<() => void>()
  const bindings = new Set<(close: boolean) => void>()
  const hubs = new WeakMap<BitQuoteSession['quote'], ReturnType<typeof quoteStreams>>()
  const unwatch = options.watch?.(() => {
    active.abort(unavailable())
    active = new AbortController()
    for (const restart of bindings) restart(false)
    for (const listener of observers) listener()
  })
  function info(): SourceInfo {
    const configured = !disposed && options.configured()
    const live = configured ? { ok: true } : { ok: false, reason: { code: 'not_configured' as const, text: setup } }
    const capabilities: SourceInfo['capabilities'] = {}
    for (const id of CAPABILITY_IDS)
      capabilities[id] = { ok: false, reason: { code: 'source_unsupported', text: unsupported } }
    capabilities.directory = live
    capabilities.quotes = live
    capabilities.bars = { ...live, intervals: { list: bitIntervals, synthesized: [] } }
    return {
      id: BIT_SOURCE_ID,
      venues: ['BIT'],
      state: configured ? 'ready' : 'needs_setup',
      capabilities,
      name: /*i18n*/ { id: 'service.bit.name', message: '美股（BIT 证券）' },
      scope: /*i18n*/ { id: 'service.bit.scope', message: 'BIT 证券 · 已配置的美股与 ETF' },
      note: configured
        ? /*i18n*/ {
            id: 'service.bit.note',
            message: '常规时段行情与未复权 K 线。可查询品种和历史范围受 BIT 行情权限限制。',
          }
        : setup,
      // https://securities.bit.com/docs/quote/stocks/history-candlestick（2026-12-22）
      // 美股分钟线最早 2003-09，日线从 2010-06，具体可回溯范围仍按账户权限和上游结果。
      firstTime: Date.UTC(2003, 8, 1),
    }
  }

  async function read<T>(
    run: (session: BitQuoteSession, lifetime: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted()
    if (disposed || !options.configured())
      throw new WireError('unavailable', setup.message, { code: 'not_configured', text: setup })
    const lifetime = signal ? AbortSignal.any([active.signal, signal]) : active.signal
    try {
      const session = await options.get()
      lifetime.throwIfAborted()
      const result = await run(session, lifetime)
      lifetime.throwIfAborted()
      return result
    } catch (error) {
      lifetime.throwIfAborted()
      throw quoteError(error)
    }
  }

  function bind(
    status: ServedStatusListener | undefined,
    open: (hub: ReturnType<typeof quoteStreams>, symbols: Map<string, string>) => () => void,
  ) {
    let stop: (() => void) | undefined
    let generation = 0
    function restart(close: boolean) {
      const current = ++generation
      stop?.()
      stop = undefined
      if (close) return
      if (current > 1) status?.(false, changed)
      void read(async ({ quote, symbols }) => {
        if (current !== generation) return
        let hub = hubs.get(quote)
        if (!hub) {
          hub = quoteStreams(quote)
          hubs.set(quote, hub)
        }
        stop = open(hub, symbolMap(symbols))
      }).catch((error: WireError) => {
        if (current === generation) status?.(false, error.reason?.text ?? error.message)
      })
    }
    bindings.add(restart)
    restart(false)
    return () => {
      bindings.delete(restart)
      restart(true)
    }
  }

  const source: ServedSource = {
    directory: () => read(directory),
    feed: {
      getBars: (request) => read((session, signal) => readBars(session, { ...request, signal }), request.signal),
      subscribeBars: (request, onBar, status) =>
        bind(status, (hub, map) => hub.subscribeBars(symbolOf(map, request.symbol), periodOf(request), onBar, status)),
    },
    subscribeQuotes: (refs, onQuotes, status) =>
      bind(status, (hub, map) => {
        const bySymbol = new Map(refs.map((ref) => [symbolOf(map, ref), ref]))
        return hub.subscribeQuotes(
          [...bySymbol.keys()],
          (symbol, value) => onQuotes(new Map([[bySymbol.get(symbol)!, value]])),
          status,
        )
      }),
  }
  return {
    info,
    open: () => source,
    watch: (listener) => {
      observers.add(listener)
      return () => {
        observers.delete(listener)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      active.abort(unavailable())
      unwatch?.()
      for (const restart of bindings) restart(true)
      bindings.clear()
      observers.clear()
    },
  }
}
