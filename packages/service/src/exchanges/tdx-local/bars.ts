// SPDX-License-Identifier: AGPL-3.0-only
// 本地通达信的 K 线（Datafeed 的 getBars / subscribeBars）：日线读 {sh|sz|bj}/lday/*.day，1 分钟读 minline/*.lc1，5 分钟读 fzline/*.lc5。
// 只给这三个原生周期，别的由 withResample 从它们合（index.ts）。不复权（通达信的 .day 存的就是不复权价）。
// - 取数：二分找到 [start, end] 里的区间，只读最近的 limit 根（vipdoc.ts）；文件里没有这个品种、没有权限、坏了，抛带原因的错，不回空数组
//   （空数组图表会当作「到头了」，用户看到的就是一张空图却没有原因）。
// - 实时：这个源没有行情推送，按文件的修改时间与大小每 POLL_MS 看一次，变了才读最后两根推出去（通达信客户端开着时会写文件）。

import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseRef, type AshareSymbol } from '../ashare/symbols.ts'
import { decodeBar, fileOf, layoutOf, RECORD_SIZE, type FileKind, type Layout } from './format.ts'
import { fileError, withRecords } from './vipdoc.ts'

/** 周期 id → 文件种类。 */
const KIND_OF: Readonly<Record<string, FileKind>> = { D: 'day', M1: 'lc1', M5: 'lc5' }
export const NATIVE_INTERVALS: readonly string[] = Object.keys(KIND_OF)

/**
 * 文件有没有变的检查间隔。通达信客户端最快每分钟写一次 1 分钟文件，5 秒检查一次，延迟不到一根柱的十分之一；
 * 每次检查只是一次 stat，没变就不读（依据：这个间隔是我们定的，没有上游限频要遵守，本地读文件；数值待定，测量票 #1619）。
 */
export const POLL_MS = 5000

/**
 * 一次最多返回多少根。20 万根是 6.4 MB 的文件内容：日线够 800 年，1 分钟线够 2.3 年；
 * 图表每次翻页要的远小于它（几百到几千根），上限只防「不限条数」把一个 77 MB 的 1 分钟文件整份读进内存。要的更多时给最近的 20 万根（上限数值待定，测量票 #1619）。
 */
export const MAX_BARS = 200_000

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export type TdxBars = {
  getBars(request: BarsRequest): Promise<Bar[]>
  subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: ServedStatusListener,
  ): () => void
}

export type BarsOptions = {
  /** 现在配的 vipdoc 路径；没配是 null。 */
  root: () => string | null
  pollMs?: number
}

type Located = { path: string; kind: FileKind; layout: Layout; symbol: AshareSymbol }

export function createBars(options: BarsOptions): TdxBars {
  function locate(symbolRef: string, interval: string): Located {
    const root = options.root()
    if (root === null)
      throw new WireError('unavailable', '本地通达信还没有配置 vipdoc 路径', {
        code: 'not_configured',
        text: /*i18n*/ { id: 'service.tdxLocal.notConfigured', message: '还没有填通达信的 vipdoc 路径' },
      })
    const symbol = parseRef(symbolRef)
    if (!symbol) throw new WireError('invalid_request', `不是 A 股的品种：${symbolRef}`)
    const kind = KIND_OF[interval]
    if (!kind) throw new WireError('unsupported', `本地通达信不提供这个周期：${interval}`)
    const layout = layoutOf(symbol.venue, symbol.code)
    if (!layout) throw new WireError('not_found', `本地通达信没有认过这个代码段的价格倍数：${symbolRef}`)
    return { path: join(root, fileOf(kind, symbol.venue, symbol.code)), kind, layout, symbol }
  }

  async function getBars(request: BarsRequest): Promise<Bar[]> {
    if (request.adjust !== undefined && request.adjust !== 'none')
      throw new WireError('unsupported', '本地通达信只有不复权的行情')
    const { path, kind, layout } = locate(request.symbol, request.interval)
    const limit = Math.min(request.limit, MAX_BARS)
    if (!(limit > 0)) return []
    return withRecords(path, async (records) => {
      const where = (index: number) => `${path}#${index + 1}`
      const timeAt = async (index: number) =>
        decodeBar(kind, await records.read(index, index + 1), 0, layout, where(index)).time
      /** 第一条满足 isAfter 的下标（时间升序，二分）。 */
      const first = async (isAfter: (time: number) => boolean) => {
        let low = 0
        let high = records.count
        while (low < high) {
          const middle = (low + high) >>> 1
          if (isAfter(await timeAt(middle))) high = middle
          else low = middle + 1
        }
        return low
      }
      const from = request.start === undefined ? 0 : await first((time) => time >= request.start!)
      const to = request.end === undefined ? records.count : await first((time) => time > request.end!)
      const begin = Math.max(from, to - limit)
      if (begin >= to) return []
      const buffer = await records.read(begin, to)
      const bars: Bar[] = []
      for (let at = 0; at < to - begin; at++) {
        const bar = decodeBar(kind, buffer, at * RECORD_SIZE, layout, where(begin + at))
        const previous = bars.at(-1)
        if (previous && bar.time < previous.time)
          throw new WireError('source_error', `${where(begin + at)}：时间不是升序，文件有问题`, {
            code: 'error',
            text: `${path}：时间不是升序，文件有问题`,
          })
        // 同一个时间有两条（重新下载留下的重复）：留后一条
        if (previous && bar.time === previous.time) bars[bars.length - 1] = bar
        else bars.push(bar)
      }
      return bars
    })
  }

  function subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: ServedStatusListener,
  ): () => void {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: Bar | null = null
    let seen = ''
    const same = (a: Bar, b: Bar) =>
      a.time === b.time &&
      a.open === b.open &&
      a.high === b.high &&
      a.low === b.low &&
      a.close === b.close &&
      a.volume === b.volume
    const poll = async () => {
      try {
        const { path } = locate(request.symbol, request.interval)
        const info = await stat(path).catch((error: unknown) => {
          throw fileError(error, path)
        })
        const signature = `${info.mtimeMs}:${info.size}`
        if (signature !== seen) {
          const bars = await getBars({ ...request, limit: 2, signal: abort.signal })
          if (abort.signal.aborted) return
          seen = signature
          for (const bar of bars) {
            if (last && (bar.time < last.time || same(bar, last))) continue
            last = bar
            onBar(bar)
          }
        }
        onStatus?.(true)
      } catch (error) {
        if (abort.signal.aborted) return
        seen = ''
        onStatus?.(false, message(error))
      }
      if (!abort.signal.aborted) timer = setTimeout(poll, options.pollMs ?? POLL_MS)
    }
    void poll()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }

  return { getBars, subscribeBars }
}
