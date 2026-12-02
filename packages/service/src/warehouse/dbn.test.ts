// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { OHLCV_INTERVAL_NS, type RecordOf } from '@katanaview/market/wire/standard/records'
import {
  BUY_ABSENT,
  INDEX_FRAME_LEN,
  columnsToRecords,
  concatColumns,
  decodeFrame,
  decodeIndex,
  encodeFrame,
  minQtyDecimals,
  numericInstrumentId,
  packOhlcv,
  sliceColumns,
  sortedUnique,
  unpackOhlcvColumns,
  utcDays,
  type FrameIndex,
  type OhlcvColumns,
} from './dbn.ts'
import { makeBars } from './test-support.ts'

// 文件格式的单元：记录的打包与解包、数量刻度、帧索引、内容校验。

const ID = '600519.XSHG'
const T0 = Date.UTC(2026, 5, 1)

const decodeOf = (records: readonly RecordOf<'ohlcv-1m'>[]) => {
  const frame = frameOf(records)
  const index = decodeIndex(frame.subarray(0, INDEX_FRAME_LEN))!
  const data = frame.subarray(INDEX_FRAME_LEN, INDEX_FRAME_LEN + index.dataLen)
  return decodeFrame(
    'ohlcv-1m',
    data,
    index,
    index.extLen ? frame.subarray(INDEX_FRAME_LEN + index.dataLen) : undefined,
  )
}
const frameOf = (records: readonly RecordOf<'ohlcv-1m'>[], qtyDecimals = 0) =>
  encodeFrame('ohlcv-1m', {
    records,
    coverFrom: 0n,
    coverTo: 1n << 62n,
    fetchedAt: 7n,
    source: 'test',
    flags: 0,
    qtyDecimals,
  })

describe('记录的打包', () => {
  it('打包再解成列、再转回记录，逐项相等', () => {
    const bars = makeBars('ohlcv-1m', ID, T0, 50, 3) as RecordOf<'ohlcv-1m'>[]
    const columns = unpackOhlcvColumns('ohlcv-1m', packOhlcv('ohlcv-1m', bars, 0), 0)
    expect(columnsToRecords('ohlcv-1m', ID, columns)).toEqual(bars)
  })

  it('小数数量按位数缩放；比位数还细的、超出 u64 的报错', () => {
    const [bar] = makeBars('ohlcv-1m', ID, T0, 1, 3, 1n) as RecordOf<'ohlcv-1m'>[]
    bar.volume = 1_500_000_000n // 1.5
    expect(() => packOhlcv('ohlcv-1m', [bar], 0)).toThrow(/finer/)
    const columns = unpackOhlcvColumns('ohlcv-1m', packOhlcv('ohlcv-1m', [bar], 1), 1)
    expect(columns.volume[0]).toBe(15n)
    expect(columnsToRecords('ohlcv-1m', ID, columns)[0].volume).toBe(1_500_000_000n)
    bar.volume = 2n ** 64n * 1_000_000_000n
    expect(() => packOhlcv('ohlcv-1m', [bar], 0)).toThrow(/out of range/)
  })

  it('最少几位小数：整数 0 位，0.000000001 要 9 位', () => {
    expect(minQtyDecimals([5_000_000_000n, 12_000_000_000n])).toBe(0)
    expect(minQtyDecimals([1_500_000_000n])).toBe(1)
    expect(minQtyDecimals([1n])).toBe(9)
    expect(minQtyDecimals([])).toBe(0)
  })

  it('x_amount、错的 rtype、越界的价格不存', () => {
    const [bar] = makeBars('ohlcv-1m', ID, T0, 1, 3) as RecordOf<'ohlcv-1m'>[]
    expect(() => packOhlcv('ohlcv-1m', [{ ...bar, x_amount: 1n }], 0)).toThrow(/x_amount/)
    expect(() => packOhlcv('ohlcv-1d', [bar], 0)).toThrow(/rtype/)
    expect(() => packOhlcv('ohlcv-1m', [{ ...bar, high: 2n ** 63n - 1n }], 0)).toThrow(/out of range/)
  })

  it('品种 id 的数字形式稳定（FNV-1a）', () => {
    expect(numericInstrumentId('')).toBe(0x811c9dc5)
    expect(numericInstrumentId(ID)).toBe(numericInstrumentId(ID))
    expect(numericInstrumentId(ID)).not.toBe(numericInstrumentId('000001.XSHE'))
  })
})

