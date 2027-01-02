// SPDX-License-Identifier: AGPL-3.0-only
import { crc32, zstdDecompressSync } from 'node:zlib'
import type { BookGapReason } from '@katanaview/market/wire/book-archive'
import { WarehouseFormatError, compress } from './dbn.ts'

// 本地盘口仓库的帧格式（#4040）：
// 每帧 = 72 字节定长帧头（含魔数、时间/序号范围、缺口元数据、CRC32）+ zstd 3 级带内容校验的列式数据载荷。
// 扫覆盖与缺口只需顺序读 72 字节帧头，不解压数据；断尾或位翻转由帧头 CRC32 与 zstd 校验拦截。
// 价格用 1e-9 定点整数（同 DBN 与 trade-frames.ts），数量按 qtyDecimals 位小数缩成非负整数，size = 0 表示该价位撤空删除。

export const BOOK_FRAME_MAGIC = Buffer.from('KBOOK01\0', 'ascii')
export const BOOK_FRAME_HEADER_LEN = 72

export const BOOK_FLAG_SNAPSHOT_START = 1
export const BOOK_FLAG_PRECEDED_BY_GAP = 2

export const BOOK_EVENT_SNAPSHOT = 1
export const BOOK_EVENT_GAP_BOUNDARY = 2

export const GAP_REASON_NONE = 0
export const GAP_REASON_DISCONNECT = 1
export const GAP_REASON_SEQ_GAP = 2
export const GAP_REASON_CHECKSUM = 3
export const GAP_REASON_RESTART = 4

export function encodeGapReason(reason: BookGapReason | null | undefined): number {
  switch (reason) {
    case 'disconnect':
      return GAP_REASON_DISCONNECT
    case 'seq_gap':
      return GAP_REASON_SEQ_GAP
    case 'checksum':
      return GAP_REASON_CHECKSUM
    case 'restart':
      return GAP_REASON_RESTART
    default:
      return GAP_REASON_NONE
  }
}

export function decodeGapReason(code: number): BookGapReason | null {
  switch (code) {
    case GAP_REASON_DISCONNECT:
      return 'disconnect'
    case GAP_REASON_SEQ_GAP:
      return 'seq_gap'
    case GAP_REASON_CHECKSUM:
      return 'checksum'
    case GAP_REASON_RESTART:
      return 'restart'
    default:
      return null
  }
}

/** 单个盘口档位变更或快照行。priceFixed 是 1e-9 定点整数；sizeScaled 是按 decimals 位小数缩放的整数（0 表示该档清空）。 */
export type BookLevelRow = {
  priceFixed: number
  sizeScaled: number
  side: 0 | 1 // 0 = bid, 1 = ask
}

/** 一条盘口事件（整本快照或增量更新）。 */
export type BookEventRow = {
  time: number
  seq: number
  snapshot: boolean
  levels: readonly BookLevelRow[]
}

export type BookFrameHeader = {
  firstTime: number
  lastTime: number
  firstSeq: number
  lastSeq: number
  gapFrom: number
  eventCount: number
  levelCount: number
  dataLen: number
  flags: number
  gapReason: BookGapReason | null
  qtyDecimals: number
}

export type BookFrameInput = {
  decimals: number
  events: readonly BookEventRow[]
  /** 这帧之前是否发生过缺口（断线 / 跳号 / 校验失败 / 重启），gapFrom 为断档开始时间（ms）。 */
  precededByGap?: { from: number; reason: BookGapReason }
}

export type DecodedBookFrame = {
  header: BookFrameHeader
  eventTimes: Float64Array
  eventSeqs: Float64Array
  eventFlags: Uint8Array
  eventLevelCounts: Uint32Array
  pricesFixed: Float64Array
  sizesScaled: Float64Array
  sides: Uint8Array
}

