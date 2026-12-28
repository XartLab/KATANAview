// SPDX-License-Identifier: AGPL-3.0-only
// 本地仓库的文件格式：DBN v3（databento/dbn，Apache-2.0，规范 2026-11-06 读自 rust/dbn/src，提交 a776930；只照规范写，没有搬代码），
// 外面套 zstd 多帧、帧前带索引帧。依据与取舍见决策记录 0045，基准与崩溃实验见 #1621。
//
// 文件 = 第 0 帧 + 若干「索引帧 + 数据帧」：
// - 第 0 帧：普通 zstd 帧，只放 DBN 元数据头。文件以 zstd 魔数开头，官方 dbn 命令行只看开头 4 个字节认压缩，所以不能把索引帧放在最前（#1621 第一版就踩了）。
// - 索引帧：zstd 的「可跳过帧」（魔数 0x184D2A50），zstd 解码器忽略它，官方 Rust 读取器显式开了多帧解码（rust/dbn/src/decode/zstd.rs），
//   所以官方工具读得了整个文件。里面写下面那个数据帧的时间范围、行数、压缩后字节数，再加本仓库要的：这一帧覆盖的请求区间 [cover_from, cover_to)、
//   来源、取得时间、数量刻度、标志。没有数据的区间也写一个 0 行的索引帧（后面不跟数据帧），否则「当天没成交」与「还没取过」分不开。
// - 数据帧：一个 zstd 帧，解压后是定长记录（ohlcv 每条 56 字节：16 字节记录头 + open、high、low、close 四个 i64 + volume u64）。
//   开 zstd 内容校验（Node 默认关，ZSTD_c_checksumFlag 要显式开）：#1621 实测翻一位，开了抓到 298/300（另 2 次翻在没有影响的位），没开只抓到 18/300。
// - 扩展帧（可选）：主动买入量 x_buy_volume（标准 ohlcv 的扩展字段，DBN 的 56 字节记录放不下，所以不进记录）。放在数据帧后面，也是 zstd 的可跳过帧
//   （魔数 0x184D2A51），里面是一个开内容校验的 zstd 帧，解压后每行一个 u64（按这一帧的数量刻度缩放，同 volume）；这一行没有买入量记 u64::MAX。
//   官方工具忽略可跳过帧，所以照样只读得到标准的 ohlcv 列。整帧都没有买入量就不写扩展帧；长度记在索引帧的 extLen 里。
// 读文件必须按帧解：Node 内置的 zstd 对多帧只解第一帧、对残缺帧不报错（#1621 实测）。

import { endianness } from 'node:os'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { INT64_MAX, INT64_MIN, UINT64_MAX } from '@katanaview/market/wire/standard/fixed'
import { RTYPE, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'

export class WarehouseFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WarehouseFormatError'
  }
}

/** 仓库里落盘的 schema。DBN 的 Schema 枚举值（用在元数据头里，不是记录的 rtype；#1621 用官方解码器核对过 ohlcv-1m 是 6、ohlcv-1d 是 8）。 */
export type StoredSchema = OhlcvSchemaName | 'trades'
const DBN_SCHEMA_ID: Readonly<Record<StoredSchema, number>> = {
  trades: 4,
  'ohlcv-1s': 5,
  'ohlcv-1m': 6,
  'ohlcv-1h': 7,
  'ohlcv-1d': 8,
}

export const OHLCV_RECORD_LEN = 56
const SYMBOL_CSTR_LEN = 71 // DBN v3 元数据里符号的定长字符串长度
export const MAX_SYMBOL_LEN = SYMBOL_CSTR_LEN - 1

