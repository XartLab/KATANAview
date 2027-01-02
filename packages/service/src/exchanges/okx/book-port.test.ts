// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createBookArchive, type BookPortEvent } from '../../warehouse/book-archive.ts'
import { openBookSettings } from '../../warehouse/book-settings.ts'
import { createBooksStore } from '../../warehouse/books-store.ts'
import { createOkxAdapter } from './adapter.ts'
import { createOkxBookPort } from './book-port.ts'
import type { OkxMeta } from './mapping.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxLinkState, OkxPush } from './types.ts'

function fakeStream() {
  const subs = new Map<string, Set<(push: OkxPush) => void>>()
  const linkListeners = new Set<(state: OkxLinkState) => void>()
  const resubscribed: string[] = []
  const key = (t: { channel: string; instId?: string }) => `${t.channel}:${t.instId ?? ''}`

  const stream: OkxStream = {
    subscribe(topic, onPush) {
      const k = key(topic)
      let set = subs.get(k)
      if (!set) subs.set(k, (set = new Set()))
      set.add(onPush)
      return () => {
        set?.delete(onPush)
      }
    },
    subscribers(topic) {
      return subs.get(key(topic))?.size ?? 0
    },
    resubscribe(topic) {
      resubscribed.push(key(topic))
    },
    onLink(listener) {
      linkListeners.add(listener)
      return () => linkListeners.delete(listener)
    },
    close() {},
  }
  return {
    stream,
    resubscribed,
    emit(topic: { channel: string; instId: string }, push: OkxPush) {
      for (const fn of subs.get(key(topic)) ?? []) fn(push)
    },
    setLink(next: OkxLinkState) {
      for (const fn of linkListeners) fn(next)
    },
  }
}

const BTC_META: OkxMeta = {
  instId: 'BTC-USDT-SWAP',
  ref: 'BTCUSDT-PERP.OKX',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 0.01,
  inverse: false,
  lotSz: 1,
  minSz: 1,
  priceDecimals: 1,
  tickSize: 0.1,
}

describe('okx book-port & adapter depthHistory', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'katana-okx-book-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('emits snapshot, delta, seq_gap with resubscribe, and disconnect gap', async () => {
    const fake = fakeStream()
    let now = 1_700_000_000_000
    const port = createOkxBookPort({
      stream: fake.stream,
      metaFor: async () => BTC_META,
      now: () => now,
    })

    const desc = await port.describe(BTC_META.ref)
    expect(desc).toEqual({ decimals: 2 })

    const received: BookPortEvent[] = []
    const stop = port.subscribe(BTC_META.ref, 2, 10, (ev) => received.push(ev))

    const topic = { channel: 'books', instId: 'BTC-USDT-SWAP' }
    fake.emit(topic, {
      kind: 'data',
      action: 'snapshot',
      data: [
        {
          bids: [['90000.0', '100', '0', '1']],
          asks: [['90001.0', '50', '0', '1']],
          ts: String(now),
          seqId: 100,
          prevSeqId: -1,
          checksum: 0,
        },
      ],
    })
    now += 100
    fake.emit(topic, {
      kind: 'data',
      action: 'update',
      data: [
        {
          bids: [['90000.0', '120', '0', '1']],
          asks: [],
          ts: String(now),
          seqId: 101,
          prevSeqId: 100,
          checksum: 0,
        },
      ],
    })
    now += 100
    // Sequence gap (prevSeqId 105 != 101)
    fake.emit(topic, {
      kind: 'data',
      action: 'update',
      data: [
        {
          bids: [['90000.0', '130', '0', '1']],
          asks: [],
          ts: String(now),
          seqId: 106,
          prevSeqId: 105,
          checksum: 0,
        },
      ],
    })
    now += 100
    fake.setLink('down')

    expect(received.map((r) => (r.kind === 'gap' ? `gap:${r.reason}` : r.snapshot ? 'snap' : 'delta'))).toEqual([
      'snap',
      'delta',
      'gap:seq_gap',
      'gap:disconnect',
    ])
    expect(fake.resubscribed).toContain('books:BTC-USDT-SWAP')
    stop()
  })

  it('enables depthHistory capability on OKX adapter when books archive is attached', async () => {
    const fake = fakeStream()
    const t0 = Date.UTC(2027, 0, 2, 12, 0, 0)
    const store = createBooksStore({ dir: root, readOnly: () => false })
    const settings = await openBookSettings(join(root, 'book-archive.json'))
    await settings.set({ instruments: [BTC_META.ref], depthLimit: 50, days: 7 })
    const books = createBookArchive({ store, settings, now: () => t0 })

    const rest: OkxRest = {
      instruments: async (instType) =>
        instType === 'SWAP'
          ? [
              {
                instId: 'BTC-USDT-SWAP',
                instType: 'SWAP',
                uly: 'BTC-USDT',
                baseCcy: '',
                quoteCcy: '',
                settleCcy: 'USDT',
                ctVal: '0.01',
                ctValCcy: 'BTC',
                ctMult: '1',
                tickSz: '0.1',
                lotSz: '1',
                minSz: '1',
                state: 'live',
                listTime: '1577836800000',
              },
            ]
          : [],
      tickers: async () => [],
      candles: async () => [],
      trades: async () => [],
      historyTrades: async () => [],
      openInterest: async () => [],
      openInterestHistory: async () => [],
      fundingNow: async () => [],
      fundingHistory: async () => [],
    }

    const adapter = createOkxAdapter({ rest, stream: fake.stream, books })
    expect(adapter.info().capabilities.depthHistory).toEqual({ ok: true })

    // Let attach + describe finish
    await new Promise((r) => setTimeout(r, 30))
    fake.emit(
      { channel: 'books', instId: 'BTC-USDT-SWAP' },
      {
        kind: 'data',
        action: 'snapshot',
        data: [
          {
            bids: [['90000.0', '200', '0', '1']],
            asks: [['90000.5', '150', '0', '1']],
            ts: String(t0),
            seqId: 1,
            prevSeqId: -1,
            checksum: 0,
          },
        ],
      },
    )

    const source = adapter.open({ now: () => t0 + 1_000, every: () => () => {} })
    const snapshots = await source.feed!.getDepthHistory!({
      symbol: BTC_META.ref,
      start: t0,
      end: t0 + 1_000,
      step: 1_000,
      depth: 10,
      signal: new AbortController().signal,
    })
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].bids).toEqual([{ price: 90000, amount: 2 }])
    expect(snapshots[0].asks).toEqual([{ price: 90000.5, amount: 1.5 }])

    adapter.close()
    await books.close()
  })
})
