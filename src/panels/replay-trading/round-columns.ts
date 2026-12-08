// SPDX-License-Identifier: AGPL-3.0-only
import {
  formatAmount,
  formatAvgPrice,
  formatMoneyAmount,
  formatQty,
  formatSignedMoney,
  type Round,
} from '@katanaview/ledger'
import { msg, plural, t } from '@lingui/core/macro'
import { formatDateTime, formatMonthDayMinute } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import type { DataColumn, Tone } from '../kit/DataTable'
import type { ColumnSpec } from '../kit/types'
import { formatPercent } from '../ledger-tables/journal-view'
import type { RoundRow } from './nav-view'

// 回合表的列（#2710，TSP P10 的回合明细）：一行一个 FIFO 回合（一次平仓吃掉一个开仓批次的一段），点开多两行：
// 开仓批次（这一批原有多少、这一回合拿走多少、之后还剩多少、分到的开仓费）与平仓成交（成交价、分到的平仓费）。
// 列 id 带 rd 前缀，跟交易列表的 journal-* 共用面板的列配置不撞。

export const roundColumnSpecs: ColumnSpec[] = [
  // 先放读回合最要紧的几列（平仓、数量、净盈亏、收益率、持有），窄面板里不用横着滚就看得到；价格、费用、批次在后
  // 展开的两行在这一列写「└ 开仓批次 11-28 14:50」，160px 放得下（2026-12-06 在浏览器里量的，132px 时截掉分钟）
  { id: 'rdClose', label: msg`平仓`, width: 160, fixed: true },
  { id: 'rdQty', label: msg`方向 / 数量`, width: 92, align: 'right' },
  { id: 'rdNet', label: msg`净盈亏`, width: 104, align: 'right' },
  { id: 'rdRatio', label: msg`收益率`, width: 72, align: 'right' },
  { id: 'rdDays', label: msg`持有`, width: 56, align: 'right' },
  { id: 'rdOpenPx', label: msg`开仓价`, width: 92, align: 'right' },
  { id: 'rdClosePx', label: msg`平仓价`, width: 92, align: 'right' },
  { id: 'rdFee', label: msg`费用`, width: 92, align: 'right' },
  { id: 'rdOpen', label: msg`开仓`, width: 132 },
  { id: 'rdLot', label: msg`批次消耗`, width: 180 },
]

export type RoundPlaces = { price: number | null; qty: number | null }

const toneOf = (value: { isZero(): boolean; gt(n: number): boolean }): Tone | undefined =>
  value.isZero() ? undefined : value.gt(0) ? 'up' : 'down'

