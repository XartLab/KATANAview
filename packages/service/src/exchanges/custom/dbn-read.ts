// SPDX-License-Identifier: AGPL-3.0-only
// 读用户给的 DBN 文件（#2258 第 5 步）：Databento 的 DBN（databento/dbn，Apache-2.0；记录布局 2026-11-21 读自 docs.rs/dbn 的 record.rs，
// 只照布局写，没有搬代码），v1、v2、v3 的 ohlcv-*、trades（TradeMsg）、mbp-1 的布局相同，所以一并认；文件可以是 zstd 压缩的（.dbn.zst）或原样。
// 和 warehouse/dbn.ts 不同：那里写的是本仓库自己的带索引帧的文件，这里读的是别人（Databento、dbn 命令行）写的标准文件，不假设有索引帧。
// 数量：DBN 的 size（u32）与 volume（u64）是整数个单位（Databento 的约定），换成 1e-9 定点时乘 1e9；价格本来就是 1e-9 定点，原样。
// 2026-11-21 与官方 Python 包 databento-dbn（Apache-2.0）互验过 trades、mbp-1、ohlcv-1m（v1、v2、v3，含 zstd）：它写的文件这里读出来逐字段一致，
// 这里的测试编码器（dbn-fixture.ts）写的文件它也读得出、逐字段一致（PR #2262 的审查评论）。测试用的字节仍是按同一份布局另写的编码器造的。

import { zstdDecompressSync } from 'node:zlib'
import { ACTIONS, FLAGS, RTYPE, SIDES, type RecordOf, type SchemaName } from '@katanaview/market/wire/standard/records'
import { DataSourceError } from '@katanaview/market/wire/standard/source'
import { FIXED_SCALE, UNDEF_PRICE } from '@katanaview/market/wire/standard/fixed'

const ZSTD_MAGIC = 0xfd2fb528
const SKIPPABLE_LOW = 0x184d2a50
const U64_MAX = 0xffff_ffff_ffff_ffffn

/**
 * zstd 文件按帧解开再拼起来：Node 内置的解压对多帧只解第一帧（warehouse/dbn.ts 的注释，#1621 实测），所以自己找帧的边界。
 * 帧格式照 zstd 规范（RFC 8878）：魔数、帧头描述符、若干块（3 字节块头，最后一块标志，类型，大小）、可选的内容校验 4 字节；可跳过帧（魔数 0x184D2A5x）整个略过。
 */
export function unzstd(input: Buffer): Buffer {
  const parts: Buffer[] = []
  let at = 0
  while (at < input.length) {
    if (at + 4 > input.length) throw new DataSourceError('unavailable', 'zstd 文件的末尾不是完整的帧')
    const magic = input.readUInt32LE(at)
    if ((magic & 0xffff_fff0) >>> 0 === SKIPPABLE_LOW) {
      at += 8 + input.readUInt32LE(at + 4)
      continue
    }
    if (magic !== ZSTD_MAGIC) throw new DataSourceError('unavailable', 'zstd 文件里有认不出的帧')
    const end = frameEnd(input, at)
    parts.push(zstdDecompressSync(input.subarray(at, end)))
    at = end
  }
  return Buffer.concat(parts)
}

function frameEnd(input: Buffer, start: number): number {
  let at = start + 4
  const descriptor = input[at++]!
  const singleSegment = (descriptor & 0x20) !== 0
  const checksum = (descriptor & 0x04) !== 0
  const dictionary = [0, 1, 2, 4][descriptor & 0x03]!
  const contentFlag = descriptor >> 6
  const contentSize = contentFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][contentFlag]!
  at += (singleSegment ? 0 : 1) + dictionary + contentSize
  for (;;) {
    if (at + 3 > input.length) throw new DataSourceError('unavailable', 'zstd 帧不完整')
    const header = input[at]! | (input[at + 1]! << 8) | (input[at + 2]! << 16)
    const last = (header & 1) === 1
    const type = (header >> 1) & 3
    const size = header >> 3
    at += 3 + (type === 1 ? 1 : size)
    if (last) break
  }
  at += checksum ? 4 : 0
  if (at > input.length) throw new DataSourceError('unavailable', 'zstd 帧不完整')
  return at
}

/** 元数据头里的 Schema 枚举值（用官方解码器核对过 ohlcv 的，见 warehouse/dbn.ts；trades 与 mbp-1 照 DBN 的 Schema 枚举）。 */
const DBN_SCHEMA_ID: Partial<Record<SchemaName, number>> = {
  'mbp-1': 1,
  trades: 4,
  'ohlcv-1s': 5,
  'ohlcv-1m': 6,
  'ohlcv-1h': 7,
  'ohlcv-1d': 8,
}
/** 混合 schema 的文件在头里写 u16 最大值。 */
const MIXED_SCHEMA = 0xffff

const RECORD_LEN: Partial<Record<SchemaName, number>> = {
  'mbp-1': 80,
  trades: 48,
  'ohlcv-1s': 56,
  'ohlcv-1m': 56,
  'ohlcv-1h': 56,
  'ohlcv-1d': 56,
}

const char = (value: number) => String.fromCharCode(value)

export function isDbnSchema(schema: string): boolean {
  return schema in RECORD_LEN
}

