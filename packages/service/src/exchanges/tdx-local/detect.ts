// SPDX-License-Identifier: AGPL-3.0-only
// 没填路径时自己找本机的通达信（#2499）：每个固定盘（网络盘、移动盘不看）的根目录和 Program Files 下看一层，名字里带 tdx 或 zd_ 开头的文件夹当候选，不递归扫盘，只读。
// 找到的要真有数据且不旧才算：大盘指数和几只大票里最新的那根日线，离现在应有的最近交易日不超过 STALE_DAYS 个交易日。
// 目录在但空着的不选。多个可用取数据最新的。一个盘超时过一次，这次服务期间不再扫它。盘一个接一个扫，读文件也是串行的。

import { execFile } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { isTradingDay } from '@katanaview/market/rules'
import { latestPackageDay } from '../ashare/day-bars.ts'
import { isoDate } from '../ashare/periods.ts'
import { decodeDay, fileOf, layoutOf, RECORD_SIZE } from './format.ts'
import { resolveVipdoc, withRecords } from './vipdoc.ts'

/** 最后一根日线落后应有的最近交易日几个交易日以内算不旧。 */
export const STALE_DAYS = 5
/** 一个盘最多等多久。 */
export const DRIVE_TIMEOUT_MS = 5000
/** 看哪几只的日线：上证指数、深证成指和三只大票。任一只没下载、停牌都不耽误别的。 */
const PROBES = [
  ['XSHG', '000001'],
  ['XSHE', '399001'],
  ['XSHG', '600519'],
  ['XSHG', '600036'],
  ['XSHE', '000001'],
] as const
const CANDIDATE = /tdx|^zd_/i
const DAY = 86_400_000

export type Found = { path: string; through: string }

/** 问系统有哪些固定盘：GetDriveType 不碰盘上的内容，网络盘断着也立刻回。 */
const FIXED_DRIVES =
  "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' } | ForEach-Object { $_.Name }"

const powershell = (): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', FIXED_DRIVES],
      { timeout: 10_000, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    )
  })

/**
 * 默认看哪些盘：Windows 上的固定盘；别的系统没有通达信。问不出来就抛，这次不找。
 * 环境变量 KATANA_TDX_ROOTS（路径分隔符隔开）换掉这份清单，空串是哪儿都不找：测试用，不碰真机目录。
 */
export async function defaultRoots(
  env: NodeJS.ProcessEnv = process.env,
  platform = process.platform,
  ask: () => Promise<string> = powershell,
): Promise<string[]> {
  const given = env.KATANA_TDX_ROOTS
  if (given !== undefined) return given.split(delimiter).filter((item) => item !== '')
  if (platform !== 'win32') return []
  return (await ask())
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Za-z]:\\$/.test(line))
}

/** vipdoc 里日线最新到哪天（YYYY-MM-DD）；那几只一只都读不出来是 null。 */
export async function lastDailyDate(vipdoc: string): Promise<string | null> {
  let latest: number | null = null
  for (const [venue, code] of PROBES) {
    const path = join(vipdoc, fileOf('day', venue, code))
    try {
      const time = await withRecords(path, async (records) => {
        if (records.count === 0) return null
        const buffer = await records.read(records.count - 1, records.count)
        return decodeDay(buffer.subarray(0, RECORD_SIZE), 0, layoutOf(venue, code)!, path).time
      })
      if (time !== null && (latest === null || time > latest)) latest = time
    } catch {
      // 没下载这只、文件不完整：看下一只
    }
  }
  return latest === null ? null : isoDate(latest)
}

/** through 到现在应有的最近交易日，中间隔的交易日不超过 STALE_DAYS。 */
export function isFresh(through: string, now: number): boolean {
  const expected = Date.parse(`${latestPackageDay(now)}T00:00:00Z`)
  let behind = 0
  for (let at = Date.parse(`${through}T00:00:00Z`) + DAY; at <= expected; at += DAY)
    if (isTradingDay(isoDate(at), 'cn') && ++behind > STALE_DAYS) return false
  return true
}

/** 这个文件夹现在能不能当自动识别的结果：像 vipdoc、有日线、不旧。 */
export async function usable(folder: string, now: number): Promise<Found | null> {
  try {
    const path = await resolveVipdoc(folder)
    const through = await lastDailyDate(path)
    return through !== null && isFresh(through, now) ? { path, through } : null
  } catch {
    return null
  }
}

async function folders(parent: string): Promise<string[]> {
  try {
    const entries = await readdir(parent, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  } catch {
    // 没有这个盘、没权限：当里面什么都没有
    return []
  }
}

/** 一个盘里能用的那几个。 */
async function scanRoot(root: string, now: number): Promise<Found[]> {
  const found: Found[] = []
  const parents = [root]
  for (const name of await folders(root)) {
    if (/^program files/i.test(name)) parents.push(join(root, name))
  }
  for (const parent of parents) {
    for (const name of await folders(parent)) {
      if (!CANDIDATE.test(name)) continue
      const hit = await usable(join(parent, name), now)
      if (hit) found.push(hit)
    }
  }
  return found
}

export type DetectorOptions = {
  roots?: () => readonly string[] | Promise<readonly string[]>
  now?: () => number
  timeoutMs?: number
  log?: (message: string, error?: unknown) => void
  /** 扫一个盘（测试里换成卡住的）。 */
  scan?: (root: string, now: number) => Promise<Found[]>
}

export function createDetector(options: DetectorOptions = {}): () => Promise<Found | null> {
  const roots = options.roots ?? (() => defaultRoots())
  const now = options.now ?? Date.now
  const scan = options.scan ?? scanRoot
  /** 超时过的盘：这次服务期间不再扫，免得占满读文件的线程。 */
  const stuck = new Set<string>()

  function bounded(root: string): Promise<Found[]> {
    if (stuck.has(root)) return Promise.resolve([])
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        stuck.add(root)
        options.log?.(`本地通达信：${root} 一直没回应，这次不看它`)
        resolve([])
      }, options.timeoutMs ?? DRIVE_TIMEOUT_MS)
      void scan(root, now())
        .catch((error: unknown) => {
          options.log?.(`本地通达信：找 ${root} 时出错`, error)
          return []
        })
        .then((found) => {
          clearTimeout(timer)
          resolve(found)
        })
    })
  }

  return async () => {
    let best: Found | null = null
    for (const root of await roots())
      for (const hit of await bounded(root)) if (!best || hit.through > best.through) best = hit
    return best
  }
}

/** 复查原来那个最多连着超时几次还算在。 */
export const SLOW_LIMIT = 3

/**
 * 复查已经找到的那一个（不重扫全盘）：不在了、旧了回 null；一时没回应照旧用着，连着 SLOW_LIMIT 次才算没了。
 * 上一次还没回来就不再去问。
 */
export function createRecheck(options: { now?: () => number; timeoutMs?: number; check?: typeof usable } = {}) {
  const now = options.now ?? Date.now
  const check = options.check ?? usable
  let pending = false
  let slow = 0
  return async (found: Found): Promise<Found | null> => {
    const missed = () => (++slow < SLOW_LIMIT ? found : null)
    if (pending) return missed()
    pending = true
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(missed()), options.timeoutMs ?? DRIVE_TIMEOUT_MS)
      void check(found.path, now()).then((still) => {
        pending = false
        clearTimeout(timer)
        slow = 0
        resolve(still)
      })
    })
  }
}