/** zstd 压缩级别。#1621 实测：3 级对 9 级只多 4.4% 体积，19 级省 11.5% 但慢 44 倍。 */
const ZSTD_LEVEL = 3
export const compress = (raw: Buffer): Buffer =>
  zstdCompressSync(raw, {
    params: { [constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL, [constants.ZSTD_c_checksumFlag]: 1 },
  })

// ---------- 元数据头（第 0 帧） ----------

/** 元数据头：DBN v3 的固定部分加一个符号。end 写「未定」（u64::MAX）：文件一直在追加，写死会过时（#1621）。 */
function encodeMetadata(schema: StoredSchema, dataset: string, symbol: string, start: bigint): Buffer {
  if (!/^[\x20-\x7e]+$/.test(symbol) || symbol.length > MAX_SYMBOL_LEN)
    throw new WarehouseFormatError(`symbol is not ASCII or longer than ${MAX_SYMBOL_LEN}: ${symbol}`)
  if (!/^[\x20-\x7e]{1,16}$/.test(dataset))
    throw new WarehouseFormatError(`dataset must be 1-16 ASCII chars: ${dataset}`)
  const symbology = 4 + SYMBOL_CSTR_LEN + 4 + 4 + 4 // 符号数与符号、partial、not_found、mappings 的计数
  let body = 100 + 4 + symbology
  body += body % 8 ? 8 - (body % 8) : 0 // 元数据长度按 8 字节对齐
  const buf = Buffer.alloc(8 + body)
  let o = buf.write('DBN', 0, 'ascii')
  buf[o++] = 3
  buf.writeUInt32LE(body, o)
  buf.write(dataset, 8, 'ascii')
  o = 8 + 16
  o = buf.writeUInt16LE(DBN_SCHEMA_ID[schema], o)
  o = buf.writeBigUInt64LE(start, o)
  o = buf.writeBigUInt64LE(UINT64_MAX, o) // end 未定
  o = buf.writeBigUInt64LE(UINT64_MAX, o) // limit 空
  buf[o++] = 1 // stype_in：raw_symbol
  buf[o++] = 1 // stype_out
  buf[o++] = 0 // ts_out
  o = buf.writeUInt16LE(SYMBOL_CSTR_LEN, o)
  o += 53 // 保留
  o = buf.writeUInt32LE(0, o) // schema_definition_length（v3 没有定义）
  o = buf.writeUInt32LE(1, o) // 符号数
  buf.write(symbol, o, 'ascii')
  return buf
}

// ---------- 记录 ----------

const U32_MAX = 0xffff_ffff

/** 品种 id 换成记录头里的数字 id：FNV-1a 32 位。DBN 的 instrument_id 是 u32，我们的品种 id 是字符串，仓库里一个文件只有一个品种，撞了也不影响读。 */
export function numericInstrumentId(instrument: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < instrument.length; i++) hash = Math.imul(hash ^ instrument.charCodeAt(i), 0x01000193) >>> 0
  return hash
}

const POW10 = Array.from({ length: 10 }, (_, i) => 10n ** BigInt(i))

/** 这些成交量最少要几位小数才能原样存（数量落盘是 u64 整数，按品种的精度缩放；定点是 1e-9，所以位数 0 到 9）。 */
export function minQtyDecimals(volumes: Iterable<bigint>): number {
  let decimals = 0
  for (const volume of volumes) {
    while (decimals < 9 && volume % POW10[9 - decimals] !== 0n) decimals++
    if (decimals === 9) break
  }
  return decimals
}

function checkRange(name: string, value: bigint, low: bigint, high: bigint) {
  if (value < low || value > high) throw new WarehouseFormatError(`${name} out of range: ${value}`)
}

/**
 * 记录打成定长的字节。数量按 qtyDecimals 位小数缩放成 u64：除不尽（比这个精度还细）或超出 u64 都抛错，不截断（#1623 已定的第 4 条）。
 * 价格要在 i64 里（i64::MAX 是「未定义」，ohlcv 不许）。成交额 x_amount 这一版不存（标准里它是 ohlcv 的扩展字段，DBN 没有，56 字节的记录放不下）。
 */