/** 一个 DBN 文件的内容 → 这个 schema 的记录（升序由调用方排）；整个文件必须是这一个 schema。 */
export function decodeDbn(file: Buffer, schema: SchemaName, instrument: string): RecordOf<SchemaName>[] {
  const length = RECORD_LEN[schema]
  const schemaId = DBN_SCHEMA_ID[schema]
  if (length === undefined || schemaId === undefined)
    throw new DataSourceError('unavailable', `DBN 文件这一版读不了 ${schema}`)
  const data = file.length >= 4 && file.readUInt32LE(0) === ZSTD_MAGIC ? unzstd(file) : file
  if (data.length < 8 || data.toString('ascii', 0, 3) !== 'DBN')
    throw new DataSourceError('unavailable', '不是 DBN 文件（开头不是 DBN）')
  const version = data[3]!
  if (version < 1 || version > 3)
    throw new DataSourceError('unavailable', `DBN 版本 ${version} 这一版不认（认 1 到 3）`)
  const metadataLength = data.readUInt32LE(4)
  const start = 8 + metadataLength
  if (start > data.length) throw new DataSourceError('unavailable', 'DBN 元数据头不完整')
  const headerSchema = data.readUInt16LE(8 + 16)
  if (headerSchema !== schemaId && headerSchema !== MIXED_SCHEMA)
    throw new DataSourceError(
      'unavailable',
      `DBN 文件的 schema 编号是 ${headerSchema}，配置声明的是 ${schema}（${schemaId}）`,
    )
  const rtype = RTYPE[schema as keyof typeof RTYPE]
  const out: RecordOf<SchemaName>[] = []
  // 记录头里的 instrument_id（u32，偏移 4）：配置一个文件对一个品种（路径模板里的 {code}），记录都记成这个品种；
  // Databento 按父代码或多个代码下载的文件里有好几个 instrument_id，混着读会把别的合约的成交当成这个品种的，所以拒绝。
  let instrumentId: number | null = null
  for (let at = start; at < data.length;) {
    const size = data[at]! * 4
    if (size < 16 || at + size > data.length)
      throw new DataSourceError('unavailable', `DBN 第 ${out.length} 条记录不完整`)
    if (data[at + 1] !== rtype) {
      // 混合文件里别的 schema 的记录（如符号映射、系统消息）略过；单一 schema 的文件里出现别的 rtype 就是文件不对。
      if (headerSchema !== MIXED_SCHEMA)
        throw new DataSourceError('unavailable', `DBN 文件里有 rtype ${data[at + 1]}，不是 ${schema}`)
      at += size
      continue
    }
    if (size !== length)
      throw new DataSourceError('unavailable', `DBN ${schema} 记录长度是 ${size} 字节，应该是 ${length}`)
    const id = data.readUInt32LE(at + 4)
    if (instrumentId === null) instrumentId = id
    else if (id !== instrumentId)
      throw new DataSourceError(
        'unavailable',
        `DBN 文件里有不止一个品种（instrument_id ${instrumentId} 与 ${id}，第 ${out.length} 条）：一个文件只放一个品种，先按品种拆开`,
      )
    out.push(recordOf(schema, data, at, instrument))
    at += size
  }
  return out
}

const unit = (value: number | bigint) => BigInt(value) * FIXED_SCALE

function recordOf(schema: SchemaName, data: Buffer, at: number, instrument: string): RecordOf<SchemaName> {
  const ts_event = data.readBigUInt64LE(at + 8)
  const hd = { rtype: data[at + 1]!, ts_event, instrument }
  const price = (offset: number, allowUndefined: boolean) => {
    const value = data.readBigInt64LE(at + offset)
    if (value === UNDEF_PRICE && !allowUndefined) throw new DataSourceError('unavailable', 'DBN 记录的价格是「未定义」')
    return value
  }
  if (schema.startsWith('ohlcv'))
    return {
      hd,
      open: price(16, false),
      high: price(24, false),
      low: price(32, false),
      close: price(40, false),
      volume: unit(data.readBigUInt64LE(at + 48)),
    } as RecordOf<SchemaName>
  const action = char(data[at + 28]!)
  const side = char(data[at + 29]!)
  if (!(SIDES as readonly string[]).includes(side))
    throw new DataSourceError('unavailable', `DBN 记录的 side ${JSON.stringify(side)} 认不出`)
  const recv = data.readBigUInt64LE(at + 32)
  // ts_recv 是「未定义」时同别的源：用 ts_event 并带 BAD_TS_RECV。
  const flags = data[at + 30]! | (recv === U64_MAX ? FLAGS.BAD_TS_RECV : 0)
  const common = {
    hd,
    size: unit(data.readUInt32LE(at + 24)),
    side,
    flags,
    depth: data[at + 31]!,
    ts_recv: recv === U64_MAX ? ts_event : recv,
    sequence: data.readUInt32LE(at + 44),
  }
  if (schema === 'trades') {
    if (action !== 'T')
      throw new DataSourceError('unavailable', `DBN 成交记录的 action 是 ${JSON.stringify(action)}，应该是 T`)
    return { ...common, price: price(16, false), action: 'T' } as RecordOf<SchemaName>
  }
  if (!(ACTIONS as readonly string[]).includes(action))
    throw new DataSourceError('unavailable', `DBN 记录的 action ${JSON.stringify(action)} 认不出`)
  return {
    ...common,
    price: price(16, true),
    action,
    levels: [
      {
        bid_px: price(48, true),
        ask_px: price(56, true),
        bid_sz: unit(data.readUInt32LE(at + 64)),
        ask_sz: unit(data.readUInt32LE(at + 68)),
        bid_ct: data.readUInt32LE(at + 72),
        ask_ct: data.readUInt32LE(at + 76),
      },
    ],
  } as RecordOf<SchemaName>
}
