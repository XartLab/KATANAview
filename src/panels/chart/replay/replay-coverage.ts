// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { frameMs } from '@katanaview/market/frames'
import { replayTradesGap, type ReplayHistory } from '@katanaview/market/wire/protocol'
import type { DisplayZone } from '../../../time/zone'
import { clockText, stepLabel } from './replay'

// 回放起点能选到哪、哪一段有逐笔（#394，决策记录 0032）：选日期的对话框按它限制日期范围，并标出「有逐笔 / 只有 K 线」。
// 数据只来自数据源已经声明的两项：最早有数据的时刻（firstTime）和这类产品的逐笔能从现在往回取多久（replayHistory）。
// 照 ATAS Replay 的做法把粒度摆在用户眼前（逐笔模式只能选最近几天，更早的是「生成」的），但不禁选：更早的起点照常回放，
// 回放交易按 K 线估算并永久标出来（同 SetupForm 开账户前的说明）。

export type ReplayCoverage = {
  /** 最早有数据的时刻。 */
  first: number
  /** 能撮合的逐笔有哪几段（升序，to 为 null 是一直到现在）；null 是全程都有，空的是这个品种一段也没有。 */
  trades: { from: number; to: number | null }[] | null
  /** 没有逐笔时按哪个周期的 K 线估算（如「1 分钟」）。 */
  finest: string | null
  /** 从 start 起回放，回放交易会不会按 K 线估算：和服务开账户时用的是同一个判断（replayTradesGap）。 */
  estimated: (start: number) => boolean
}

/** 数据源的声明 → 这个品种（product 是品种目录里的产品类型）在墙钟 wall 这一刻的覆盖范围。 */
export function replayCoverage(
  first: number,
  history: readonly ReplayHistory[] | undefined,
  product: string | undefined,
  instrument: string,
  wall: number,
): ReplayCoverage {
  const estimated = (start: number) =>
    product !== undefined && replayTradesGap(history, product, instrument, Math.max(first, start), wall) !== null
  const entry = product ? history?.find((item) => item.product === product) : undefined
  if (!entry || (entry.tradesWindowMs === null && !entry.stored))
    return { first, trades: null, finest: null, estimated }
  const earliest = entry.tradesWindowMs === null ? first : Math.max(first, wall - entry.tradesWindowMs)
  const stored = entry.stored?.filter((item) => item.instrument === instrument) ?? [{ from: earliest, to: null }]
  const ms = frameMs(entry.finest)
  return {
    first,
    trades: stored
      .filter((item) => item.to === null || item.to >= earliest)
      .map(({ from, to }) => ({ from: Math.max(from, earliest), to }))
      .sort((a, b) => a.from - b.from),
    finest: ms === null ? entry.finest : stepLabel(ms),
    estimated,
  }
}

/** 对话框里那行覆盖范围的说明。 */
export function coverageText(coverage: ReplayCoverage, zone: DisplayZone): string {
  const first = clockText(coverage.first, zone)
  if (coverage.trades === null) return t`数据从 ${first} 起。全程有逐笔，回放交易按逐笔撮合。`
  const finest = coverage.finest ?? ''
  if (coverage.trades.length === 0)
    return t`数据从 ${first} 起。本机还没存下这个品种的逐笔，回放交易按 ${finest} K 线估算；想按逐笔撮合，在「设置 › 回放 › 逐笔成交存档」里看补到哪了，没有它就加上。`
  if (coverage.trades.length === 1 && coverage.trades[0].to === null) {
    const trades = clockText(coverage.trades[0].from, zone)
    return t`数据从 ${first} 起。能撮合的逐笔从 ${trades} 起；更早的起点图照常回放，回放交易按 ${finest} K 线估算。`
  }
  const spans = coverage.trades
    .map(({ from, to }) => {
      const start = clockText(from, zone)
      const end = to === null ? t`现在` : clockText(to, zone)
      return t`${start} 到 ${end}`
    })
    .join(t`、`)
  return t`数据从 ${first} 起。能撮合的逐笔只有 ${spans}；别的起点图照常回放，回放交易按 ${finest} K 线估算。`
}
