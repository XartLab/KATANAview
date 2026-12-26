// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { UINT64_MAX, msToNs } from '@katanaview/market/wire/standard/fixed'
import type { StoredSchema } from './dbn.ts'

// 目录布局（#1621 的调研结论，#1623 定；决策记录 0045）：
//   <数据目录>/warehouse/VERSION                      布局版本，不认识就拒绝打开，不写迁移
//                        .lock                        写入方的进程锁
//                        tmp/                         整文件写的临时文件，和 data/ 在同一个卷上，rename 才是原子的
//                        data/<schema>/<品种>/<分区>.dbn.zst
// 品种目录名用 ~XX 编码（沿用旧历史缓存的写法）（文件系统不安全的字符一一对应编成 ~XX，不撞名、不含路径分隔符与点）。
// 分区只由 ts_event 的 UTC 时刻决定（A 股北京 09:30–15:00 是 UTC 01:30–07:00，落在同一天，不用交易日历）：
// 日线与更粗的一个 all 文件；1 分钟线按年；1 秒线按月；逐笔按 UTC 日（目标是一个文件 0.1–50 MB、行数上万，依据见 #1621 第 3 节）。

/** 品种变成文件名：保留 [A-Za-z0-9_-]，其余的每个 UTF-8 字节编成 ~XX（~ 自己也编），所以一一对应、不含路径分隔符与点。 */
export function safeSegment(text: string): string {
  const encoded = [...Buffer.from(text, 'utf8')]
    .map((byte) => {
      const char = String.fromCharCode(byte)
      return /[A-Za-z0-9_-]/.test(char) ? char : `~${byte.toString(16).padStart(2, '0')}`
    })
    .join('')
  if (encoded.length === 0 || encoded.length > 160) throw new Error('品种名不能当文件名')
  return encoded
}

export const LAYOUT_VERSION = '1'
export const FILE_EXTENSION = '.dbn.zst'

export const dataDir = (root: string) => join(root, 'data')
export const tmpDir = (root: string) => join(root, 'tmp')

export function partitionKey(schema: StoredSchema, tsNs: bigint): string {
  if (schema === 'ohlcv-1d' || schema === 'ohlcv-1h') return 'all'
  const iso = new Date(Number(tsNs / 1_000_000n)).toISOString()
  if (schema === 'trades') return iso.slice(0, 10)
  return schema === 'ohlcv-1m' ? iso.slice(0, 4) : iso.slice(0, 7)
}

/** 分区的区间 [from, to)（纳秒）。 */
export function partitionRange(schema: StoredSchema, key: string): [bigint, bigint] {
  if (key === 'all') return [0n, UINT64_MAX - 1n]
  const year = Number(key.slice(0, 4))
  if (schema === 'ohlcv-1m') return [msToNs(Date.UTC(year, 0, 1)), msToNs(Date.UTC(year + 1, 0, 1))]
  if (schema === 'trades') {
    const day = Date.parse(`${key}T00:00:00Z`)
    return [msToNs(day), msToNs(day + 86_400_000)]
  }
  const month = Number(key.slice(5, 7)) - 1
  return [msToNs(Date.UTC(year, month, 1)), msToNs(Date.UTC(year, month + 1, 1))]
}

/** 覆盖 [from, to) 的分区键，升序。 */
export function partitionsIn(schema: StoredSchema, from: bigint, to: bigint): string[] {
  if (to <= from) return []
  const first = partitionKey(schema, from)
  if (first === 'all') return ['all']
  const keys: string[] = []
  let key = first
  for (;;) {
    keys.push(key)
    const [, end] = partitionRange(schema, key)
    if (end >= to) return keys
    key = partitionKey(schema, end)
  }
}

export const filePath = (root: string, schema: StoredSchema, instrument: string, key: string) =>
  join(dataDir(root), schema, safeSegment(instrument), `${key}${FILE_EXTENSION}`)

/** safeSegment 的逆：~XX 还原成字节。 */
export function unsafeSegment(segment: string): string {
  const bytes: number[] = []
  for (let i = 0; i < segment.length; i++) {
    if (segment[i] === '~') {
      bytes.push(Number.parseInt(segment.slice(i + 1, i + 3), 16))
      i += 2
    } else bytes.push(segment.charCodeAt(i))
  }
  return Buffer.from(bytes).toString('utf8')
}
