// SPDX-License-Identifier: AGPL-3.0-only
import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createBooksStore } from './books-store.ts'
import { safeSegment } from './layout.ts'

describe('books-store', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'katana-books-store-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('persists across UTC days, tracks explicit gaps, and rewinds to snapshot keyframe on read', async () => {
    const store = createBooksStore({ dir: root, readOnly: () => false })
    const inst = 'BTCUSDT-PERP.OKX'
    const day1 = Date.UTC(2027, 0, 1, 23, 59, 50)
    const day2 = Date.UTC(2027, 0, 2, 0, 0, 10)

    await store.append({
      instrument: inst,
      decimals: 2,
      events: [
        {
          time: day1,
          seq: 1,
          snapshot: true,
          levels: [
            { priceFixed: 95_000_000_000_000, sizeScaled: 1000, side: 0 },
            { priceFixed: 95_001_000_000_000, sizeScaled: 2000, side: 1 },
          ],
        },
      ],
    })
    await store.append({
      instrument: inst,
      decimals: 2,
      events: [
        {
          time: day1 + 5_000,
          seq: 2,
          snapshot: false,
          levels: [{ priceFixed: 95_000_000_000_000, sizeScaled: 1500, side: 0 }],
        },
      ],
    })
    await store.append({
      instrument: inst,
      decimals: 2,
      precededByGap: { from: day1 + 5_000, reason: 'disconnect' },
      events: [
        {
          time: day2,
          seq: 50,
          snapshot: true,
          levels: [{ priceFixed: 95_100_000_000_000, sizeScaled: 900, side: 0 }],
        },
      ],
    })

    const summary = await store.summary(inst)
    expect(summary.runs).toEqual([
      { from: day1, to: day1 + 5_000 },
      { from: day2, to: day2 },
    ])
    expect(summary.gaps).toEqual([{ from: day1 + 5_000, to: day2, reason: 'disconnect' }])

    // Reading starting at the delta timestamp must still rewind to the day1 snapshot frame
    const frames: number[] = []
    await store.read(inst, day1 + 4_000, day1 + 6_000, (f) => frames.push(f.header.firstTime))
    expect(frames).toEqual([day1, day1 + 5_000])

    const days = await store.days()
    expect(days).toHaveLength(2)
    await store.dropDay(inst, days[0].day)
    expect(await store.days()).toHaveLength(1)
  })

  it('truncates torn tail bytes left by a crash without losing earlier complete frames', async () => {
    const store1 = createBooksStore({ dir: root, readOnly: () => false })
    const inst = 'ETHUSDT-PERP.OKX'
    const t0 = Date.UTC(2027, 0, 2, 1, 0, 0)

    await store1.append({
      instrument: inst,
      decimals: 2,
      events: [
        {
          time: t0,
          seq: 10,
          snapshot: true,
          levels: [{ priceFixed: 3_000_000_000_000, sizeScaled: 500, side: 0 }],
        },
      ],
    })
    await store1.idle()

    // Simulate torn crash write appended to the day file
    const file = join(root, 'data', 'books', safeSegment(inst), '2027-01-02.book.zst')
    await appendFile(file, Buffer.from([0x4b, 0x42, 0x4f, 0x4f, 0x4b, 0x00, 0x01, 0x02]))

    const store2 = createBooksStore({ dir: root, readOnly: () => false })
    const summary = await store2.summary(inst)
    expect(summary.runs).toEqual([{ from: t0, to: t0 }])
    expect(summary.gaps).toEqual([])
  })
})
