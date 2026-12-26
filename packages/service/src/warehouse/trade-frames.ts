// SPDX-License-Identifier: AGPL-3.0-only
import { crc32, zstdDecompressSync } from 'node:zlib'
import { FLAGS } from '@katanaview/market/wire/standard/records'
import {
  EXT_SKIP_MAGIC,
  WarehouseFormatError,
  compress,
  encodeIndex,
  numericInstrumentId,
  type FrameIndex,
} from './dbn.ts'

// 逐笔在仓库里的帧（决策记录 0045 的「逐笔」一节，#1786）：外壳与 K 线一样（索引帧 + 数据帧 + 扩展帧），数据帧是标准的 DBN TradeMsg
// （48 字节，databento/dbn rust/dbn/src/record.rs，schema trades = 4，rtype 0），官方工具读得了。
// 成交号放在扩展帧里：帧头 8 字节之后先是不压缩的 firstId、lastId（扫索引时直接读，不解压）、一个 u32 校验（盖住整个索引帧和这两个号：数据帧与下面的 zstd 帧自带校验，
// 索引帧没有，时间、小数位数坏一位照样读得通，量就错了），再是一个 zstd 帧，每行一个 u32「这一行盖住几个成交号」。
// 一帧里的成交号必须首尾相接：第一行盖住 firstId 起的几个，最后一行盖到 lastId。所以两帧之间差不差号一眼看得出，缺口按号认，不按时间猜。
//
// 为什么一行会盖住几个号：OKX 的实时 trades 频道把同一张吃单在同一价位的几笔合成一条（tradeId 是最后一笔的号，count 是几笔），REST 给的是一笔一条。
// 单笔数量超过 u32 的（PEPE、SHIB、BONK 按币数算动辄几十亿）拆成几条连着的记录：第一条带这一行盖住的号数，后面几条盖 0 个号，读的时候并回一行；
// 官方工具读出来是几条，总量一样。
// 2026-12-26 实测 BTC、ETH 永续各 30 秒：号全部首尾相接，合成的一条与 REST 那几笔的价格、方向、总量全对上（128/128、223/223）。

const TRADE_RECORD_LEN = 48
const WORDS = TRADE_RECORD_LEN / 4
const U32 = 0x1_0000_0000
const MAX_SIZE = 0xffff_ffff
/** 扩展帧开头不压缩的那一段：可跳过帧头 8 字节 + firstId、lastId 各 8 字节 + 校验 4 字节。 */
export const TRADE_EXT_HEAD = 28
const CRC_AT = 24

/** 一行成交。price 是 1e-9 定点的整数（双精度装得下：到 900 万为止都精确）；size 是按 decimals 位小数缩放的整数；count 是这一行盖住几个成交号。 */
export type TradeRow = { id: number; count: number; time: number; price: number; size: number; side: 'buy' | 'sell' }

/** 一批成交的列。id 是每一行最后那个成交号。 */
export type TradeColumnsRaw = {
  rows: number
  id: Float64Array
  time: Float64Array
  price: Float64Array
  size: Float64Array
  /** 1 买，0 卖。 */
  buy: Uint8Array
  decimals: number
}

export type TradeFrameInput = {
  instrument: string
  source: string
  fetchedAt: bigint
  decimals: number
  rows: readonly TradeRow[]
}

/** 一行要写成几条记录。 */
const partsOf = (row: TradeRow) => Math.max(1, Math.ceil(row.size / MAX_SIZE))
/** 这些行写成一帧有多少条记录（索引帧里的 rows）。 */
export const recordCount = (rows: readonly TradeRow[]) => rows.reduce((sum, row) => sum + partsOf(row), 0)