describe('列式', () => {
  const columnsOf = (ts: number[]): OhlcvColumns => {
    const bars = ts.map((t, i) => ({
      ...(makeBars('ohlcv-1m', ID, T0, 1, i + 1)[0] as RecordOf<'ohlcv-1m'>),
      hd: { rtype: 0x21 as const, ts_event: BigInt(t), instrument: ID },
    }))
    return unpackOhlcvColumns('ohlcv-1m', packOhlcv('ohlcv-1m', bars, 0), 0)
  }

  it('升序的原样返回（不拷贝）；乱序、重复的排序并让后来的行替换先来的', () => {
    const sorted = columnsOf([1, 2, 3])
    expect(sortedUnique(sorted)).toBe(sorted)
    const messy = columnsOf([3, 1, 2, 1])
    const out = sortedUnique(messy)
    expect(Array.from(out.ts)).toEqual([1n, 2n, 3n])
    expect(out.close[0]).toBe(messy.close[3]) // ts=1 有两行，第 4 行是后来的
  })

  it('每行落在第几个 UTC 日', () => {
    const day = 86_400_000_000_000
    const columns = columnsOf([0, day - 1000, day, 20_000 * day + 5_000_000_000])
    expect(Array.from(utcDays(columns))).toEqual([0, 0, 1, 20_000])
  })
})