export function packOhlcv(
  schema: OhlcvSchemaName,
  records: readonly RecordOf<OhlcvSchemaName>[],
  qtyDecimals: number,
): Buffer {
  const out = Buffer.alloc(records.length * OHLCV_RECORD_LEN)
  const unit = POW10[9 - qtyDecimals]
  const rtype = RTYPE[schema]
  let at = 0
  for (const record of records) {
    if (record.hd.rtype !== rtype) throw new WarehouseFormatError(`rtype ${record.hd.rtype} is not ${schema}`)
    if (record.x_amount !== undefined) throw new WarehouseFormatError('x_amount is not stored in version 1')
    const id = numericInstrumentId(record.hd.instrument)
    checkRange('ts_event', record.hd.ts_event, 0n, UINT64_MAX - 1n)
    if (record.volume % unit !== 0n)
      throw new WarehouseFormatError(`volume ${record.volume} is finer than ${qtyDecimals} decimals`)
    const volume = record.volume / unit
    checkRange('volume', volume, 0n, UINT64_MAX)
    out[at] = OHLCV_RECORD_LEN / 4
    out[at + 1] = rtype
    out.writeUInt16LE(0, at + 2) // publisher_id：一个文件一个场所，场所在元数据头的 dataset 里
    out.writeUInt32LE(id, at + 4)
    out.writeBigUInt64LE(record.hd.ts_event, at + 8)
    let o = at + 16
    for (const price of [record.open, record.high, record.low, record.close]) {
      checkRange('price', price, INT64_MIN, INT64_MAX - 1n)
      o = out.writeBigInt64LE(price, o)
    }
    out.writeBigUInt64LE(volume, o)
    at += OHLCV_RECORD_LEN
  }
  return out
}

export const EXT_SKIP_MAGIC = 0x184d2a51

/**
 * 主动买入量的扩展帧：可跳过帧头（魔数、长度）加一个开校验的 zstd 帧；没有任何一行带买入量就返回空（不写扩展帧）。
 * 缩放同 volume；比刻度细、超出 u64（含 u64::MAX，它是「没有」的标记）都抛错。
 */
function packBuyVolumeFrame(records: readonly RecordOf<OhlcvSchemaName>[], qtyDecimals: number): Buffer {
  if (!records.some((r) => r.x_buy_volume !== undefined)) return Buffer.alloc(0)
  const unit = POW10[9 - qtyDecimals]
  const raw = Buffer.alloc(records.length * 8)
  records.forEach((record, i) => {
    const buy = record.x_buy_volume
    if (buy === undefined) return void raw.writeBigUInt64LE(BUY_ABSENT, i * 8)
    if (buy % unit !== 0n) throw new WarehouseFormatError(`x_buy_volume ${buy} is finer than ${qtyDecimals} decimals`)
    checkRange('x_buy_volume', buy / unit, 0n, UINT64_MAX - 1n)
    raw.writeBigUInt64LE(buy / unit, i * 8)
  })
  const body = compress(raw)
  const out = Buffer.alloc(8 + body.length)
  out.writeUInt32LE(EXT_SKIP_MAGIC, 0)
  out.writeUInt32LE(body.length, 4)
  body.copy(out, 8)
  return out
}

function unpackBuyVolumeFrame(ext: Buffer, rows: number): BigUint64Array {
  if (ext.readUInt32LE(0) !== EXT_SKIP_MAGIC || ext.readUInt32LE(4) !== ext.length - 8)
    throw new WarehouseFormatError('bad extension frame header')
  const raw = zstdDecompressSync(ext.subarray(8))
  if (raw.length !== rows * 8)
    throw new WarehouseFormatError('extension frame row count does not match the index frame')
  // 拷一份对齐的内存再当 u64 视图：不经过 bigint
  return new BigUint64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
}

