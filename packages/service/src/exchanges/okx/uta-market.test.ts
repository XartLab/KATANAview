// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Quote24h } from '@katanaview/market/instruments'
import type { DepthUpdate } from '@katanaview/market/wire/datafeed'
import { FAKE_INSTRUMENTS, FAKE_NOW, FAKE_OPEN_INTEREST, FAKE_TICKERS } from '../../dev/fake-okx-data.ts'
import { BTC, BTC_PERP, clock } from '../../dev/okx-rig.ts'
import { createOkxAdapter } from './adapter.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxPush } from './types.ts'
import { createUtaMarket } from './uta-market.ts'

const instId = 'BTC-USDT-SWAP'
const ts = (offset: number) => String(FAKE_NOW + offset)
const ticker = (offset: number, last = '61000') => ({ ...FAKE_TICKERS.SWAP[0], ts: ts(offset), last })
const book = (offset: number) => ({
  instId,
  ts: ts(offset),
  bids: [['61000', '5', '0', '1']],
  asks: [['61001', '2', '0', '1']],
})
const market = (offset: number) => ({
  source: 'ws',
  instruments: {
    [instId]: {
      updated_ms: Date.now(),
      ticker: ticker(offset),
      book: book(offset),
      trades: [{ instId, tradeId: '751', ts: ts(offset), px: '61000', sz: '5', side: 'buy' }],
    },
  },
})