describe('帧与索引', () => {
  it('索引帧写进去再读回来，字段不丢', () => {
    const bars = makeBars('ohlcv-1m', ID, T0, 10, 4) as RecordOf<'ohlcv-1m'>[]
    const frame = encodeFrame('ohlcv-1m', {
      records: bars,
      coverFrom: 11n,
      coverTo: 22n,
      fetchedAt: 33n,
      source: 'ashare',
      flags: 1,
      qtyDecimals: 3,
    })
    const index = decodeIndex(frame.subarray(0, INDEX_FRAME_LEN))!
    expect(index).toMatchObject({
      first: bars[0].hd.ts_event,
      last: bars[9].hd.ts_event,
      rows: 10,
      coverFrom: 11n,
      coverTo: 22n,
      fetchedAt: 33n,
      source: 'ashare',
      flags: 1,
      qtyDecimals: 3,
    })
    expect(index.dataLen).toBe(frame.length - INDEX_FRAME_LEN)
  })

  it('主动买入量落在数据帧后面的扩展帧里：往返无损，索引帧记着长度，没有买入量的行读回来还是没有', () => {
    const bars = makeBars('ohlcv-1m', ID, T0, 50, 5, 1_000_000_000n, true) as RecordOf<'ohlcv-1m'>[]
    delete bars[3].x_buy_volume // 一部分行没有
    const frame = frameOf(bars)
    const index = decodeIndex(frame.subarray(0, INDEX_FRAME_LEN))!
    expect(index.extLen).toBeGreaterThan(8)
    expect(frame.length).toBe(INDEX_FRAME_LEN + index.dataLen + index.extLen)
    const ext = frame.subarray(INDEX_FRAME_LEN + index.dataLen)
    expect(ext.readUInt32LE(0)).toBe(0x184d2a51) // 也是可跳过帧，官方工具忽略它
    const columns = decodeFrame(
      'ohlcv-1m',
      frame.subarray(INDEX_FRAME_LEN, INDEX_FRAME_LEN + index.dataLen),
      index,
      ext,
    )
    expect(columns.buy).toBeDefined()
    expect(columnsToRecords('ohlcv-1m', ID, columns)).toEqual(bars)
  })

  it('整帧都没有买入量就不写扩展帧；扩展帧被截断或翻位都抛错', () => {
    const plain = frameOf(makeBars('ohlcv-1m', ID, T0, 20, 5) as RecordOf<'ohlcv-1m'>[])
    expect(decodeIndex(plain.subarray(0, INDEX_FRAME_LEN))!.extLen).toBe(0)
    const bars = makeBars('ohlcv-1m', ID, T0, 200, 5, 1_000_000_000n, true) as RecordOf<'ohlcv-1m'>[]
    const frame = frameOf(bars)
    const index = decodeIndex(frame.subarray(0, INDEX_FRAME_LEN))!
    const data = frame.subarray(INDEX_FRAME_LEN, INDEX_FRAME_LEN + index.dataLen)
    const ext = frame.subarray(INDEX_FRAME_LEN + index.dataLen)
    expect(() => decodeFrame('ohlcv-1m', data, index, ext.subarray(0, ext.length - 1))).toThrow(/extension/)
    expect(() => decodeFrame('ohlcv-1m', data, index)).toThrow(/extension/)
    let detected = 0
    for (let at = 12; at < ext.length; at += 7) {
      const flipped = Buffer.from(ext)
      flipped[at] ^= 0x10
      try {
        decodeFrame('ohlcv-1m', data, index, flipped)
      } catch {
        detected++
      }
    }
    expect(detected).toBeGreaterThan(ext.length / 7 - 3)
  })

  it('买入量比数量刻度还细、或大到 u64 装不下，写的时候抛错，不截断', () => {
    const [bar] = makeBars('ohlcv-1m', ID, T0, 1, 5) as RecordOf<'ohlcv-1m'>[]
    expect(() => frameOf([{ ...bar, x_buy_volume: 1n }], 0)).toThrow(/finer/)
    expect(() => frameOf([{ ...bar, x_buy_volume: 2n ** 64n * 1_000_000_000n }], 0)).toThrow(/out of range/)
  })

  it('列拼接、切片、去重都带着买入量列（有的帧没有这一列，那些行记没有）', () => {
    const withBuy = decodeOf(makeBars('ohlcv-1m', ID, T0, 3, 1, 1_000_000_000n, true) as RecordOf<'ohlcv-1m'>[])
    const without = decodeOf(makeBars('ohlcv-1m', ID, T0 + 3 * 60_000, 2, 2) as RecordOf<'ohlcv-1m'>[])
    const all = concatColumns([withBuy, without])
    expect(all.buy?.length).toBe(5)
    expect(Array.from(all.buy!.subarray(3))).toEqual([BUY_ABSENT, BUY_ABSENT])
    expect(sliceColumns(all, 1, 4).buy).toEqual(all.buy!.subarray(1, 4))
    const shuffled = concatColumns([without, withBuy])
    const sorted = sortedUnique(shuffled)
    expect(Array.from(sorted.ts)).toEqual(Array.from(all.ts))
    expect(sorted.buy).toEqual(all.buy)
  })

  it('0 行的帧只有索引帧', () => {
    const frame = frameOf([])
    expect(frame.length).toBe(INDEX_FRAME_LEN)
    expect(decodeIndex(frame)).toMatchObject({ rows: 0, dataLen: 0 })
  })

  it('索引帧是 zstd 的可跳过帧（魔数 0x184D2A50），长度字段是 92', () => {
    const frame = frameOf(makeBars('ohlcv-1m', ID, T0, 3, 1) as RecordOf<'ohlcv-1m'>[])
    expect(frame.readUInt32LE(0)).toBe(0x184d2a50)
    expect(frame.readUInt32LE(4)).toBe(92)
  })

  it('数据帧开了 zstd 内容校验（帧头描述字节的第 2 位），翻任何一位都不会悄悄读出不同的数据', () => {
    const bars = makeBars('ohlcv-1m', ID, T0, 400, 9) as RecordOf<'ohlcv-1m'>[]
    const frame = frameOf(bars)
    const data = frame.subarray(INDEX_FRAME_LEN)
    const index = decodeIndex(frame.subarray(0, INDEX_FRAME_LEN)) as FrameIndex
    expect(data[4] & 0x04).toBe(0x04)
    const want = columnsToRecords('ohlcv-1m', ID, decodeFrame('ohlcv-1m', data, index))
    expect(want).toEqual(bars)
    let silent = 0
    let detected = 0
    for (let at = 4; at < data.length; at += Math.max(1, Math.floor(data.length / 150))) {
      const flipped = Buffer.from(data)
      flipped[at] ^= 0x10
      try {
        const got = columnsToRecords('ohlcv-1m', ID, decodeFrame('ohlcv-1m', flipped, index))
        if (
          JSON.stringify(got, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) !==
          JSON.stringify(want, (_, v) => (typeof v === 'bigint' ? v.toString() : v))
        )
          silent++
      } catch {
        detected++
      }
    }
    expect(silent).toBe(0)
    expect(detected).toBeGreaterThan(100)
  })

  it('行数对不上索引帧时抛错', () => {
    const frame = frameOf(makeBars('ohlcv-1m', ID, T0, 5, 1) as RecordOf<'ohlcv-1m'>[])
    const index = { ...(decodeIndex(frame.subarray(0, INDEX_FRAME_LEN)) as FrameIndex), rows: 6 }
    expect(() => decodeFrame('ohlcv-1m', frame.subarray(INDEX_FRAME_LEN), index)).toThrow(/row count/)
  })

  it('0 行的覆盖帧（只有索引帧、数据帧是空的）解出 0 行，不去解压空字节', () => {
    expect(decodeOf([]).rows).toBe(0)
  })

  it('周期表没被改动：1 分钟线是 60 秒', () => {
    expect(OHLCV_INTERVAL_NS['ohlcv-1m']).toBe(60_000_000_000n)
  })
})