/**
 * 一批 ohlcv 的列式形状（读路径的快路径）：每列一个 TypedArray，ts 与价格是 i64（1e-9 定点），volume 是落盘时的 u64 整数，
 * 每行带自己的数量刻度（qtyDecimals，各帧可以不同）。图表、回放、批量回补、缺口检测都读这个，不给每条记录造 bigint 或对象；
 * bigint 记录只在对外的 request / subscribe 接口、一致性套件与账目边界上用 columnsToRecords 按需转换（决策记录 0045）。
 * 这一版没有 x_amount 列（成交额不落盘，见 packOhlcv）。buy 是主动买入量列（x_buy_volume，同 volume 的缩放；没有这一列就是都没有，
 * 有这一列时没有值的行是 BUY_ABSENT）。
 */
export type OhlcvColumns = {
  rows: number
  ts: BigInt64Array
  open: BigInt64Array
  high: BigInt64Array
  low: BigInt64Array
  close: BigInt64Array
  volume: BigUint64Array
  buy?: BigUint64Array
  qtyDecimals: Uint8Array
}

/** buy 列里「这一行没有主动买入量」的标记：u64::MAX（真值落盘前会查在它以下）。 */
export const BUY_ABSENT = UINT64_MAX

export const emptyColumns = (rows = 0): OhlcvColumns => ({
  rows,
  ts: new BigInt64Array(rows),
  open: new BigInt64Array(rows),
  high: new BigInt64Array(rows),
  low: new BigInt64Array(rows),
  close: new BigInt64Array(rows),
  volume: new BigUint64Array(rows),
  qtyDecimals: new Uint8Array(rows),
})

// 列的拷贝按 32 位一半一半搬（小端），不经过 bigint：一条记录 14 个 32 位字，ts 在字 2、3，open 到 close 在字 4 到 11，volume 在字 12、13。
// 平台不是小端就拒绝（x86、ARM 的 Node 都是小端）。
if (endianness() !== 'LE') throw new WarehouseFormatError('big-endian platforms are not supported')

/** 定长的字节解成列。长度、记录头的长度字与 rtype 不对都抛错（这一帧当坏帧处理）。 */
export function unpackOhlcvColumns(schema: OhlcvSchemaName, raw: Buffer, qtyDecimals: number): OhlcvColumns {
  if (raw.length % OHLCV_RECORD_LEN !== 0)
    throw new WarehouseFormatError('record area is not a whole number of records')
  const rows = raw.length / OHLCV_RECORD_LEN
  const rtype = RTYPE[schema]
  // 视图要 4 字节对齐；解压出来的 Buffer 可能落在池里的奇怪偏移上，那就拷一份。
  const aligned = raw.byteOffset % 4 === 0 ? raw : Buffer.from(raw)
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, raw.length / 4)
  const out = emptyColumns(rows)
  const ts = new Uint32Array(out.ts.buffer)
  const prices = [out.open, out.high, out.low, out.close].map((column) => new Uint32Array(column.buffer))
  const volume = new Uint32Array(out.volume.buffer)
  for (let i = 0; i < rows; i++) {
    const at = i * OHLCV_RECORD_LEN
    if (raw[at] !== OHLCV_RECORD_LEN / 4 || raw[at + 1] !== rtype)
      throw new WarehouseFormatError(`bad record header at byte ${at}`)
    const w = i * 14
    ts[2 * i] = words[w + 2]
    ts[2 * i + 1] = words[w + 3]
    for (let p = 0; p < 4; p++) {
      prices[p][2 * i] = words[w + 4 + 2 * p]
      prices[p][2 * i + 1] = words[w + 5 + 2 * p]
    }
    volume[2 * i] = words[w + 12]
    volume[2 * i + 1] = words[w + 13]
  }
  out.qtyDecimals.fill(qtyDecimals)
  return out
}

/** 拼几列（按顺序首尾相接）。 */
export function concatColumns(parts: readonly OhlcvColumns[]): OhlcvColumns {
  if (parts.length === 1) return parts[0]
  const rows = parts.reduce((sum, part) => sum + part.rows, 0)
  const out = emptyColumns(rows)
  if (parts.some((part) => part.buy)) out.buy = new BigUint64Array(rows).fill(BUY_ABSENT)
  let at = 0
  for (const part of parts) {
    for (const key of ['ts', 'open', 'high', 'low', 'close', 'volume', 'qtyDecimals'] as const)
      (out[key] as Uint8Array).set(part[key] as Uint8Array, at)
    if (part.buy) out.buy?.set(part.buy, at)
    at += part.rows
  }
  return out
}

