// SPDX-License-Identifier: AGPL-3.0-only
// OKX 永续的资金费率与持仓量历史，标准数据集 crypto.funding 与 crypto.openInterest（#1995 M5）。
//
// 出处（2026-11-15 读 www.okx.com/docs-v5/en 的 API 文档，并在真接口上核对了返回的形状与条数）：
// - GET /api/v5/public/funding-rate-history：instId、before（比这个结算时间新的）、after（比这个结算时间早的）、limit（文档写最大 400；真接口 limit=500
//   给了 290 条，我们每页要 100，不超过任何一种说法）；最新的在前；「可返回最近三个月」；10 次 / 2 秒（IP + 品种）。fundingRate 是预测值、realizedRate 是实际结算值，
//   历史取 realizedRate（没有时退到 fundingRate）。真接口上的一行：{fundingRate, fundingTime, instId, instType, method, realizedRate}。
// - GET /api/v5/public/funding-rate：当前这一期。fundingRate 是这一期的、fundingTime 是这一期的结算时刻（还没到）、nextFundingTime 是再下一期
//   （真接口：fundingTime 比现在晚、prevFundingTime 是刚结算的那一期）。
// - GET /api/v5/rubik/stat/contracts/open-interest-history：instId、period（5m、15m、30m、1H、2H、4H 为 UTC+8 的 K 线；更长的另有写法）、end（比这个时间早的）、
//   begin、limit（最大 100，真接口 limit=500 也只给 100）；最新的在前，一行 [ts, oi 张数, oiCcy 基础币, oiUsd 美元]；「最近 1440 条」；10 次 / 2 秒（IP + 品种）。
// - 强平：文档只有 WebSocket 的 liquidation-orders 频道，REST 的强平历史这次没读到，待核对；所以只靠实时流累积（liquidations.ts）。
//
// 取回的并进本机存档（derivatives-store.ts）：OKX 只给最近 1440 条持仓量（5 分钟周期只有 5 天），存档把取到过的留下。