function rig() {
  vi.useFakeTimers({ now: FAKE_NOW + 10_000 })
  const read = vi.fn<typeof fetch>().mockImplementation(async () => Response.json(market(100)))
  vi.stubGlobal('fetch', ((url, init) =>
    typeof url === 'string' && url.endsWith('/info')
      ? Promise.resolve(Response.json({ venue: 'okx', trading: true }))
      : read(url, init)) satisfies typeof fetch)
  const channels = new Map<string, (push: OkxPush) => void>()
  const stream: OkxStream = {
    subscribe(topic, emit) {
      const key = `${topic.channel}:${topic.instId}`
      channels.set(key, emit)
      return () => channels.delete(key)
    },
    subscribers: () => 0,
    onLink: () => () => {},
    resubscribe() {},
    close() {},
  }
  const rest: OkxRest = {
    serverTime: async () => Date.now(),
    instruments: async (type) => FAKE_INSTRUMENTS.filter((row) => row.instType === type),
    tickers: async (type) => [...FAKE_TICKERS[type]],
    openInterest: async () => [...FAKE_OPEN_INTEREST],
    trades: vi.fn(),
    historyTrades: vi.fn(),
    candles: vi.fn(),
    fundingNow: vi.fn(),
    fundingHistory: vi.fn(),
    openInterestHistory: vi.fn(),
  }
  const adapter = createOkxAdapter({ rest, stream, uta: createUtaMarket('47731') })
  const push = (channel: string, row: unknown, action?: 'snapshot' | 'update') =>
    channels.get(`${channel}:${instId}`)!({ kind: 'data', data: [row], action })
  return { adapter, source: adapter.open(clock), read, push }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('本机 UTA 的 OKX 公开行情', () => {
  it('只认显式配置的本机端口', () => {
    for (const port of [undefined, '', '0', '65536', '47731/path', '123@host', '1.5']) {
      expect(createUtaMarket(port)).toBeUndefined()
    }
  })

  it('共用一次 GET，只向对应品种推新报价，沿用合约口径和持仓量，快照里的逐笔不送撮合', async () => {
    const { adapter, source, read, push } = rig()
    const quotes: ReadonlyMap<string, Quote24h>[] = []
    const depth: DepthUpdate[] = []
    const prints = vi.fn()
    expect(read).not.toHaveBeenCalled()
    const stopQuotes = source.subscribeQuotes!([BTC, BTC_PERP], (batch) => quotes.push(batch))
    const stopDepth = source.feed!.subscribeDepth!({ symbol: BTC_PERP }, (update) => depth.push(update))
    const stopTrades = source.feed!.subscribeTrades!({ symbol: BTC_PERP }, prints)
    await vi.advanceTimersByTimeAsync(0)
    expect(read).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:47731/market',
      expect.objectContaining({ method: 'GET', redirect: 'error' }),
    )
    expect(quotes[0].get(BTC)?.last).toBe(60000)
    expect([...quotes[1].keys()]).toEqual([BTC_PERP])
    expect(quotes[1].get(BTC_PERP)).toMatchObject({ last: 61000, quoteVolume: 183_000_000, openInterest: 600_100_000 })
    expect(depth).toEqual([
      {
        time: FAKE_NOW + 100,
        snapshot: true,
        bids: [{ price: 61000, amount: 0.05 }],
        asks: [{ price: 61001, amount: 0.02 }],
      },
    ])
    push('tickers', ticker(90))
    await vi.advanceTimersByTimeAsync(1000)
    expect(quotes).toHaveLength(2)
    expect(depth).toHaveLength(1)
    push('tickers', ticker(200, '62000'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(quotes).toHaveLength(3)
    expect(quotes.at(-1)?.get(BTC_PERP)?.last).toBe(62000)
    expect(prints).not.toHaveBeenCalled()
    stopQuotes()
    stopDepth()
    const calls = read.mock.calls.length
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledTimes(calls)
    stopTrades()
    adapter.close()
  })

  it('末个订阅取消时中止在途请求，关闭后迟到的订阅不会再启动轮询', async () => {
    const { adapter, read } = rig()
    const uta = createUtaMarket('47731')!
    const receive = vi.fn()
    const stop = uta.subscribe(instId, receive)
    const signal = read.mock.calls[0][1]?.signal
    stop()
    expect(signal?.aborted).toBe(true)
    uta.close()
    uta.subscribe(instId, receive)
    await vi.advanceTimersByTimeAsync(2000)
    expect(receive).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(1)
    adapter.close()
  })

  it('盘口档位为空或乱序时仍保留同品种的有效报价，现货数量不乘合约面值', async () => {
    const { adapter, source, read } = rig()
    const quotes: ReadonlyMap<string, Quote24h>[] = []
    const depth: DepthUpdate[] = []
    for (const [offset, bids] of [
      [100, []],
      [
        200,
        [
          ['60999', '2'],
          ['61000', '3'],
        ],
      ],
      [300, [['61000', '2']]],
    ] as const) {
      const spot = {
        updated_ms: Date.now(),
        ticker: { ...ticker(offset), instId: 'BTC-USDT' },
        book: { ...book(offset), instId: 'BTC-USDT', bids },
      }
      read.mockResolvedValueOnce(Response.json({ source: 'ws', instruments: { 'BTC-USDT': spot } }))
    }
    source.subscribeQuotes!([BTC], (batch) => quotes.push(batch))
    source.feed!.subscribeDepth!({ symbol: BTC }, (update) => depth.push(update))
    await vi.advanceTimersByTimeAsync(2000)
    expect(quotes).toHaveLength(4)
    expect(depth).toHaveLength(1)
    expect(depth[0].bids).toEqual([{ price: 61000, amount: 2 }])
    adapter.close()
  })

  it('官方整本晚到时先追平时间再交整本，随后只按官方序号推增量', async () => {
    const { adapter, source, read, push } = rig()
    const depth: DepthUpdate[] = []
    source.feed!.subscribeDepth!({ symbol: BTC_PERP }, (update) => depth.push(update))
    await vi.advanceTimersByTimeAsync(0)
    push('books', { ...book(90), bids: [['60990', '3']], seqId: 10, prevSeqId: -1 }, 'snapshot')
    expect(depth).toHaveLength(1)
    push('books', { ...book(110), seqId: 11, prevSeqId: 10 }, 'update')
    expect(depth[1]).toMatchObject({ snapshot: true, time: FAKE_NOW + 110, bids: [{ price: 61000 }, { price: 60990 }] })
    push('books', { ...book(120), seqId: 12, prevSeqId: 11 }, 'update')
    expect(depth[2]).toMatchObject({ snapshot: false, time: FAKE_NOW + 120 })
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledTimes(1)
    adapter.close()
  })

  it('接口离线、错品种、过期或不合法的快照不覆盖官方数据，恢复后能收 REST 兜底', async () => {
    const { adapter, source, read, push } = rig()
    const quotes: ReadonlyMap<string, Quote24h>[] = []
    const depth: DepthUpdate[] = []
    const wrong = market(100)
    wrong.instruments[instId].ticker.instId = 'ETH-USDT-SWAP'
    wrong.instruments[instId].book.instId = 'ETH-USDT-SWAP'
    const broken = market(200)
    broken.instruments[instId].ticker.last = 'NaN'
    broken.instruments[instId].book.asks[0][1] = '-3'
    read.mockRejectedValueOnce(new Error('offline'))
    for (const data of [wrong, broken, market(-60_000), market(60_000), market(-1)]) {
      read.mockResolvedValueOnce(Response.json(data))
    }
    read.mockResolvedValueOnce(Response.json({ ...market(500), source: 'rest' }))
    source.subscribeQuotes!([BTC_PERP], (batch) => quotes.push(batch))
    source.feed!.subscribeDepth!({ symbol: BTC_PERP }, (update) => depth.push(update))
    await vi.advanceTimersByTimeAsync(0)
    push('tickers', ticker(300, '63000'))
    await vi.advanceTimersByTimeAsync(5000)
    expect(quotes.map((batch) => batch.get(BTC_PERP)?.last)).toEqual([60010, 63000])
    expect(depth.map((item) => item.time)).toEqual([FAKE_NOW - 1])
    await vi.advanceTimersByTimeAsync(1000)
    expect(quotes.at(-1)?.get(BTC_PERP)?.last).toBe(61000)
    expect(depth.at(-1)?.time).toBe(FAKE_NOW + 500)
    adapter.close()
    await vi.advanceTimersByTimeAsync(2000)
    expect(read).toHaveBeenCalledTimes(7)
  })
})

function control(trading = false) {
  vi.useFakeTimers({ now: FAKE_NOW })
  const carried = new Set(['BTC-USDT'])
  const calls: [string, string[]][] = []
  const apply = vi.fn(async (path: string, ids: string[]) => {
    const subscribed: string[] = []
    for (const id of ids) {
      if (path === '/unsubscribe') carried.delete(id)
      else if (!carried.has(id)) {
        subscribed.push(id)
        carried.add(id)
      }
    }
    return Response.json({ instruments: [...carried], subscribed })
  })
  vi.stubGlobal('fetch', (async (url, init) => {
    const path = new URL(url instanceof Request ? url.url : url).pathname
    if (path === '/info') return Response.json({ venue: 'okx', trading })
    if (path === '/market')
      return Response.json({
        source: carried.size ? 'ws' : 'none',
        instruments: {
          'SOL-USDT': { updated_ms: Date.now(), book: { ...book(0), instId: 'SOL-USDT' } },
          ...Object.fromEntries(
            [...carried].map((id) => [
              id,
              { updated_ms: Date.now(), ticker: { ...ticker(0), instId: id, ts: String(Date.now()) } },
            ]),
          ),
        },
      })
    const ids: string[] = JSON.parse(typeof init?.body === 'string' ? init.body : '{}').instruments
    calls.push([path, ids])
    return apply(path, ids)
  }) satisfies typeof fetch)
  return { carried, calls, apply }
}

describe('本机 UTA 订阅跟随实际使用者', () => {
  it('两条连接合订一次，重启后恢复，最后一个监听者释放时保留启动品种', async () => {
    const { calls, carried } = control()
    const a = createUtaMarket('47732')!
    const b = createUtaMarket('47732')!
    a.subscribe('BTC-USDT', vi.fn())
    a.subscribe('坏-USDT', vi.fn())
    a.subscribe('BTC-BTC', vi.fn())
    a.subscribe('SOL-USDT', vi.fn())
    const stop = b.subscribe('SOL-USDT', vi.fn())
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toEqual([['/subscribe', ['SOL-USDT']]])
    a.close()
    carried.delete('SOL-USDT')
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toHaveLength(2)
    expect(carried.has('SOL-USDT')).toBe(true)
    stop()
    stop()
    b.close()
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls[2]).toEqual(['/unsubscribe', ['SOL-USDT']])
    expect([...carried]).toEqual(['BTC-USDT'])
  })

  it('网关开启交易时绝不改变它的订阅', async () => {
    const { calls } = control(true)
    const a = createUtaMarket('47733')!
    a.subscribe(instId, vi.fn())
    await vi.advanceTimersByTimeAsync(1000)
    a.close()
    expect(calls).toEqual([])
  })

  it('末个监听离开时退订遇到短暂断线，恢复后完成清理并停止重试', async () => {
    const { calls, carried, apply } = control()
    const a = createUtaMarket('47735')!
    a.subscribe(instId, vi.fn())
    await vi.advanceTimersByTimeAsync(0)
    expect(carried.has(instId)).toBe(true)
    apply.mockRejectedValueOnce(new Error('offline'))
    a.close()
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls.map(([path]) => path)).toEqual(['/subscribe', '/unsubscribe', '/unsubscribe'])
    expect(carried.has(instId)).toBe(false)
  })

  it('在途订阅晚到时只清理回执确认本次新增的品种', async () => {
    const { calls, apply } = control()
    let resolve!: (value: Response) => void
    apply.mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          resolve = done
        }),
    )
    const a = createUtaMarket('47734')!
    a.subscribe('SOL-USDT', vi.fn())
    a.subscribe('ETH-USDT', vi.fn())
    await vi.advanceTimersByTimeAsync(0)
    a.close()
    resolve(Response.json({ subscribed: ['SOL-USDT'], instruments: ['SOL-USDT', 'ETH-USDT'] }))
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toEqual([
      ['/subscribe', ['SOL-USDT', 'ETH-USDT']],
      ['/unsubscribe', ['SOL-USDT']],
    ])
  })
})