/** 按行号取一段：返回原数组上的视图，不拷贝（调用方不改它）。 */
export function sliceColumns(columns: OhlcvColumns, from: number, to: number): OhlcvColumns {
  if (from === 0 && to === columns.rows) return columns
  return {
    rows: to - from,
    ts: columns.ts.subarray(from, to),
    open: columns.open.subarray(from, to),
    high: columns.high.subarray(from, to),
    low: columns.low.subarray(from, to),
    close: columns.close.subarray(from, to),
    volume: columns.volume.subarray(from, to),
    ...(columns.buy ? { buy: columns.buy.subarray(from, to) } : {}),
    qtyDecimals: columns.qtyDecimals.subarray(from, to),
  }
}

/** 第一个 ts 不小于 target 的行号（二分；ts 升序）。 */
export function lowerBound(ts: BigInt64Array, target: bigint): number {
  let low = 0
  let high = ts.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (ts[mid] < target) low = mid + 1
    else high = mid
  }
  return low
}

/**
 * 按 ts 升序并去重（同一个 ts 后来的行替换先来的，「灌两次不变」与「最后一根被替换」靠它）。
 * 绝大多数读已经是严格升序，一遍检查就返回原对象，不拷贝。
 */
export function sortedUnique(columns: OhlcvColumns): OhlcvColumns {
  const ts = columns.ts
  const words = new Uint32Array(ts.buffer, ts.byteOffset, ts.length * 2)
  let ascending = true
  for (let i = 1; i < columns.rows && ascending; i++) {
    const hi = words[2 * i + 1]
    const prevHi = words[2 * i - 1]
    ascending = hi > prevHi || (hi === prevHi && words[2 * i] > words[2 * i - 2])
  }
  if (ascending) return columns
  const order = Array.from({ length: columns.rows }, (_, i) => i).sort((a, b) =>
    ts[a] < ts[b] ? -1 : ts[a] > ts[b] ? 1 : a - b,
  )
  const keep = order.filter((row, i) => i === order.length - 1 || ts[order[i + 1]] !== ts[row])
  const out = emptyColumns(keep.length)
  if (columns.buy) out.buy = new BigUint64Array(keep.length)
  keep.forEach((row, i) => {
    for (const key of ['ts', 'open', 'high', 'low', 'close', 'volume', 'qtyDecimals'] as const)
      (out[key] as Uint8Array)[i] = (columns[key] as Uint8Array)[row]
    if (columns.buy && out.buy) out.buy[i] = columns.buy[row]
  })
  return out
}

/**
 * 每行 ts_event 落在第几个 UTC 日（自纪元起的天数）。按 32 位一半一半拼成双精度再除，不经过 bigint：
 * 纳秒时间戳超过 2^53，低位可能差几百纳秒，但 K 线的开盘时间至少是整秒，离日界线不会近到被这点误差推过去。
 */
export function utcDays(columns: OhlcvColumns): Float64Array {
  const words = new Uint32Array(columns.ts.buffer, columns.ts.byteOffset, columns.rows * 2)
  const out = new Float64Array(columns.rows)
  for (let i = 0; i < columns.rows; i++) out[i] = Math.floor((words[2 * i + 1] * 4294967296 + words[2 * i]) / 86_400e9)
  return out
}

