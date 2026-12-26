// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineOrderRejectRecord } from '@katanaview/market/wire/engine-orders'
import { t } from '@lingui/core/macro'
import { symbolRef } from '../kit/engine-symbol'
import { rulerOf, type DrawdownRuler } from './risk/drawdown-ruler'
import { effectiveState, type InstanceRow } from './run-center-model'

// 盯着：实例列表里要人处理的排最前，同类按离停手线的远近排。只用引擎和服务给的数
//（状态、数据源有没有回、回撤线与眼下回撤），离线的距离由 drawdown-ruler 算，这里不重算盈亏。

/** 越小越要先看。 */
export type WatchClass = 'error' | 'silent' | 'unknown' | 'risk_paused' | 'near' | 'ok'
const CLASS_RANK: Record<WatchClass, number> = { error: 0, silent: 1, unknown: 2, risk_paused: 3, near: 4, ok: 5 }

/**
 * 回撤用掉线的八成算「快到线」。待定：暂无实测依据，也不是用户配置；调整前以这个数为准。
 */
const NEAR_LEFT = 0.2
/** 距离按 5% 一格排：刷新时数字小幅抖动不换行，跨过一格才换位。 */
const BUCKETS = 20

export type WatchRow = {
  row: InstanceRow
  ruler: DrawdownRuler
  watch: WatchClass
  /** 没回音的数据源在等什么；没有是 null。 */
  silentFor: string | null
}

/** 还剩线的几分之几（0 到 1）；没有线、量不出是 null。 */
export function leftShare(ruler: DrawdownRuler): number | null {
  if (ruler.state === 'tripped') return 0
  const { line } = ruler
  if (ruler.state !== 'line' || !line) return null
  const stop = Number(line.stop)
  return stop > 0 ? Math.min(1, Math.max(0, Number(line.remaining) / stop)) : null
}

export function watchRows(
  rows: readonly InstanceRow[],
  snapshot: EngineSnapshot,
  budgets: Readonly<Record<string, EngineBudgetState>>,
  now: number,
): WatchRow[] {
  const decorated = rows.map((row, index) => {
    const { instance } = row
    const state = effectiveState(instance, budgets[instance.id])
    const ruler = rulerOf(snapshot, instance, budgets[instance.id], now)
    const feed = snapshot.strategies
      .filter((strategy) => strategy.strategyId === instance.id)
      .flatMap((strategy) => strategy.dataFeeds ?? [])
      .find((item) => !item.ok)
    const share = leftShare(ruler)
    const watch: WatchClass =
      state === 'error'
        ? 'error'
        : feed && state !== 'stopped'
          ? 'silent'
          : state === 'unknown'
            ? 'unknown'
            : state === 'risk_paused' || ruler.state === 'tripped'
              ? 'risk_paused'
              : share !== null && share <= NEAR_LEFT
                ? 'near'
                : 'ok'
    const bucket = share === null ? BUCKETS + 1 : Math.min(BUCKETS, Math.floor(share * BUCKETS))
    return { row, ruler, watch, silentFor: watch === 'silent' && feed ? feed.waitingFor : null, bucket, index }
  })
  return decorated
    .sort((a, b) => CLASS_RANK[a.watch] - CLASS_RANK[b.watch] || a.bucket - b.bucket || a.index - b.index)
    .map(({ row, ruler, watch, silentFor }) => ({ row, ruler, watch, silentFor }))
}

const money = (value: string) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })

/** 一行写清离停手还差多少；currency 是回撤线没带币种时的计价币。 */
export function stopGapText(ruler: DrawdownRuler, currency: string | null): string {
  switch (ruler.state) {
    case 'tripped':
      return t`已碰回撤线`
    case 'unknown':
      return t`回撤算不出，离停手不知道还差多少`
    case 'no-line':
      return t`没设回撤线`
    case 'not-given':
      return t`引擎没报回撤线，面板也没设`
    case 'line': {
      const line = ruler.line!
      const left = money(line.remaining)
      const unit = line.currency ?? currency
      const share = Number(((leftShare(ruler) ?? 0) * 100).toFixed(1))
      return unit ? t`离停手还差 ${left} ${unit}，占回撤线的 ${share}%` : t`离停手还差 ${left}，占回撤线的 ${share}%`
    }
  }
}

/** 悬停一次拒单时让图对准的点：拒单发生的那一刻（落在包含它的 K 线）、品种（换成图表认的写法）和价位；记录没带的就是 null，不猜。 */
export function rejectPoint(reject: EngineOrderRejectRecord): {
  time: number
  symbol: string | null
  price: number | null
} {
  const price = reject.price === undefined ? NaN : Number(reject.price)
  return {
    time: reject.at,
    symbol: reject.instrumentId ? symbolRef(reject.instrumentId) : null,
    price: Number.isFinite(price) ? price : null,
  }
}
