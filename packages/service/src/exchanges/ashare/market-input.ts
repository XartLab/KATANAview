// SPDX-License-Identifier: AGPL-3.0-only
// 情绪分另外五个维度要的全市场行情（市场包 cn-pools-derived.ts 的 CnMarket）：全市场快照、主要指数、概念与行业板块行情。
// 这几张表取得慢（2026-11-11 真接口：快照五千多只约 48 秒，两张板块表各约 15 到 20 秒，板块还和涨停池共用东方财富的串行队列；
// 照面板的取数节奏实测，四张表取齐约 90 秒，面板下一次重取时看到总分，约两分钟；东方财富偶尔连不上，那一次作废、下次查询时重来），
// 所以不让 cn.sentiment 等它们：在后台取，取到了下一次查询才用；没取到之前照实说还没有，情绪行只有投机一维、总分为空。
// 多久重取一次同全市场快照的缓存（datasets.ts：盘中 60 秒、盘后 10 分钟），不另定一个数。

import { MOOD_LACK, type CnMarket } from '@katanaview/market/cn-pools-derived'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { IDLE_TTL, LIVE_TTL } from './datasets.ts'
import { beijingDate, marketHours } from './periods.ts'

export type MarketTables = {
  snapshot: DatasetTable
  indices: DatasetTable
  concepts: DatasetTable
  industries: DatasetTable
}

/** 有这一天的行情，或者为什么没有。 */
export type MarketInput = { market: CnMarket } | { missing: string }

export type MarketInputOptions = {
  load: () => Promise<MarketTables>
  now?: () => number
  /** 取失败时记一行日志（界面上只在表的来源里看得到原因）。 */
  log?: (message: string, error?: unknown) => void
}

export function createMarketInput(options: MarketInputOptions): (date: string) => MarketInput {
  const now = options.now ?? Date.now
  let latest: { at: number; date: string; market: CnMarket } | null = null
  let pending = false
  let failure: string | null = null

  function refresh() {
    pending = true
    const at = now()
    options
      .load()
      .then(
        (tables) => {
          latest = {
            at,
            // 这份行情是哪个交易日的：快照里最新的行情时间（周末、节假日取到的是上一个交易日的收盘）。
            date: beijingDate(tables.snapshot.asOf),
            market: {
              snapshot: tables.snapshot.rows,
              indices: tables.indices.rows,
              concepts: tables.concepts.rows,
              industries: tables.industries.rows,
            },
          }
          failure = null
        },
        (error: unknown) => {
          failure = error instanceof Error ? error.message : String(error)
          options.log?.('情绪分的全市场行情这次没取到，下次查询时再取', error)
        },
      )
      .finally(() => {
        pending = false
      })
  }

  return (date) => {
    const at = now()
    const ttl = marketHours(at) ? LIVE_TTL : IDLE_TTL
    const expired = latest !== null && at - latest.at >= ttl
    if (!pending && (!latest || expired)) refresh()
    // 问的不是缓存里那一天：不管缓存新旧，原因都是上游只有最近一个交易日的（重取失败不是这一问的原因，#1761 独立审）。
    if (latest && latest.date !== date)
      return { missing: new Error(`全市场行情是 ${latest.date} 的，${MOOD_LACK.past}，没有 ${date} 的`).message }
    // 过了缓存时长、上一次重取又失败：旧行情不再当成完整的拿去算总分，重取成功前一直照实说（#1761 独立审）。
    // 过期后第一次重取还在路上、还没失败过时，照旧先给旧的。
    if (expired && failure) return { missing: new Error(`全市场行情过期后重取失败：${failure}`).message }
    if (latest) return { market: latest.market }
    return {
      missing: failure
        ? new Error(`全市场行情没取到：${failure}`).message
        : new Error(`${MOOD_LACK.loading}（五千多只，约两三分钟），取到后才有另外五个维度和总分`).message,
    }
  }
}