export function encodeBookFrame(input: BookFrameInput): Buffer {
  const { events, decimals, precededByGap } = input
  if (events.length === 0) throw new WarehouseFormatError('a book frame needs at least one event')
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9)
    throw new WarehouseFormatError(`invalid book qty decimals: ${decimals}`)

  let levelCount = 0
  let firstTime = Infinity
  let lastTime = -Infinity
  for (const ev of events) {
    if (!Number.isSafeInteger(ev.time) || ev.time < 0) throw new WarehouseFormatError(`invalid book time: ${ev.time}`)
    if (!Number.isSafeInteger(ev.seq)) throw new WarehouseFormatError(`invalid book seq: ${ev.seq}`)
    firstTime = Math.min(firstTime, ev.time)
    lastTime = Math.max(lastTime, ev.time)
    levelCount += ev.levels.length
  }

  const eventCount = events.length
  const payloadLen = eventCount * (8 + 8 + 1 + 4) + levelCount * (8 + 8 + 1)
  const raw = Buffer.allocUnsafe(payloadLen)

  const tsOff = 0
  const seqOff = tsOff + eventCount * 8
  const flagOff = seqOff + eventCount * 8
  const countOff = flagOff + eventCount
  const pxOff = countOff + eventCount * 4
  const szOff = pxOff + levelCount * 8
  const sideOff = szOff + levelCount * 8

  let lvl = 0
  for (let i = 0; i < eventCount; i++) {
    const ev = events[i]
    raw.writeBigInt64LE(BigInt(ev.time), tsOff + i * 8)
    raw.writeBigInt64LE(BigInt(ev.seq), seqOff + i * 8)
    let evFlag = ev.snapshot ? BOOK_EVENT_SNAPSHOT : 0
    if (i === 0 && precededByGap) evFlag |= BOOK_EVENT_GAP_BOUNDARY
    raw[flagOff + i] = evFlag
    raw.writeUInt32LE(ev.levels.length, countOff + i * 4)
    for (const row of ev.levels) {
      if (!Number.isSafeInteger(row.priceFixed) || row.priceFixed <= 0)
        throw new WarehouseFormatError(`invalid book price: ${row.priceFixed}`)
      if (!Number.isSafeInteger(row.sizeScaled) || row.sizeScaled < 0)
        throw new WarehouseFormatError(`invalid book size: ${row.sizeScaled}`)
      raw.writeBigInt64LE(BigInt(row.priceFixed), pxOff + lvl * 8)
      raw.writeBigUInt64LE(BigInt(row.sizeScaled), szOff + lvl * 8)
      raw[sideOff + lvl] = row.side
      lvl++
    }
  }

  const data = compress(raw)
  const header = Buffer.alloc(BOOK_FRAME_HEADER_LEN)
  BOOK_FRAME_MAGIC.copy(header, 0)
  header.writeBigInt64LE(BigInt(firstTime), 8)
  header.writeBigInt64LE(BigInt(lastTime), 16)
  header.writeBigInt64LE(BigInt(events[0].seq), 24)
  header.writeBigInt64LE(BigInt(events[eventCount - 1].seq), 32)
  header.writeBigInt64LE(BigInt(precededByGap ? precededByGap.from : 0), 40)
  header.writeUInt32LE(eventCount, 48)
  header.writeUInt32LE(levelCount, 52)
  header.writeUInt32LE(data.length, 56)
  let flags = 0
  if (events[0].snapshot) flags |= BOOK_FLAG_SNAPSHOT_START
  if (precededByGap) flags |= BOOK_FLAG_PRECEDED_BY_GAP
  header[60] = flags
  header[61] = encodeGapReason(precededByGap?.reason)
  header[62] = decimals
  header[63] = 0
  header.writeUInt32LE(crc32(header.subarray(0, 64)), 64)
  header.writeUInt32LE(0, 68)

  return Buffer.concat([header, data])
}

export function decodeBookFrameHeader(buf: Buffer): BookFrameHeader | null {
  if (buf.length < BOOK_FRAME_HEADER_LEN) return null
  if (!buf.subarray(0, 8).equals(BOOK_FRAME_MAGIC)) return null
  const expectedCrc = buf.readUInt32LE(64)
  if (crc32(buf.subarray(0, 64)) !== expectedCrc) return null
  const firstTime = Number(buf.readBigInt64LE(8))
  const lastTime = Number(buf.readBigInt64LE(16))
  const firstSeq = Number(buf.readBigInt64LE(24))
  const lastSeq = Number(buf.readBigInt64LE(32))
  const gapFrom = Number(buf.readBigInt64LE(40))
  const eventCount = buf.readUInt32LE(48)
  const levelCount = buf.readUInt32LE(52)
  const dataLen = buf.readUInt32LE(56)
  const flags = buf[60]
  const gapReason = decodeGapReason(buf[61])
  const qtyDecimals = buf[62]
  if (qtyDecimals > 9 || eventCount === 0 || dataLen === 0 || lastTime < firstTime) return null
  return {
    firstTime,
    lastTime,
    firstSeq,
    lastSeq,
    gapFrom,
    eventCount,
    levelCount,
    dataLen,
    flags,
    gapReason,
    qtyDecimals,
  }
}

export function decodeBookFrame(header: BookFrameHeader, compressed: Buffer): DecodedBookFrame {
  if (compressed.length !== header.dataLen) throw new WarehouseFormatError('book frame data truncated')
  const raw = zstdDecompressSync(compressed)
  const { eventCount, levelCount } = header
  const expectedLen = eventCount * 21 + levelCount * 17
  if (raw.length !== expectedLen)
    throw new WarehouseFormatError(`book payload size mismatch: ${raw.length} != ${expectedLen}`)

  const tsOff = 0
  const seqOff = tsOff + eventCount * 8
  const flagOff = seqOff + eventCount * 8
  const countOff = flagOff + eventCount
  const pxOff = countOff + eventCount * 4
  const szOff = pxOff + levelCount * 8
  const sideOff = szOff + levelCount * 8

  const eventTimes = new Float64Array(eventCount)
  const eventSeqs = new Float64Array(eventCount)
  const eventFlags = new Uint8Array(eventCount)
  const eventLevelCounts = new Uint32Array(eventCount)
  let totalCheck = 0
  for (let i = 0; i < eventCount; i++) {
    eventTimes[i] = Number(raw.readBigInt64LE(tsOff + i * 8))
    eventSeqs[i] = Number(raw.readBigInt64LE(seqOff + i * 8))
    eventFlags[i] = raw[flagOff + i]
    const cnt = raw.readUInt32LE(countOff + i * 4)
    eventLevelCounts[i] = cnt
    totalCheck += cnt
  }
  if (totalCheck !== levelCount) throw new WarehouseFormatError('book event level sum mismatch')

  const pricesFixed = new Float64Array(levelCount)
  const sizesScaled = new Float64Array(levelCount)
  const sides = new Uint8Array(levelCount)
  for (let i = 0; i < levelCount; i++) {
    pricesFixed[i] = Number(raw.readBigInt64LE(pxOff + i * 8))
    sizesScaled[i] = Number(raw.readBigUInt64LE(szOff + i * 8))
    sides[i] = raw[sideOff + i]
  }

  return { header, eventTimes, eventSeqs, eventFlags, eventLevelCounts, pricesFixed, sizesScaled, sides }
}
