// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信的品种目录：有日线文件的代码，按交易所与代码段分股票、ETF、指数（分法同 ashare/symbols.ts 的 kindOf，不收的代码段——债券、B 股、通达信自己的板块指数——不进目录）。
// 名称：留空。通达信的名称表在安装目录的 T0002/hq_cache（shs.tnf、szs.tnf 一类），tdxpy 与 mootdx 都不读它，格式没有可靠出处，
// 读不到的不编（2026-11-06 查过两个库的源码与一次网页搜索）；vipdoc 里只有行情文件，没有名称。
// 24 小时行情用日线最后两根算：最新价 = 最后一根的收盘、涨跌幅按前一根的收盘、成交额 = 最后一根的成交额。是文件里最后一个交易日的收盘，不是实时。
// 重读：每次问都列一遍文件夹、按文件的修改时间与大小比，没变的沿用上次读到的行情，变了才重读那一份（通达信盘后下载会改几千个文件）。
// 同一时刻几个面板各问一次，合成一次扫描；结果留 DIRECTORY_TTL_MS。

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { Directory } from '@katanaview/market/wire/source'
import { ASHARE_VENUES, toInstrument, type AshareVenue } from '../ashare/symbols.ts'
import { dayAmount, decodeDay, FILE_KINDS, layoutOf, PREFIX, RECORD_SIZE } from './format.ts'
import { listNames, withRecords } from './vipdoc.ts'

/**
 * 目录结果的保留时间。扫一遍约 8000 个文件（stat 加读文件尾）要几十到几百毫秒，同时打开几个面板会各问一次，合并后只扫一次；
 * 5 秒的滞后没有影响：通达信的盘后下载写完一批要几分钟，目录的行情是上一个交易日的收盘（依据：这个数是我们定的，不来自上游；数值待定，测量票 #1619）。
 */
export const DIRECTORY_TTL_MS = 5000
/**
 * 同时 stat / 读多少个文件：太多会撞系统的打开文件数上限（Linux 默认软上限 1024，这是上界的出处，不是这个值的依据）。
 * 依据：这个数是我们定的，没有实测快慢；数值待定，测量票 #1619。
 */
const CONCURRENCY = 32

export type DirectoryOptions = {
  root: () => string | null
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

type Memo = { mtimeMs: number; size: number; quote: Quote24h | null }

async function mapLimit<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) await work(items[next++]!)
    }),
  )
}

export function createDirectory(options: DirectoryOptions) {
  const now = options.now ?? Date.now
  const memos = new Map<string, Memo>()
  let cached: { at: number; root: string; result: Promise<Directory> } | null = null

  async function quoteOf(path: string, venue: AshareVenue, code: string): Promise<Quote24h | null> {
    const layout = layoutOf(venue, code)
    if (!layout) return null
    return withRecords(path, async (records) => {
      if (records.count === 0) return null
      const tail = await records.read(Math.max(0, records.count - 2), records.count)
      const at = tail.length - RECORD_SIZE
      const last = decodeDay(tail, at, layout, path)
      const before = at > 0 ? decodeDay(tail, 0, layout, path) : null
      return {
        last: last.close,
        changePercent: before && before.close > 0 ? (last.close / before.close - 1) * 100 : 0,
        quoteVolume: dayAmount(tail, at),
      }
    })
  }

  async function scan(root: string): Promise<Directory> {
    const files: { path: string; venue: AshareVenue; code: string }[] = []
    for (const venue of ASHARE_VENUES) {
      const prefix = PREFIX[venue]
      const folder = join(root, prefix, FILE_KINDS.day.dir)
      const pattern = new RegExp(`^${prefix}(\\d{6})\\.day$`)
      for (const name of await listNames(folder)) {
        const code = pattern.exec(name)?.[1]
        if (code) files.push({ path: join(folder, name), venue, code })
      }
    }
    const found: { instrument: Instrument; quote: Quote24h | null }[] = []
    const seen = new Set<string>()
    let unreadable = 0
    await mapLimit(files, async ({ path, venue, code }) => {
      const instrument = toInstrument({ venue, code }, '')
      if (!instrument) return
      seen.add(path)
      let quote: Quote24h | null = null
      try {
        const info = await stat(path)
        const memo = memos.get(path)
        if (memo && memo.mtimeMs === info.mtimeMs && memo.size === info.size) quote = memo.quote
        else {
          quote = await quoteOf(path, venue, code).catch(() => {
            unreadable += 1
            return null
          })
          memos.set(path, { mtimeMs: info.mtimeMs, size: info.size, quote })
        }
      } catch {
        // 列出来以后文件没了（通达信正在整理）：这一份没有行情，品种还在；下一次扫描会对上
        unreadable += 1
      }
      const { name: _empty, ...rest } = instrument
      found.push({ instrument: rest, quote })
    })
    // 文件没了的，行情的记忆也丢掉
    for (const path of memos.keys()) if (!seen.has(path)) memos.delete(path)
    if (unreadable > 0)
      options.log?.(`本地通达信：${unreadable} 个日线文件读不了行情（文件不完整或正在写），品种仍在目录里`)
    // 并发读完的顺序不定：按交易所、代码排，两次扫描的顺序一样
    found.sort((a, b) => (a.instrument.ref < b.instrument.ref ? -1 : a.instrument.ref > b.instrument.ref ? 1 : 0))
    const quotes = new Map<string, Quote24h>()
    for (const item of found) if (item.quote) quotes.set(item.instrument.ref, item.quote)
    return { instruments: found.map((item) => item.instrument), quotes }
  }

  return {
    get(): Promise<Directory> {
      const root = options.root()
      if (root === null) return Promise.reject(new Error('本地通达信还没有配置 vipdoc 路径'))
      if (cached && cached.root === root && now() - cached.at < DIRECTORY_TTL_MS) return cached.result
      const result = scan(root)
      const entry = { at: now(), root, result }
      cached = entry
      result.catch(() => {
        if (cached === entry) cached = null
      })
      return result
    },
  }
}