/** 编一帧；行要按成交号升序、首尾相接，时间在同一个 UTC 日里（调用方按日切好）。 */
export function encodeTradeFrame(input: TradeFrameInput): Buffer {
  const { rows } = input
  if (rows.length === 0) throw new WarehouseFormatError('a trade frame needs rows')
  const instrument = numericInstrumentId(input.instrument)
  const records = recordCount(rows)
  const raw = Buffer.alloc(records * TRADE_RECORD_LEN)
  const counts = Buffer.alloc(records * 4)
  let record = 0
  let previous = rows[0].id - rows[0].count
  const firstId = previous + 1
  let low = Infinity
  let high = -Infinity
  for (const row of rows) {
    if (row.id - row.count !== previous) throw new WarehouseFormatError(`trade ids are not contiguous at ${row.id}`)
    previous = row.id
    if (!Number.isInteger(row.size) || row.size < 0 || !Number.isSafeInteger(row.size))
      throw new WarehouseFormatError(`trade size out of range: ${row.size}`)
    low = Math.min(low, row.time)
    high = Math.max(high, row.time)
    const time = BigInt(row.time) * 1_000_000n
    let left = row.size
    for (let part = 0; part < partsOf(row); part++, record++) {
      const size = Math.min(left, MAX_SIZE)
      left -= size
      const at = record * TRADE_RECORD_LEN
      raw[at] = TRADE_RECORD_LEN / 4
      raw.writeUInt32LE(instrument, at + 4)
      raw.writeBigUInt64LE(time, at + 8)
      raw.writeBigInt64LE(BigInt(row.price), at + 16)
      raw.writeUInt32LE(size, at + 24)
      raw[at + 28] = 0x54 // 'T'
      raw[at + 29] = row.side === 'buy' ? 0x42 : 0x41 // 主动买 'B'、主动卖 'A'
      raw[at + 30] = FLAGS.BAD_TS_RECV // 收到的时刻不知道：ts_recv 同 ts_event，标上（records.ts 的 RECV_NOTE）
      raw.writeBigUInt64LE(time, at + 32)
      counts.writeUInt32LE(part === 0 ? row.count : 0, record * 4)
    }
  }
  const data = compress(raw)
  const packed = compress(counts)
  const ext = Buffer.alloc(TRADE_EXT_HEAD + packed.length)
  ext.writeUInt32LE(EXT_SKIP_MAGIC, 0)
  ext.writeUInt32LE(ext.length - 8, 4)
  ext.writeBigUInt64LE(BigInt(firstId), 8)
  ext.writeBigUInt64LE(BigInt(previous), 16)
  packed.copy(ext, TRADE_EXT_HEAD)
  const index = encodeIndex({
    first: BigInt(low) * 1_000_000n,
    last: BigInt(high) * 1_000_000n,
    rows: records,
    dataLen: data.length,
    coverFrom: BigInt(low) * 1_000_000n,
    coverTo: BigInt(high) * 1_000_000n + 1n,
    fetchedAt: input.fetchedAt,
    source: input.source,
    flags: 0,
    qtyDecimals: input.decimals,
    extLen: ext.length,
  })
  ext.writeUInt32LE(crc32(ext.subarray(0, CRC_AT), crc32(index)), CRC_AT)
  return Buffer.concat([index, data, ext])
}

/** 扩展帧开头的成交号区间。 */
export function decodeTradeIds(head: Buffer): { firstId: number; lastId: number } {
  if (head.length < TRADE_EXT_HEAD || head.readUInt32LE(0) !== EXT_SKIP_MAGIC)
    throw new WarehouseFormatError('trade frame has no id range')
  return { firstId: Number(head.readBigUInt64LE(8)), lastId: Number(head.readBigUInt64LE(16)) }
}

/** 索引帧与扩展帧开头的成交号跟写下时是不是一样。 */
export const sameAsWritten = (index: Buffer, head: Buffer) =>
  head.readUInt32LE(CRC_AT) === crc32(head.subarray(0, CRC_AT), crc32(index))

/** 解一帧（数据帧接着扩展帧的字节）。校验、长度、行数、成交号对不上都抛错，调用方当坏帧处理。 */
export function decodeTradeFrame(bytes: Buffer, index: Pick<FrameIndex, 'rows' | 'dataLen' | 'qtyDecimals'>) {
  const raw = zstdDecompressSync(bytes.subarray(0, index.dataLen))
  const ext = bytes.subarray(index.dataLen)
  const { firstId, lastId } = decodeTradeIds(ext)
  const counts = zstdDecompressSync(ext.subarray(TRADE_EXT_HEAD))
  const { rows } = index
  if (raw.length !== rows * TRADE_RECORD_LEN || counts.length !== rows * 4)
    throw new WarehouseFormatError('trade frame row count does not match the index frame')
  const aligned = raw.byteOffset % 4 === 0 ? raw : Buffer.from(raw)
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, rows * WORDS)
  const out: TradeColumnsRaw = {
    rows,
    id: new Float64Array(rows),
    time: new Float64Array(rows),
    price: new Float64Array(rows),
    size: new Float64Array(rows),
    buy: new Uint8Array(rows),
    decimals: index.qtyDecimals,
  }
  let id = firstId - 1
  let row = -1
  for (let i = 0; i < rows; i++) {
    const w = i * WORDS
    const at = i * TRADE_RECORD_LEN
    const side = raw[at + 29]
    if (raw[at] !== TRADE_RECORD_LEN / 4 || raw[at + 1] !== 0 || (side !== 0x42 && side !== 0x41))
      throw new WarehouseFormatError(`bad trade record at byte ${at}`)
    const count = counts.readUInt32LE(i * 4)
    // 盖 0 个号的是上一条的后半截：量并回去。
    if (count === 0 && row >= 0) {
      out.size[row] += words[w + 6]
      continue
    }
    row++
    id += count
    out.id[row] = id
    // 纳秒超过 2^53，拼出来差一百多纳秒；写进去的都是整毫秒，四舍五入就是原值。
    out.time[row] = Math.round((words[w + 3] * U32 + words[w + 2]) / 1e6)
    out.price[row] = (words[w + 5] | 0) * U32 + words[w + 4]
    out.size[row] = words[w + 6]
    out.buy[row] = side === 0x42 ? 1 : 0
  }
  if (id !== lastId) throw new WarehouseFormatError('trade ids do not add up to the index')
  out.rows = row + 1
  return out
}
