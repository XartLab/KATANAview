// SPDX-License-Identifier: AGPL-3.0-only
// 测试用的通达信文件：按 32 字节记录的布局（format.ts 文件头）手写出来，不用任何真实行情文件。给单测、服务级测试和浏览器测试造 vipdoc 目录。
// 价格与量都是文件里的原值（日线价格是整数：2 位小数的价格 × 100），期望值由测试自己手算。

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { RECORD_SIZE } from './format.ts'

/** 一条日线记录：date 是 YYYYMMDD 整数，prices 是 [开, 高, 低, 收] 的整数原值。 */
export function dayRecord(
  date: number,
  prices: readonly [number, number, number, number],
  amount: number,
  volume: number,
) {
  const buffer = Buffer.alloc(RECORD_SIZE)
  buffer.writeUInt32LE(date, 0)
  prices.forEach((price, at) => buffer.writeUInt32LE(price, 4 + at * 4))
  buffer.writeFloatLE(amount, 20)
  buffer.writeUInt32LE(volume, 24)
  return buffer
}

/** 一条分钟记录（.lc1 / .lc5）：day 是 'YYYY-MM-DD'，end 是柱的结束时刻 'HH:MM'，prices 是 [开, 高, 低, 收] 的元。 */
export function minuteRecord(
  day: string,
  end: string,
  prices: readonly [number, number, number, number],
  amount: number,
  volume: number,
) {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const [hour, minute] = end.split(':').map(Number) as [number, number]
  const buffer = Buffer.alloc(RECORD_SIZE)
  buffer.writeUInt16LE((year - 2004) * 2048 + month * 100 + date, 0)
  buffer.writeUInt16LE(hour * 60 + minute, 2)
  prices.forEach((price, at) => buffer.writeFloatLE(price, 4 + at * 4))
  buffer.writeFloatLE(amount, 20)
  buffer.writeUInt32LE(volume, 24)
  return buffer
}

/** 在 root 下写一个文件（路径相对 vipdoc，如 sh/lday/sh600519.day），内容是几条记录接起来。 */
export async function writeRecords(root: string, file: string, records: readonly Buffer[]) {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), Buffer.concat(records))
}
