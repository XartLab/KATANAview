// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { OkxLinkState, OkxPush, OkxTopic } from '../types.ts'
import type { OkxStream } from '../stream.ts'
import { createMarkPrices } from './mark-price.ts'
import { createTickerQuotes } from './ticker-quotes.ts'

function fakeStream() {
  const handlers = new Map<string, (push: OkxPush) => void>()
  const links = new Set<(state: OkxLinkState) => void>()
  const stream: OkxStream = {
    subscribe: (topic: OkxTopic, on) => {
      handlers.set(`${topic.channel}:${topic.instId}`, on)
      return () => void handlers.delete(`${topic.channel}:${topic.instId}`)
    },
    subscribers: () => 0,
    resubscribe: () => {},
    onLink: (listener) => {
      links.add(listener)
      return () => void links.delete(listener)
    },
    close: () => {},
  }
  return {
    stream,
    push: (channel: string, instId: string, data: unknown[]) =>
      handlers.get(`${channel}:${instId}`)?.({ kind: 'data', data } as OkxPush),
    link: (state: OkxLinkState) => links.forEach((listener) => listener(state)),
  }
}

describe('到达价的行情（tickers 与标记价，#1992）', () => {
  it('有效报价写入后才通知跟价，解绑后不再通知', () => {
    const rig = fakeStream()
    const quotes = createTickerQuotes(rig.stream)
    const prices: (string | null | undefined)[] = []
    quotes.watch('X')
    const stop = quotes.onPrice((id) => prices.push(quotes.get(id)?.bid))
    rig.push('tickers', 'X', [{ bidPx: '1' }, { bidPx: '2', askPx: '3' }])
    stop()
    rig.push('tickers', 'X', [{ bidPx: '4', askPx: '5' }])
    expect(prices).toEqual(['2'])
    quotes.close()
  })

  it('tickers 的最新成交价与买一卖一带收到的时刻；没推过是 null', () => {
    const rig = fakeStream()
    let clock = 5_000
    const quotes = createTickerQuotes(rig.stream, () => clock)
    quotes.watch('BTC-USDT-SWAP')
    expect(quotes.get('BTC-USDT-SWAP')).toBeNull()
    rig.push('tickers', 'BTC-USDT-SWAP', [{ last: '60001', bidPx: '60000.5', askPx: '60001.5', ts: '1' }])
    expect(quotes.get('BTC-USDT-SWAP')).toEqual({ last: '60001', bid: '60000.5', ask: '60001.5', time: 5_000 })
    clock = 9_000
    rig.push('tickers', 'BTC-USDT-SWAP', [{ last: '60002', bidPx: '', askPx: '' }])
    expect(quotes.get('BTC-USDT-SWAP')).toEqual({ last: '60002', bid: null, ask: null, time: 9_000 })
  })

  it('连接断了清空：断线期间的价不再当到达价，重连后下一帧才有', () => {
    const rig = fakeStream()
    const quotes = createTickerQuotes(rig.stream, () => 1)
    quotes.watch('X')
    rig.push('tickers', 'X', [{ last: '1', bidPx: '1', askPx: '2' }])
    rig.link('down')
    expect(quotes.get('X')).toBeNull()
    rig.link('up')
    expect(quotes.get('X')).toBeNull()
    rig.push('tickers', 'X', [{ last: '3', bidPx: '3', askPx: '4' }])
    expect(quotes.get('X')?.last).toBe('3')
  })

  it('有新报价（买一卖一变了也算）和标记价变化时通知，断线丢弃旧价，取消监听后不再通知', () => {
    const rig = fakeStream()
    const marks = createMarkPrices(rig.stream)
    const quotes = createTickerQuotes(rig.stream)
    const changes: (string | null)[][] = []
    const record = (id: string) => changes.push([id, quotes.get(id)?.last ?? null, marks.price(id)])
    const offMark = marks.onPrice(record)
    const offLast = quotes.onPrice(record)
    marks.watch('X')
    quotes.watch('X')
    rig.push('tickers', 'X', [{ last: '10' }, { last: '10', bidPx: '9' }])
    rig.push('mark-price', 'X', [{ markPx: '11' }, { markPx: '12' }])
    rig.link('down')
    expect(marks.at('X')).toBeNull()
    rig.link('up')
    rig.push('tickers', 'X', [{ last: '10' }])
    offMark()
    offLast()
    rig.push('mark-price', 'X', [{ markPx: '15' }])
    rig.push('tickers', 'X', [{ last: '13' }])
    expect(changes).toEqual([
      ['X', '10', null],
      ['X', '10', null],
      ['X', '10', '11'],
      ['X', '10', '12'],
      ['X', '10', null],
    ])
  })

  it('标记价记收到的时刻，和最新成交价分开', () => {
    const rig = fakeStream()
    let clock = 100
    const marks = createMarkPrices(rig.stream, () => clock)
    marks.watch('X')
    expect(marks.at('X')).toBeNull()
    rig.push('mark-price', 'X', [{ markPx: '60100' }])
    clock = 200
    expect(marks.price('X')).toBe('60100')
    expect(marks.at('X')).toBe(100)
  })
})
