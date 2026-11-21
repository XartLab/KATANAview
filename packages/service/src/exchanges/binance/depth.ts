// SPDX-License-Identifier: AGPL-3.0-only
// 实时盘口：订 <品种>@depth@100ms 差量流，缓冲、取 REST 快照、对齐（book-sync.ts）、先推整本再推增量。
// 序号断了（漏了事件）或连接断了重连，都按币安文档重新取快照，再推一次 snapshot:true；订阅者清空重填，所以不会留下旧簿的残影。
// 同一个品种的多个订阅者共用一份会话（一条流、一份簿、一次快照），后来的订阅者马上拿到当前的整本。
// 快照取 1000 档（DEPTH_SNAPSHOT_LIMIT）：现货权重 50、U 本位 20；5000 档现货要 250，一次断线重取就是一大笔。
// 快照之外更深的价位，差量流里有变化的才会陆续进来，所以簿比快照深；没变过的深价位簿里就没有（文档里的说明）。

import type { DepthUpdate } from '@katanaview/market/datafeed'
import { messageText, type Message, type Text } from '@katanaview/market/wire/message'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import { createBookSync, type DepthEvent, type DepthSnapshotRaw, type RawLevel, type Variant } from './book-sync.ts'
import { DEPTH_SNAPSHOT_LIMIT, REST_PATHS, weights } from './endpoints.ts'
import type { Market } from './market.ts'
import { BinanceError, withRetry } from './rest.ts'
import { streamName } from './streams.ts'
import type { StreamListener } from './stream-hub.ts'
import { parseRef, type BinanceProduct } from './symbols.ts'
import { feedText } from './trades.ts'

/** 等快照期间最多缓冲多少个事件；再多说明快照取不下来，放弃重来。 */
export const MAX_BUFFERED_EVENTS = 5000
/** 一次对齐最多取几份快照（每次都比缓冲里的事件旧就一直取）。 */
export const MAX_SNAPSHOT_ATTEMPTS = 5

const num = (value: unknown) => (typeof value === 'number' ? value : Number(value))

const levels = (value: unknown): RawLevel[] =>
  Array.isArray(value)
    ? value.filter(
        (row): row is RawLevel => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string',
      )
    : []

export function eventFromStream(data: unknown): DepthEvent | null {
  const raw = data as {
    e?: unknown
    U?: unknown
    u?: unknown
    pu?: unknown
    E?: unknown
    b?: unknown
    a?: unknown
  } | null
  if (!raw || raw.e !== 'depthUpdate') return null
  const first = num(raw.U)
  const last = num(raw.u)
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null
  const previous = raw.pu === undefined ? undefined : num(raw.pu)
  return {
    first,
    last,
    ...(previous !== undefined && Number.isFinite(previous) ? { previous } : {}),
    time: Number.isFinite(num(raw.E)) ? num(raw.E) : Date.now(),
    bids: levels(raw.b),
    asks: levels(raw.a),
  }
}

export function snapshotFromRest(body: unknown, now: number): DepthSnapshotRaw | null {
  const raw = body as { lastUpdateId?: unknown; E?: unknown; bids?: unknown; asks?: unknown } | null
  const id = num(raw?.lastUpdateId)
  if (!raw || !Number.isFinite(id)) return null
  return {
    lastUpdateId: id,
    time: Number.isFinite(num(raw.E)) ? num(raw.E) : now,
    bids: levels(raw.bids),
    asks: levels(raw.asks),
  }
}

type Subscriber = {
  onDepth: (update: DepthUpdate) => void
  onStatus?: ServedStatusListener
}

type Session = {
  add(subscriber: Subscriber): () => void
}