/** 列换成 bigint 记录：只在对外的接口、一致性套件与账目边界上用（快路径不用）。 */
export function columnsToRecords(
  schema: OhlcvSchemaName,
  instrument: string,
  columns: OhlcvColumns,
): RecordOf<OhlcvSchemaName>[] {
  const rtype = RTYPE[schema]
  const out: RecordOf<OhlcvSchemaName>[] = []
  for (let i = 0; i < columns.rows; i++)
    out.push({
      hd: { rtype, ts_event: BigInt.asUintN(64, columns.ts[i]), instrument },
      open: columns.open[i],
      high: columns.high[i],
      low: columns.low[i],
      close: columns.close[i],
      volume: columns.volume[i] * POW10[9 - columns.qtyDecimals[i]],
      ...(columns.buy && columns.buy[i] !== BUY_ABSENT
        ? { x_buy_volume: columns.buy[i] * POW10[9 - columns.qtyDecimals[i]] }
        : {}),
    } as RecordOf<OhlcvSchemaName>)
  return out
}

// ---------- 帧 ----------

const SKIP_MAGIC = 0x184d2a50
const INDEX_TAG = 0x5844494b // 'KIDX'，小端
export const INDEX_LEN = 92
/** 索引帧整个的字节数：可跳过帧头 8 字节（魔数、长度）加 88 字节的索引。 */
export const INDEX_FRAME_LEN = 8 + INDEX_LEN
/** 帧标志位：这一帧是「暂定」的（最后一根可能没收完），更新时整帧换掉；它的区间不算覆盖。 */
export const FRAME_OPEN = 1
const SOURCE_LEN = 32

export type FrameIndex = {
  /** 数据帧里第一条与最后一条的 ts_event；没有数据的帧是 0。 */
  first: bigint
  last: bigint
  rows: number
  /** 压缩后的数据帧字节数；没有数据的帧是 0（后面不跟数据帧）。 */
  dataLen: number
  /** 这次请求覆盖的 [coverFrom, coverTo)（纳秒）；暂定的帧两者相等，没有覆盖。 */
  coverFrom: bigint
  coverTo: bigint
  /** 取得时间（纳秒，墙钟）。 */
  fetchedAt: bigint
  source: string
  flags: number
  /** 数量按几位小数缩放成 u64。 */
  qtyDecimals: number
  /** 数据帧后面的扩展帧（主动买入量）整个的字节数，含 8 字节帧头；没有扩展帧是 0。 */
  extLen: number
}

export function encodeIndex(index: FrameIndex): Buffer {
  const buf = Buffer.alloc(INDEX_FRAME_LEN)
  buf.writeUInt32LE(SKIP_MAGIC, 0)
  buf.writeUInt32LE(INDEX_LEN, 4)
  buf.writeUInt32LE(INDEX_TAG, 8)
  buf.writeBigUInt64LE(index.first, 12)
  buf.writeBigUInt64LE(index.last, 20)
  buf.writeUInt32LE(index.rows, 28)
  buf.writeUInt32LE(index.dataLen, 32)
  buf.writeBigUInt64LE(index.coverFrom, 36)
  buf.writeBigUInt64LE(index.coverTo, 44)
  buf.writeBigUInt64LE(index.fetchedAt, 52)
  if (!/^[\x21-\x7e]{1,32}$/.test(index.source)) throw new WarehouseFormatError(`bad source id: ${index.source}`)
  buf.write(index.source, 60, SOURCE_LEN, 'ascii')
  buf[8 + 84] = index.flags
  buf[8 + 85] = index.qtyDecimals
  buf.writeUInt32LE(index.extLen, 8 + 86)
  return buf
}

/** 读一个索引帧；魔数不对是 null（不是索引帧），字段不合理抛错。 */
export function decodeIndex(buf: Buffer): FrameIndex | null {
  if (buf.length < INDEX_FRAME_LEN) return null
  if (buf.readUInt32LE(0) !== SKIP_MAGIC || buf.readUInt32LE(4) !== INDEX_LEN || buf.readUInt32LE(8) !== INDEX_TAG)
    return null
  const end = buf.indexOf(0, 60)
  const index: FrameIndex = {
    first: buf.readBigUInt64LE(12),
    last: buf.readBigUInt64LE(20),
    rows: buf.readUInt32LE(28),
    dataLen: buf.readUInt32LE(32),
    coverFrom: buf.readBigUInt64LE(36),
    coverTo: buf.readBigUInt64LE(44),
    fetchedAt: buf.readBigUInt64LE(52),
    source: buf.toString('ascii', 60, end < 0 || end > 60 + SOURCE_LEN ? 60 + SOURCE_LEN : end),
    flags: buf[8 + 84],
    qtyDecimals: buf[8 + 85],
    extLen: buf.readUInt32LE(8 + 86),
  }
  if (
    index.qtyDecimals > 9 ||
    (index.rows === 0) !== (index.dataLen === 0) ||
    (index.rows === 0 && index.extLen !== 0) ||
    index.coverTo < index.coverFrom
  )
    throw new WarehouseFormatError('index frame fields are inconsistent')
  return index
}