import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST, type OpenInterestPeriod } from '@katanaview/market/wire/crypto'
import { WireError } from '@katanaview/market/wire/protocol'
import { type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { mergeRows, type DerivativesStore, type DerivRow } from '../derivatives-store.ts'
import type { OkxMeta } from './mapping.ts'
import type { OkxRest } from './rest.ts'

const PROVIDER = 'okx'
const DAY = 86_400_000

/** 资金费率与持仓量每页要的条数：持仓量文档上限 100，资金费率文档上限 400（真接口上更少），统一 100，两种说法都不超。 */
const PAGE = 100
/**
 * 一次查询最多翻几页：资金费率 5 页 = 500 期（8 小时一期是 5 个月多，超过接口只给的三个月）；持仓量 15 页 = 1500 条，盖住接口的 1440 条。
 * 翻到上限还没到起点就在来源里写明 incomplete。
 */
const MAX_PAGES = { funding: 5, oi: 15 }
/** 没给 from 时：资金费率最近 30 天，持仓量最近 1 天（同币安）。 */
const DEFAULT_FUNDING_SPAN = 30 * DAY
const DEFAULT_OI_SPAN = DAY
/** 当前这一期缓存多久：几个面板一起看也只问一次；费率每秒不会变，取跟币安一样的 5 秒。 */
const NOW_TTL_MS = 5000

const PERIODS: Record<OpenInterestPeriod, string> = { M5: '5m', M15: '15m', M30: '30m', H1: '1H', H2: '2H', H4: '4H' }

const num = (value: unknown): number | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export type OkxDerivatives = (
  dataset: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<DatasetTable>

export function createOkxDerivatives(deps: {
  rest: OkxRest
  metaFor: (ref: string) => Promise<OkxMeta>
  store: DerivativesStore
  now?: () => number
}): OkxDerivatives {
  const { rest, store } = deps
  const now = deps.now ?? Date.now
  /** 交易所给得出的最早一行（翻到一页不满、再没有更老的时候记下）：存档已经到了这里，起点更早的请求也不再往回翻满页。 */
  const earliest = new Map<string, number>()
  const current = new Map<string, { at: number; next: Promise<{ rate: number; time: number } | null> }>()

  const perpMeta = async (ref: string): Promise<OkxMeta> => {
    const meta = await deps.metaFor(ref)
    if (meta.product !== 'perp') throw new WireError('invalid_request', `${ref} 是现货，没有资金费率与持仓量`)
    return meta
  }

  /**
   * 从新往老翻：fetchPage(before) 给比 before 老的一页（最新的在前）；翻到最老的一行不晚于 stopAt、一页不满或没有就停。
   * 返回升序。
   */
  async function backward(
    stopAt: number,
    maxPages: number,
    fetchPage: (before: number | undefined) => Promise<DerivRow[]>,
    floorKey?: string,
  ): Promise<{ rows: DerivRow[]; incomplete: boolean }> {
    const rows: DerivRow[] = []
    let before: number | undefined
    for (let page = 0; page < maxPages; page++) {
      const got = await fetchPage(before)
      rows.push(...got)
      const oldest = got.reduce((low, row) => Math.min(low, row.time), Infinity)
      if (got.length < PAGE || oldest <= stopAt) {
        // 一页不满而且还没到起点：交易所再没有更老的了，记下来。
        if (floorKey !== undefined && got.length < PAGE && oldest > stopAt && Number.isFinite(oldest))
          earliest.set(floorKey, Math.min(earliest.get(floorKey) ?? Infinity, oldest))
        return { rows: rows.sort((a, b) => a.time - b.time), incomplete: false }
      }
      before = oldest
    }
    return { rows: rows.sort((a, b) => a.time - b.time), incomplete: true }
  }

  function upcoming(meta: OkxMeta, signal: AbortSignal) {
    const cached = current.get(meta.instId)
    if (cached && now() - cached.at < NOW_TTL_MS) return cached.next
    const next = rest.fundingNow(meta.instId).then((rows) => {
      signal.throwIfAborted()
      const row = rows[0]
      const rate = num(row?.fundingRate)
      const time = num(row?.fundingTime)
      return rate === null || time === null ? null : { rate: rate * 100, time }
    })
    current.set(meta.instId, { at: now(), next })
    next.catch(() => current.delete(meta.instId))
    return next
  }

  async function funding(params: Record<string, unknown>, signal: AbortSignal): Promise<DatasetTable> {
    const parsed = CRYPTO_FUNDING.params.safeParse(params)
    if (!parsed.success) throw new WireError('invalid_request', 'crypto.funding 要 symbol，from、to 是毫秒')
    const meta = await perpMeta(parsed.data.symbol)
    const at = now()
    const to = parsed.data.to ?? at
    const from = parsed.data.from ?? to - DEFAULT_FUNDING_SPAN
    if (parsed.data.upcomingOnly) {
      const only = await upcoming(meta, signal)
      return table(CRYPTO_FUNDING.id, only ? [{ time: only.time, fundingRate: only.rate, settled: false }] : [], at)
    }
    const stored = await store.read('funding', meta.ref)
    const floorKey = `funding\0${meta.ref}`
    const floor = earliest.get(floorKey)
    const covered = stored.length > 0 && (stored[0]!.time <= from || (floor !== undefined && stored[0]!.time <= floor))
    const stopAt = covered ? stored[stored.length - 1]!.time : from
    // 存档已盖住、下一期还没到、而且离最后一条不超过最长结算间隔（8 小时）：中间没有漏掉的一期，不问历史接口（理由同币安，测量票 #2008）。
    const peek = covered ? await upcoming(meta, signal).catch(() => null) : null
    const skip = peek !== null && peek.time > at && peek.time - stored[stored.length - 1]!.time <= 8 * 3_600_000
    const got = skip
      ? { rows: [] as DerivRow[], incomplete: false }
      : await backward(
          stopAt,
          MAX_PAGES.funding,
          async (before) => {
            signal.throwIfAborted()
            const rows = await rest.fundingHistory({
              instId: meta.instId,
              ...(before === undefined ? {} : { after: before }),
              limit: PAGE,
            })
            return rows.flatMap((row) => {
              const time = num(row.fundingTime)
              const rate = num(row.realizedRate) ?? num(row.fundingRate)
              return time === null || rate === null ? [] : [{ time, rate: rate * 100 }]
            })
          },
          floorKey,
        )
    if (got.rows.length > 0) await store.merge('funding', meta.ref, got.rows)
    const rows: DatasetRow[] = mergeRows(stored, got.rows)
      .filter((row) => row.time >= from && row.time <= to)
      .map((row) => ({ time: row.time, fundingRate: row.rate ?? null, settled: true }))
    const next = to >= at ? await upcoming(meta, signal).catch(() => null) : null
    if (next) rows.push({ time: next.time, fundingRate: next.rate, settled: false })
    return table(CRYPTO_FUNDING.id, rows, at, got.incomplete ? 'Funding history reached the page limit' : undefined)
  }

  async function openInterest(params: Record<string, unknown>, signal: AbortSignal): Promise<DatasetTable> {
    const parsed = CRYPTO_OPEN_INTEREST.params.safeParse(params)
    if (!parsed.success)
      throw new WireError('invalid_request', 'crypto.openInterest 要 symbol 与 period，from、to 是毫秒')
    const meta = await perpMeta(parsed.data.symbol)
    const { period } = parsed.data
    const at = now()
    const to = parsed.data.to ?? at
    const from = parsed.data.from ?? to - DEFAULT_OI_SPAN
    const kind = `oi-${period}`
    const stored = await store.read(kind, meta.ref)
    const floorKey = `${kind}\0${meta.ref}`
    const floor = earliest.get(floorKey)
    const covered = stored.length > 0 && (stored[0]!.time <= from || (floor !== undefined && stored[0]!.time <= floor))
    const stopAt = covered ? stored[stored.length - 1]!.time : from
    const got = await backward(
      stopAt,
      MAX_PAGES.oi,
      async (before) => {
        signal.throwIfAborted()
        const rows = await rest.openInterestHistory({
          instId: meta.instId,
          period: PERIODS[period],
          ...(before === undefined ? {} : { end: before }),
          limit: PAGE,
        })
        return rows.flatMap((row) => {
          const time = num(row[0])
          const amount = num(row[2])
          return time === null || amount === null ? [] : [{ time, amount, value: num(row[3]) }]
        })
      },
      floorKey,
    )
    if (got.rows.length > 0) await store.merge(kind, meta.ref, got.rows)
    const rows: DatasetRow[] = mergeRows(stored, got.rows)
      .filter((row) => row.time >= from && row.time <= to)
      .map((row) => ({ time: row.time, openInterest: row.amount ?? null, openInterestValue: row.value ?? null }))
    // 翻满了页还没到起点，是接口只给最近 1440 条：起点之前的缺口如实写在来源里，不当没有。
    return table(
      CRYPTO_OPEN_INTEREST.id,
      rows,
      at,
      got.incomplete ? 'Open interest history reached the page limit' : undefined,
    )
  }

  const table = (dataset: string, rows: DatasetRow[], at: number, incomplete?: string): DatasetTable => ({
    dataset,
    asOf: at,
    availableAt: at,
    source: { provider: PROVIDER, fallback: false, ...(incomplete ? { incomplete } : {}) },
    rows,
  })

  return async (dataset, params, signal) => {
    signal.throwIfAborted()
    try {
      if (dataset === CRYPTO_FUNDING.id) return await funding(params, signal)
      if (dataset === CRYPTO_OPEN_INTEREST.id) return await openInterest(params, signal)
    } catch (error) {
      if (error instanceof WireError) throw error
      const text = error instanceof Error ? error.message : String(error)
      throw new WireError('source_error', text, { code: 'error', text })
    }
    throw new WireError('not_found', `OKX 没有数据集 ${dataset}`)
  }
}
