// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createBookArchive, expiredBookFiles, type BookArchivePort, type BookPortEvent } from './book-archive.ts'
import { openBookSettings } from './book-settings.ts'
import { createBooksStore } from './books-store.ts'

describe('book-archive', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'katana-book-archive-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('records snapshots & deltas, emits explicit gaps with zero fake forward-fill across disconnects, and serves grouped depthHistory', async () => {
    let clock = Date.UTC(2027, 0, 2, 10, 0, 0)
    const store = createBooksStore({ dir: root, readOnly: () => false })
    const settings = await openBookSettings(join(root, 'book-archive.json'))
    await settings.set({ instruments: ['BTCUSDT-PERP.OKX'], depthLimit: 20, days: 7 })

    const archive = createBookArchive({
      store,
      settings,
      now: () => clock,
      flushMs: 60_000,
      keyframeMs: 30_000,
    })

    let push!: (ev: BookPortEvent) => void
    const port: BookArchivePort = {
      source: 'okx',
      describe: async () => ({ decimals: 2 }),
      subscribe(_inst, _dec, _limit, onEvent) {
        push = onEvent
        return () => {}
      },
    }
    archive.attach(port)
    await new Promise((r) => setTimeout(r, 20))

    // t = 0: initial snapshot
    push({
      kind: 'book',
      time: clock,
      seq: 1,
      snapshot: true,
      levels: [
        { priceFixed: 100_000_000_000, sizeScaled: 500, side: 0 }, // 100.0 -> 5.00
        { priceFixed: 99_500_000_000, sizeScaled: 300, side: 0 }, // 99.5 -> 3.00
        { priceFixed: 100_500_000_000, sizeScaled: 700, side: 1 }, // 100.5 -> 7.00
      ],
    })

    // t = +2s: delta updates bid at 100.0 -> 8.00
    push({
      kind: 'book',
      time: clock + 2_000,
      seq: 2,
      snapshot: false,
      levels: [{ priceFixed: 100_000_000_000, sizeScaled: 800, side: 0 }],
    })

    // t = +3s: disconnect gap from +2s until +10s
    push({ kind: 'gap', time: clock + 3_000, reason: 'disconnect' })

    // Orphan delta during disconnect must be ignored (no fake book)
    push({
      kind: 'book',
      time: clock + 5_000,
      seq: 9,
      snapshot: false,
      levels: [{ priceFixed: 100_000_000_000, sizeScaled: 9999, side: 0 }],
    })

    // t = +10s: reconnect snapshot
    push({
      kind: 'book',
      time: clock + 10_000,
      seq: 20,
      snapshot: true,
      levels: [
        { priceFixed: 101_000_000_000, sizeScaled: 400, side: 0 },
        { priceFixed: 101_500_000_000, sizeScaled: 600, side: 1 },
      ],
    })

    const cov = await archive.coverage('BTCUSDT-PERP.OKX', clock, clock + 12_000)
    expect(cov).not.toBeNull()
    expect(cov!.recording).toBe(true)
    expect(cov!.gaps).toEqual([{ from: clock + 2_000, to: clock + 10_000, reason: 'disconnect' }])

    // depthHistory every 2s from t=0 to t=10s: must NOT emit fake snapshots during gap [t+4s, t+6s, t+8s]
    const hist = await archive.depthHistory({
      instrument: 'BTCUSDT-PERP.OKX',
      start: clock,
      end: clock + 10_000,
      step: 2_000,
      group: 1,
      depth: 10,
    })
    expect(hist.map((s) => s.time - clock)).toEqual([0, 2_000, 10_000])
    // Grouped by 1: bids 100.0 (5) and 99.5 -> floor(99.5)=99 (3)
    expect(hist[0].bids).toEqual([
      { price: 100, amount: 5 },
      { price: 99, amount: 3 },
    ])
    expect(hist[1].bids[0]).toEqual({ price: 100, amount: 8 })
    expect(hist[2].bids).toEqual([{ price: 101, amount: 4 }])

    // events() returns explicit gap marker
    const stream = await archive.events('BTCUSDT-PERP.OKX', clock, clock + 10_000)
    expect(stream!.events.map((e) => e.kind)).toEqual(['book', 'book', 'gap', 'book'])
    expect(stream!.events[2]).toEqual({
      kind: 'gap',
      from: clock + 2_000,
      to: clock + 10_000,
      reason: 'disconnect',
    })

    await archive.close()

    // Reopen on disk and verify persistence survived close()
    const store2 = createBooksStore({ dir: root, readOnly: () => false })
    const archive2 = createBookArchive({ store: store2, settings, now: () => clock + 20_000 })
    const persisted = await archive2.depthHistory({
      instrument: 'BTCUSDT-PERP.OKX',
      start: clock,
      end: clock + 10_000,
      step: 2_000,
    })
    expect(persisted.map((s) => s.time - clock)).toEqual([0, 2_000, 10_000])
    await archive2.close()
  })

  it('evicts oldest days beyond retention or cap without ever deleting today', () => {
    const today = 20_820
    const files = [
      { instrument: 'BTC', day: today - 8, bytes: 300 },
      { instrument: 'BTC', day: today - 3, bytes: 600 },
      { instrument: 'BTC', day: today - 1, bytes: 600 },
      { instrument: 'BTC', day: today, bytes: 900 },
    ]
    const dropped = expiredBookFiles(files, { days: 7, capBytes: 1_000 }, today)
    // day -8 dropped by age; day -3 and day -1 dropped by cap (900 <= 1000); today kept
    expect(dropped.map((f) => f.day)).toEqual([today - 8, today - 3, today - 1])
  })
})
