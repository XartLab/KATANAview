// SPDX-License-Identifier: AGPL-3.0-only
import type { AuctionCloseRow, AuctionCloseSummary } from '@katanaview/market/cn-auction-close'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { StaleNote } from '../../ui/StaleNote'
import { formatValue, type Stale } from '../format'
import type { SymbolRowActions } from '../functions'
import type { TableColumn, TableRow } from '../table-rows'
import { DataTable } from './DataTable'

// 竞价 vs 收盘（#2704，TSP R08）：顶上一排汇总（高开几只、平均收盘涨幅、平均开盘到收盘、收盘强于竞价、收盘涨停），
// 下面逐只的表：表头点着排（默认按差值从大到小），差值按正负上色，点一行联动品种。
// 差值不画正负条（centerBar）：条是自画格（custom），DataGrid 不按自画格排序（KatanaUI data-grid 的 sortComparator 按列类型取比较），表头点了不动。数由市场包 cn-auction-close.ts 算，这里只画。
// 汇总的写法学 TSP 复盘页的盘前风向标卡（frontend/src/custom/review/，MIT，51f0929，2026-12-06 读，只学摆法）。

/** 百分数 → 表格的小数（format: 'percent' 要小数）。 */
const ratio = (percent: number | null) => (percent === null ? null : percent / 100)

export function AuctionCloseView({
  rows,
  summary,
  reason,
  onLink,
  actions,
  stale,
}: {
  rows: readonly AuctionCloseRow[]
  summary: AuctionCloseSummary
  /** 取不到的原因（竞价榜、快照取不到）；有就不画表，写原因。 */
  reason?: string | null
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
  /** 竞价榜、快照或涨停池的定时重取失败了：表与汇总照最后一次的数画，最上面写「停在 14:32 · 原因」（决策记录 0037）。 */
  stale?: Stale | null
}) {
  const { t } = useLingui()
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol' },
    { key: 'auction', label: t`竞价涨幅`, format: 'percent' },
    { key: 'close', label: t`收盘涨幅`, format: 'percent' },
    { key: 'gap', label: t`收盘 − 竞价`, format: 'percent', pin: true },
    { key: 'fromOpen', label: t`开盘到收盘`, format: 'percent' },
    {
      key: 'limitUp',
      label: t`收盘涨停`,
      item: 'badge',
      map: { true: t`涨停`, false: '' },
      tones: { true: 'up' },
    },
    { key: 'amount', label: t`竞价金额`, format: 'cnAmount', signed: false },
  ]
  const table: TableRow[] = rows.map((row) => ({
    symbol: row.symbol,
    name: row.name,
    auction: ratio(row.auction),
    close: ratio(row.close),
    gap: ratio(row.gap),
    fromOpen: ratio(row.fromOpen),
    // 涨停池取不到是 null（格子写「—」）；没涨停写空串（留白，不写「否」）。
    limitUp: row.limitUp === null ? null : row.limitUp ? 'true' : '',
    amount: row.amount,
  }))
  const pct = (percent: number | null) => formatValue(ratio(percent), 'percent')
  const stat = (label: string, value: ReactNode, tone?: string) => (
    <div className="kc-auction-close-stat">
      <dt>{label}</dt>
      <dd className={tone ? `is-${tone}` : undefined}>{value}</dd>
    </div>
  )
  const close = pct(summary.avgClose)
  const fromOpen = pct(summary.avgFromOpen)
  const known = summary.highOpen - summary.missing
  return (
    <div className="kc-auction-close">
      {/* 停更写在最上面一次（汇总与表都是旧数），不交给表格再写一遍。 */}
      {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
      <dl className="kc-auction-close-stats" aria-label={t`竞价高开股的收盘表现`}>
        {stat(t`高开`, t`${summary.highOpen} 只`)}
        {stat(t`平均收盘涨幅`, close.text, close.tone)}
        {stat(t`开盘到收盘`, fromOpen.text, fromOpen.tone)}
        {stat(t`收盘强于竞价`, known > 0 ? `${summary.stronger} / ${known}` : '—')}
        {stat(t`收盘涨停`, summary.limitUps === null ? '—' : t`${summary.limitUps} 只`)}
      </dl>
      {summary.missing > 0 && (
        <p className="kc-auction-close-note">{t`${summary.missing} 只高开股没有收盘数（停牌或快照里没有），不算进平均。`}</p>
      )}
      <DataTable
        columns={columns}
        sections={[{ key: 'all', rows: table }]}
        reason={reason}
        empty={t`这一天没有竞价数据`}
        onRow={(row) => onLink(String(row.symbol))}
        rowLabel={(row) => t`联动到 ${String(row.name)}`}
        symbolOf={(row) => String(row.symbol)}
        actions={actions}
        cn
        sortable={{ id: 'gap', desc: true }}
      />
    </div>
  )
}
