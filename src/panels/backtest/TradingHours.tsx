// SPDX-License-Identifier: AGPL-3.0-only
import { MatrixHeat } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import type { BacktestTrade } from '../../connections/sources/research'
import { zoneLabel, type DisplayZone } from '../../time/zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { tradingHours } from './report-model'

// #3131：星期 × 小时参考 https://uiarc.dev/components/blocks/activity-terrain（2026-12-24），
// 从报告查单笔参考 https://openmarket.xyz/wrun/strategies/reading-the-tester。格内显示净盈亏，悬停看笔数。
const columns = Array.from({ length: 24 }, (_, hour) => ({
  id: String(hour),
  label: `${String(hour).padStart(2, '0')}:00`,
}))

export function TradingHours({
  trades,
  zone,
  signed,
  renderTrades,
}: {
  trades: readonly BacktestTrade[]
  zone: DisplayZone
  signed: (value: number) => string
  renderTrades: (rows: readonly BacktestTrade[], key: string) => ReactNode
}) {
  const { t } = useLingui()
  const week = useMemo(() => tradingHours(trades, zone), [trades, zone])
  // 行情更新会替换回测数组。保留所选时段，逐次用新结果找交易；报告、参数或时区切换由外层 key 重置。
  const [selected, setSelected] = useState<{ row: number; col: number } | null>(null)
  const [counting, setCounting] = useState(false)
  if (!week.some((day) => day.some(Boolean)))
    return <p className="kc-backtest-note">{t`暂无出场时间和价格完整的已平仓交易。`}</p>
  const days = [t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`, t`周日`]
  const rows = week.map((day, index) => ({
    id: String(index),
    label: days[index]!,
    cells: day.map((cell) => {
      if (!cell) return null
      return counting
        ? { value: cell.trades.length, reason: t`净盈亏 ${signed(cell.pnl)}` }
        : { value: cell.pnl, reason: t`${cell.trades.length} 笔` }
    }),
  }))
  const cell = selected && week[selected.row]![selected.col]
  const time = selected && `${days[selected.row]} · ${columns[selected.col]!.label}`
  if (selected && cell)
    return (
      <>
        <div className="kc-backtest-bar">
          <Button size="sm" onClick={() => setSelected(null)}>{t`全部时段`}</Button>
          <span>
            {t`${time} · ${cell.trades.length} 笔 · 净盈亏 ${signed(cell.pnl)}`} · {zoneLabel(zone)}
          </span>
        </div>
        {renderTrades(cell.trades, `${selected.row}:${selected.col}`)}
      </>
    )
  return (
    <>
      <div className="kc-backtest-bar">
        <Segmented
          size="sm"
          label={t`时段统计`}
          value={counting ? 'count' : 'pnl'}
          onValue={(value) => setCounting(value === 'count')}
          options={[
            ['pnl', t`净盈亏`],
            ['count', t`交易笔数`],
          ]}
        />
        <span className="kc-backtest-note">{t`已平仓 · 按进场小时 · ${zoneLabel(zone)}`}</span>
      </div>
      <MatrixHeat
        className="kc-backtest-hours"
        columns={columns}
        rows={rows}
        sortable={false}
        scale={counting ? 'sequential' : 'diverging'}
        formatValue={counting ? (value) => t`${value} 笔` : signed}
        selected={selected}
        onSelect={(row, col) => setSelected({ row: Number(row), col: Number(col) })}
        labels={{
          grid: t`交易时段`,
          corner: t`进场`,
          value: counting ? t`交易笔数` : t`净盈亏`,
          reason: counting ? t`损益` : t`已平仓`,
          legend: counting ? { low: t`少`, high: t`多` } : { low: t`亏损`, high: t`盈利` },
          cell: (day, hour, value, count) => `${day} · ${hour} · ${value} · ${count ?? t`无交易`}`,
        }}
      />
      {selected && <p aria-live="polite">{t`${time} · 无已平仓交易`}</p>}
    </>
  )
}
