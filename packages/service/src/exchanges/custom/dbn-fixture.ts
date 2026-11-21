// SPDX-License-Identifier: AGPL-3.0-only
// 测试用的 DBN 字节（#2258 第 5 步）：按 databento/dbn 的记录布局（docs.rs/dbn 的 record.rs，2026-11-21 读）另写的一份编码器，
// 不和 dbn-read.ts 共用代码；2026-11-21 用官方 Python 包 databento-dbn 解过它写的 trades、mbp-1、ohlcv-1m，逐字段一致（PR #2262 的审查评论）。

import { constants, zstdCompressSync } from 'node:zlib'

export const SCHEMA_ID = { 'mbp-1': 1, trades: 4, 'ohlcv-1s': 5, 'ohlcv-1m': 6, 'ohlcv-1h': 7, 'ohlcv-1d': 8 } as const
export const RTYPE_ID = {
  trades: 0,
  'mbp-1': 1,
  'ohlcv-1s': 0x20,
  'ohlcv-1m': 0x21,
  'ohlcv-1h': 0x22,
  'ohlcv-1d': 0x23,
} as const

/** 元数据头：'DBN'、版本、长度（不含前 8 字节）、dataset（16 字节）、schema（u16）；其余补 0。 */
export function metadata(schemaId: number, version = 3, length = 128): Buffer {
  const buf = Buffer.alloc(8 + length)
  buf.write('DBN', 0, 'ascii')
  buf[3] = version
  buf.writeUInt32LE(length, 4)
  buf.write('XDEM.TRADES', 8, 'ascii')
  buf.writeUInt16LE(schemaId, 8 + 16)
  return buf
}

function header(buf: Buffer, rtype: number, tsEvent: bigint) {
  buf[0] = buf.length / 4
  buf[1] = rtype
  buf.writeUInt16LE(1, 2)
  buf.writeUInt32LE(42, 4)
  buf.writeBigUInt64LE(tsEvent, 8)
}

export type OhlcvRow = {
  ts: bigint
  open: bigint
  high: bigint
  low: bigint
  close: bigint
  volume: bigint
}
export function ohlcv(schema: 'ohlcv-1s' | 'ohlcv-1m' | 'ohlcv-1h' | 'ohlcv-1d', row: OhlcvRow): Buffer {
  const buf = Buffer.alloc(56)
  header(buf, RTYPE_ID[schema], row.ts)
  buf.writeBigInt64LE(row.open, 16)
  buf.writeBigInt64LE(row.high, 24)
  buf.writeBigInt64LE(row.low, 32)
  buf.writeBigInt64LE(row.close, 40)
  buf.writeBigUInt64LE(row.volume, 48)
  return buf
}

export type TradeRow = { ts: bigint; price: bigint; size: number; side: string; sequence: number; recv?: bigint }
export function trade(row: TradeRow): Buffer {
  const buf = Buffer.alloc(48)
  header(buf, RTYPE_ID.trades, row.ts)
  buf.writeBigInt64LE(row.price, 16)
  buf.writeUInt32LE(row.size, 24)
  buf.write('T', 28, 'ascii')
  buf.write(row.side, 29, 'ascii')
  buf[30] = 0
  buf[31] = 0
  buf.writeBigUInt64LE(row.recv ?? row.ts, 32)
  buf.writeInt32LE(0, 40)
  buf.writeUInt32LE(row.sequence, 44)
  return buf
}

export type BookRow = { ts: bigint; bid: bigint; ask: bigint; bidSize: number; askSize: number; sequence: number }
export function mbp1(row: BookRow): Buffer {
  const buf = Buffer.alloc(80)
  header(buf, RTYPE_ID['mbp-1'], row.ts)
  buf.writeBigInt64LE(0x7fff_ffff_ffff_ffffn, 16) // 价格未定义
  buf.writeUInt32LE(0, 24)
  buf.write('N', 28, 'ascii')
  buf.write('N', 29, 'ascii')
  buf[30] = 128 // LAST
  buf.writeBigUInt64LE(row.ts, 32)
  buf.writeUInt32LE(row.sequence, 44)
  buf.writeBigInt64LE(row.bid, 48)
  buf.writeBigInt64LE(row.ask, 56)
  buf.writeUInt32LE(row.bidSize, 64)
  buf.writeUInt32LE(row.askSize, 68)
  buf.writeUInt32LE(3, 72)
  buf.writeUInt32LE(4, 76)
  return buf
}

/** 一个带校验的 zstd 帧（dbn 命令行写的 .dbn.zst 就是一帧）。 */
export const zstdFrame = (bytes: Buffer): Buffer =>
  zstdCompressSync(bytes, { params: { [constants.ZSTD_c_checksumFlag]: 1 } })

/** 可跳过帧（魔数 0x184D2A50）：解码器要略过。 */
export function skippable(payload: Buffer): Buffer {
  const buf = Buffer.alloc(8 + payload.length)
  buf.writeUInt32LE(0x184d2a50, 0)
  buf.writeUInt32LE(payload.length, 4)
  payload.copy(buf, 8)
  return buf
}
