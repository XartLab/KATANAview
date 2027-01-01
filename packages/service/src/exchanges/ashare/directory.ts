// SPDX-License-Identifier: AGPL-3.0-only
// A 股的品种目录：最近一个已发布的通达信盘后包里的沪深京股票、ETF、指数（代码、名称；板块、ST 按代码段与简称认，symbols.ts）。
// 盘后包收盘后约 17 点才发布：北京时间 17:30 之前从上一个交易日找起，找不到（404）就再往前，最多往回找 FIND_DAYS 个交易日。
// 给了数据目录就把找到的包存一份（ashare/tdx/YYYYMMDD.zip，只留最新的一个），服务重启不用再下 2.7MB；同一个找起日只下一次。
// 目录里的 24 小时行情是那一天的收盘（最新价 = 收盘、涨跌幅按包里的昨收算、成交额 = 包里的额）；不带 prevClose：交易所口径的昨收是今天的，由实时行情（quotes.ts）给。

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isTradingDay } from '@katanaview/market/rules'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import type { Directory } from '@katanaview/market/wire/source'
import { UpstreamError, type Provider } from '../http.ts'
import { beijingDate, isoDate } from './periods.ts'
import { refOf, toInstrument } from './symbols.ts'
import type { HeavyQueue } from './heavy-queue.ts'
import { parsePackageSteps, TDX_PACKAGE_URL, type PackageRow } from './tdx-package.ts'

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const FIND_DAYS = 5
/** 北京时间几点以后才找当天的包（分钟）。 */
const PUBLISH_AFTER = 17 * 60 + 30

export type PackageDay = { date: string; rows: PackageRow[] }

export type DirectoryOptions = {
  tdx: Provider
  dataDir?: string
  url?: string
  now?: () => number
  log?: (message: string, error?: unknown) => void
  /** 全市场的重活排的那一队（#3465）。 */
  heavy: HeavyQueue
}

/** 从 now 起往回的候选交易日（'YYYY-MM-DD'），17:30 之前不含今天。 */
export function candidateDays(now: number): string[] {
  const local = new Date(now + BEIJING)
  let at = Date.parse(`${beijingDate(now)}T00:00:00Z`)
  if (local.getUTCHours() * 60 + local.getUTCMinutes() < PUBLISH_AFTER) at -= DAY
  const days: string[] = []
  for (let guard = 0; days.length < FIND_DAYS && guard < 40; guard++, at -= DAY) {
    const date = isoDate(at)
    if (isTradingDay(date, 'cn')) days.push(date)
  }
  return days
}

/**
 * 盘后包的一行 → 目录里的品种与那一天的行情。每 200 只交一次：拼音首字母几千只连着算要约 0.3 秒（#3465）。
 */
export function* directoryOfSteps(rows: readonly PackageRow[]): Generator<undefined, Directory> {
  const instruments: Instrument[] = []
  const quotes = new Map<string, Quote24h>()
  for (const [at, row] of rows.entries()) {
    if (at % 200 === 0) yield
    const instrument = toInstrument(row, row.name)
    if (!instrument) continue
    instruments.push(instrument)
    quotes.set(refOf(row), {
      last: row.close,
      changePercent: row.prevClose > 0 ? (row.close / row.prevClose - 1) * 100 : 0,
      quoteVolume: row.amount,
    })
  }
  return { instruments, quotes }
}

export function createPackageSource(options: DirectoryOptions) {
  const now = options.now ?? Date.now
  const url = options.url ?? TDX_PACKAGE_URL
  const folder = options.dataDir ? join(options.dataDir, 'ashare', 'tdx') : null
  let cached: { from: string; day: Promise<PackageDay> } | null = null

  async function readLocal(ymd: string): Promise<Uint8Array | null> {
    if (!folder) return null
    try {
      return new Uint8Array(await readFile(join(folder, `${ymd}.zip`)))
    } catch {
      return null
    }
  }

  async function keep(ymd: string, zip: Uint8Array) {
    if (!folder) return
    try {
      await mkdir(folder, { recursive: true })
      await writeFile(join(folder, `${ymd}.zip`), zip)
      for (const name of await readdir(folder))
        if (name.endsWith('.zip') && name !== `${ymd}.zip`) await rm(join(folder, name), { force: true })
    } catch (error) {
      options.log?.('A 股：盘后包没存到数据目录', error)
    }
  }

  async function find(days: readonly string[]): Promise<PackageDay> {
    for (const date of days) {
      const ymd = date.replaceAll('-', '')
      const local = await readLocal(ymd)
      if (local) {
        try {
          return { date, rows: await options.heavy.steps(() => parsePackageSteps(local, ymd)) }
        } catch (error) {
          options.log?.(`A 股：数据目录里的 ${ymd}.zip 坏了，重新下载`, error)
        }
      }
      const got: { zip?: Uint8Array } = {}
      const rows = await options.tdx.optional(`${url}${ymd}.zip`, (body) => {
        got.zip = body
        return options.heavy.steps(() => parsePackageSteps(body, ymd))
      })
      if (!rows) continue
      if (got.zip) await keep(ymd, got.zip)
      return { date, rows }
    }
    throw new UpstreamError(`通达信盘后包：最近 ${days.length} 个交易日（${days.at(-1)} 起）的都没取到`)
  }

  return {
    /** 最近一个已发布的盘后包；同一个找起日只取一次，失败了下次重新取。 */
    latest(): Promise<PackageDay> {
      const days = candidateDays(now())
      if (cached?.from !== days[0]) {
        const day = find(days)
        cached = { from: days[0], day }
        day.catch(() => {
          if (cached?.day === day) cached = null
        })
      }
      return cached.day
    },
  }
}