export function roundColumns(zone: DisplayZone, places: RoundPlaces): DataColumn<RoundRow>[] {
  const when = (time: number) => formatDateTime(time, zone)
  const short = (time: number) => formatMonthDayMinute(time, zone)
  const qty = (round: Round, value = round.qty) => formatQty(value.toFixed(), places.qty)
  const money = (round: Round, value: Round['net']) => formatSignedMoney(value, round.currency)
  // 分摊出来的费用常带十几位小数：按币种位数写（同金额列）；不到一分的照写原值，免得写成 0.00（同 replay-trading-view 的佣金合计）。
  // 原值在悬停提示里
  const fee = (round: Round, value: Round['net']) =>
    `${value.abs().lt('0.01') ? formatAmount(value.toFixed()) : formatMoneyAmount(value.toFixed(), round.currency)} ${round.currency}`
  return [
    {
      id: 'rdOpen',
      kind: 'time',
      text: (row) => when(row.round.openTime),
      title: (row) =>
        row.kind === 'round' ? t({ message: `开仓批次 ${row.round.openId}`, context: 'tooltip' }) : undefined,
    },
    {
      id: 'rdClose',
      kind: 'time',
      // 展开的两行在第一列写自己是什么（开仓批次 / 平仓成交）与时刻
      text: (row) =>
        row.kind === 'round'
          ? when(row.round.closeTime)
          : row.kind === 'open'
            ? t`└ 开仓批次 ${short(row.round.openTime)}`
            : t`└ 平仓成交 ${short(row.round.closeTime)}`,
    },
    {
      id: 'rdQty',
      kind: 'number',
      text: (row) => {
        const side = row.round.direction === 'long' ? t`多` : t`空`
        if (row.kind === 'round') return `${side} ${qty(row.round)}`
        // 开仓批次那一行写「拿走 / 这一批原有」；平仓那一行写这一回合平掉多少
        return row.kind === 'open' ? `${qty(row.round)} / ${qty(row.round, row.round.lotQty)}` : qty(row.round)
      },
      tone: (row) => (row.kind === 'round' ? (row.round.direction === 'long' ? 'up' : 'down') : 'muted'),
    },
    {
      id: 'rdOpenPx',
      kind: 'number',
      text: (row) => (row.kind === 'close' ? '' : formatAvgPrice(row.round.openPrice.toFixed(), places.price)),
    },
    {
      id: 'rdClosePx',
      kind: 'number',
      text: (row) => (row.kind === 'open' ? '' : formatAvgPrice(row.round.closePrice.toFixed(), places.price)),
    },
    {
      id: 'rdFee',
      kind: 'number',
      text: (row) =>
        row.kind === 'open'
          ? fee(row.round, row.round.openFee)
          : row.kind === 'close'
            ? fee(row.round, row.round.closeFee)
            : fee(row.round, row.round.openFee.plus(row.round.closeFee)),
      title: (row) =>
        t({
          message: `开仓分到 ${formatAmount(row.round.openFee.toFixed())}、平仓分到 ${formatAmount(row.round.closeFee.toFixed())}（佣金、印花税等按数量比例分）`,
          context: 'tooltip',
        }),
    },
    {
      id: 'rdNet',
      kind: 'number',
      // 开仓批次那一行在这里写批次还剩多少：窄面板里批次消耗列在最右，不横着滚也看得到
      text: (row) =>
        row.kind === 'round'
          ? money(row.round, row.round.net)
          : row.kind === 'open'
            ? t`剩 ${qty(row.round, row.round.lotLeft)}`
            : '',
      tone: (row) => (row.kind === 'round' ? toneOf(row.round.net) : undefined),
      title: (row) =>
        row.kind === 'round'
          ? t({
              message: `毛盈亏 ${money(row.round, row.round.gross)} − 费用 ${formatAmount(row.round.openFee.plus(row.round.closeFee).toFixed())}`,
              context: 'tooltip',
            })
          : undefined,
    },
    {
      id: 'rdRatio',
      kind: 'number',
      text: (row) =>
        row.kind === 'round' && row.round.netRatio !== null
          ? `${row.round.netRatio > 0 ? '+' : ''}${formatPercent(row.round.netRatio, 2)}`
          : '',
      tone: (row) =>
        row.kind === 'round' && row.round.netRatio ? (row.round.netRatio > 0 ? 'up' : 'down') : undefined,
      title: () => t({ message: '净盈亏 ÷ 入场成本（开仓价 × 数量 + 开仓费）', context: 'tooltip' }),
    },
    {
      id: 'rdDays',
      kind: 'number',
      text: (row) => (row.kind === 'round' ? plural(row.round.holdDays, { other: '# 天' }) : ''),
      title: () => t({ message: '开仓日到平仓日的自然日差，同日开平是 0', context: 'tooltip' }),
    },
    {
      id: 'rdLot',
      text: (row) => {
        const round = row.round
        if (row.kind === 'close') return t`这一笔平掉 ${qty(round)}`
        const taken = qty(round)
        const left = qty(round, round.lotLeft)
        return row.kind === 'open'
          ? t`原 ${qty(round, round.lotQty)} · 这回拿走 ${taken} · 剩 ${left}`
          : t`拿走 ${taken} / ${qty(round, round.lotQty)} · 剩 ${left}`
      },
      tone: (row) => (row.kind === 'round' ? undefined : 'muted'),
    },
  ]
}
