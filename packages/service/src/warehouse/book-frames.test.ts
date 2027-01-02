// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  BOOK_EVENT_GAP_BOUNDARY,
  BOOK_EVENT_SNAPSHOT,
  BOOK_FLAG_PRECEDED_BY_GAP,
  BOOK_FLAG_SNAPSHOT_START,
  BOOK_FRAME_HEADER_LEN,
  decodeBookFrame,
  decodeBookFrameHeader,
  encodeBookFrame,
} from './book-frames.ts'

describe('book-frames', () => {
  it('encodes and decodes snapshot + delta events with gap metadata losslessly', () => {
    const encoded = encodeBookFrame({
      decimals: 3,
      precededByGap: { from: 1_700_000_000_000, reason: 'seq_gap' },
      events: [
        {
          time: 1_700_000_010_000,
          seq: 100,
          snapshot: true,
          levels: [
            { priceFixed: 90_000_500_000_000, sizeScaled: 12_500, side: 0 },
            { priceFixed: 90_001_000_000_000, sizeScaled: 8_250, side: 1 },
          ],
        },
        {
          time: 1_700_000_010_500,
          seq: 101,
          snapshot: false,
          levels: [{ priceFixed: 90_000_500_000_000, sizeScaled: 0, side: 0 }],
        },
      ],
    })

    const header = decodeBookFrameHeader(encoded)
    expect(header).not.toBeNull()
    expect(header!.firstTime).toBe(1_700_000_010_000)
    expect(header!.lastTime).toBe(1_700_000_010_500)
    expect(header!.firstSeq).toBe(100)
    expect(header!.lastSeq).toBe(101)
    expect(header!.gapFrom).toBe(1_700_000_000_000)
    expect(header!.gapReason).toBe('seq_gap')
    expect(header!.flags).toBe(BOOK_FLAG_SNAPSHOT_START | BOOK_FLAG_PRECEDED_BY_GAP)
    expect(header!.qtyDecimals).toBe(3)

    const decoded = decodeBookFrame(header!, encoded.subarray(BOOK_FRAME_HEADER_LEN))
    expect([...decoded.eventTimes]).toEqual([1_700_000_010_000, 1_700_000_010_500])
    expect([...decoded.eventSeqs]).toEqual([100, 101])
    expect([...decoded.eventFlags]).toEqual([BOOK_EVENT_SNAPSHOT | BOOK_EVENT_GAP_BOUNDARY, 0])
    expect([...decoded.eventLevelCounts]).toEqual([2, 1])
    expect([...decoded.pricesFixed]).toEqual([90_000_500_000_000, 90_001_000_000_000, 90_000_500_000_000])
    expect([...decoded.sizesScaled]).toEqual([12_500, 8_250, 0])
    expect([...decoded.sides]).toEqual([0, 1, 0])
  })

  it('rejects corrupted header CRC and corrupted compressed payload', () => {
    const encoded = encodeBookFrame({
      decimals: 2,
      events: [
        {
          time: 1_700_000_000_000,
          seq: 1,
          snapshot: true,
          levels: [{ priceFixed: 100_000_000_000, sizeScaled: 500, side: 0 }],
        },
      ],
    })

    const badHead = Buffer.from(encoded)
    badHead[12] ^= 0xff
    expect(decodeBookFrameHeader(badHead)).toBeNull()

    const header = decodeBookFrameHeader(encoded)!
    const badBody = Buffer.from(encoded.subarray(BOOK_FRAME_HEADER_LEN))
    badBody[badBody.length - 1] ^= 0x01
    expect(() => decodeBookFrame(header, badBody)).toThrow()
  })
})