export type DepthDeps = {
  markets: Record<BinanceProduct, Market>
  known(ref: string): Promise<boolean>
  retryMs: number
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export function createDepth(deps: DepthDeps) {
  const now = deps.now ?? Date.now
  const sessions = new Map<string, Session>()

  function open(ref: string, product: BinanceProduct, symbol: string, release: () => void): Session {
    const market = deps.markets[product]
    const variant: Variant = product === 'spot' ? 'spot' : 'futures'
    const sync = createBookSync(variant)
    const subscribers = new Set<Subscriber>()
    const abort = new AbortController()
    /** 每次重新对齐加一，过期的快照响应作废。 */
    let round = 0
    let lastTime = 0
    let live = false

    const broadcast = (update: DepthUpdate) => {
      for (const subscriber of Array.from(subscribers)) subscriber.onDepth(update)
    }
    const status = (ok: boolean, message?: Text) => {
      live = ok
      for (const subscriber of Array.from(subscribers)) subscriber.onStatus?.(ok, message)
    }

    async function align(reason?: Message) {
      round += 1
      const mine = round
      sync.reset()
      if (reason)
        status(
          false,
          /*i18n*/ {
            id: 'service.binance.depthRealign',
            message: '{reason}，正在重新取订单簿快照',
            values: { reason },
          },
        )
      try {
        for (let attempt = 1; attempt <= MAX_SNAPSHOT_ATTEMPTS; attempt += 1) {
          const body = await withRetry(
            () =>
              market.rest.get(
                REST_PATHS[product].depth,
                { symbol, limit: DEPTH_SNAPSHOT_LIMIT },
                weights.depth(product, DEPTH_SNAPSHOT_LIMIT),
                abort.signal,
              ),
            { attempts: 3, backoffMs: deps.retryMs, signal: abort.signal },
          )
          if (mine !== round) return
          const snapshot = snapshotFromRest(body, now())
          if (!snapshot) throw new BinanceError('format', '币安的订单簿快照格式不对')
          const step = sync.snapshot(snapshot)
          if (step.type === 'refetch') {
            deps.log?.(`订单簿快照重取：${messageText(step.reason)}`)
            continue
          }
          if (step.type === 'ready') {
            lastTime = step.time
            broadcast({ time: step.time, snapshot: true, bids: step.bids, asks: step.asks })
            status(true)
          }
          return
        }
        throw new BinanceError('format', '订单簿快照一直比实时流旧，对不上')
      } catch (error) {
        if (mine !== round || abort.signal.aborted) return
        deps.log?.('订单簿对齐失败', error)
        status(
          false,
          /*i18n*/ {
            id: 'service.binance.depthSnapshotFailed',
            message: '订单簿快照没取到：{reason}',
            values: { reason: error instanceof Error ? error.message : feedText.unknownCause },
          },
        )
      }
    }

    const listener: StreamListener = {
      message(data) {
        const event = eventFromStream(data)
        if (!event) return
        const step = sync.event(event)
        if (step.type === 'delta') {
          lastTime = step.time
          broadcast({ time: step.time, snapshot: false, bids: step.bids, asks: step.asks })
        } else if (step.type === 'resync') void align(step.reason)
        else if (sync.buffered() > MAX_BUFFERED_EVENTS)
          void align(/*i18n*/ { id: 'service.binance.depthBufferFull', message: '订单簿缓冲太多' })
      },
      up() {
        void align()
      },
      down(reason) {
        round += 1
        sync.reset()
        status(false, reason)
      },
    }
    const stop = market.stream('public').subscribe(streamName.depth(symbol), listener)
    void deps.known(ref).then(
      (found) => {
        if (!found) status(false, feedText.unknown(ref))
      },
      () => {},
    )

    return {
      add(subscriber) {
        subscribers.add(subscriber)
        // 后来的订阅者马上拿到当下的整本（会话已经对齐的话）。
        if (sync.ready()) {
          subscriber.onStatus?.(true)
          subscriber.onDepth({ time: lastTime, snapshot: true, ...sync.book() })
        } else if (live) subscriber.onStatus?.(true)
        return () => {
          subscribers.delete(subscriber)
          if (subscribers.size > 0) return
          abort.abort()
          stop()
          release()
        }
      },
    }
  }

  return {
    subscribeDepth(
      request: { symbol: string },
      onDepth: (update: DepthUpdate) => void,
      onStatus?: ServedStatusListener,
    ): () => void {
      const parsed = parseRef(request.symbol)
      if (!parsed) {
        onStatus?.(false, feedText.notBinance(request.symbol))
        return () => {}
      }
      let session = sessions.get(request.symbol)
      if (!session) {
        session = open(request.symbol, parsed.product, parsed.symbol, () => sessions.delete(request.symbol))
        sessions.set(request.symbol, session)
      }
      return session.add({ onDepth, onStatus })
    },
  }
}