/** 索引帧开头的 12 个字节：可跳过帧魔数、长度、'KIDX'。第 0 帧（元数据）的长度就是它第一次出现的位置（压缩数据里出现这 12 个字节的概率约 2^-96）。 */
export const INDEX_PATTERN = Buffer.from([0x50, 0x2a, 0x4d, 0x18, INDEX_LEN, 0, 0, 0, 0x4b, 0x49, 0x44, 0x58])

export type FrameInput = {
  records: readonly RecordOf<OhlcvSchemaName>[]
  coverFrom: bigint
  coverTo: bigint
  fetchedAt: bigint
  source: string
  flags: number
  qtyDecimals: number
}

/** 一个「索引帧 + 数据帧」的字节（没有记录就只有索引帧）。追加时一次 write 写完，被杀留下的残尾靠索引帧里的长度发现。 */
export function encodeFrame(schema: OhlcvSchemaName, input: FrameInput): Buffer {
  const { records } = input
  const data = records.length ? compress(packOhlcv(schema, records, input.qtyDecimals)) : Buffer.alloc(0)
  if (data.length > U32_MAX) throw new WarehouseFormatError('data frame too large')
  const ext = packBuyVolumeFrame(records, input.qtyDecimals)
  const index = encodeIndex({
    first: records.length ? records[0].hd.ts_event : 0n,
    last: records.length ? records[records.length - 1].hd.ts_event : 0n,
    rows: records.length,
    dataLen: data.length,
    coverFrom: input.coverFrom,
    coverTo: input.coverTo,
    fetchedAt: input.fetchedAt,
    source: input.source,
    flags: input.flags,
    qtyDecimals: input.qtyDecimals,
    extLen: ext.length,
  })
  return Buffer.concat([index, data, ext])
}

/** 文件的开头：第 0 帧（元数据）。创建文件时后面立刻接第一个索引帧（整个文件临时文件加 rename 一次写成），所以任何文件里都找得到第一个索引帧。 */
export function encodeFileHead(schema: StoredSchema, dataset: string, instrument: string, start: bigint): Buffer {
  return compress(encodeMetadata(schema, dataset, instrument, start))
}

/** 解一个数据帧成列。zstd 校验不对、长度不是整条记录、行数对不上索引帧都抛错，调用方丢这一帧。 */
export function decodeFrame(schema: OhlcvSchemaName, data: Buffer, index: FrameIndex, ext?: Buffer): OhlcvColumns {
  // 0 行的覆盖帧没有数据字节（encodeFrame）。不拿空字节去解压：Node 22 解空输入回空，Node 26 抛「unexpected end of file」
  // （2026-11-13 本机实测 v26.12.1），仓库体检会把正常的空覆盖帧报成解不开。
  const raw = data.length === 0 ? Buffer.alloc(0) : zstdDecompressSync(data)
  const columns = unpackOhlcvColumns(schema, raw, index.qtyDecimals)
  if (columns.rows !== index.rows) throw new WarehouseFormatError('row count does not match the index frame')
  if (index.extLen) {
    if (!ext || ext.length !== index.extLen)
      throw new WarehouseFormatError('extension frame is shorter than its index says')
    columns.buy = unpackBuyVolumeFrame(ext, columns.rows)
  }
  return columns
}
