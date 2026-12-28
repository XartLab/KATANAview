// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { SymbolRowActions } from '../functions'
import { beijingDay, clockMinute, countText, speedBoard } from '../intraday-model'
import type { TableColumn, TableData } from '../table-rows'
import { useNow } from '../../ui/use-now'
import { DataTable } from './DataTable'
import { RuleInfo } from './RuleInfo'
import '../../styles/intraday.css'

// 涨速 / 跌速（#2689，对齐表复盘吧 Z09）：cn.speed 的 5 分钟差分，表头写实际比的是几分钟前；样本不够时写攒了几分钟。

export function SpeedBoardView({
  data,
  direction,
  asOf,
  onLink,
  actions,
}: {
  data: TableData
  direction: 'up' | 'down'
  asOf: number | null
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
}) {
  const { t } = useLingui()
  const now = useNow(60_000)
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null)
  const board = useMemo(() => speedBoard(data.rows, direction), [data.rows, direction])
  const { span, pending } = board
  const name = direction === 'up' ? t`涨速` : t`跌速`
  // 快照约一分钟一份，实际比的常是 5 到 6 分钟前：照实写在表头。
  const label =
    span === null ? name : span.min === span.max ? t`${name} · ${span.min}分` : t`${name} · ${span.min}–${span.max}分`
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: 96 },
    { key: 'speed', label, format: 'percent' },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
    { key: 'last', label: t`最新`, format: 'price', digits: 2 },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
  ]
  return (
    <div className="kc-im" data-testid="speed-board">
      <div className="kc-im-head">
        <span className="kc-im-count" role="status">
          {pending !== null ? t`样本 ${pending} 分钟` : t`${countText(board.rows.length)} 只`}
        </span>
        {asOf !== null && (
          <span className="kc-im-asof">
            {beijingDay(asOf) === beijingDay(now)
              ? t`${clockMinute(asOf)} 更新`
              : t`交易日 ${beijingDay(asOf)} · ${clockMinute(asOf)} 更新`}
          </span>
        )}
        <RuleInfo
          text={t`涨速 = 此刻价 ÷ 5 分钟前的快照价 − 1，表头写实际比的是几分钟前。不跨午休与隔夜，样本不满 5 分钟不算。`}
        />
      </div>
      <DataTable
        fill
        columns={columns}
        sections={[{ key: 'all', rows: board.rows }]}
        reason={data.reason}
        stale={data.stale}
        exchangeZone={data.exchangeZone}
        cn
        empty={pending !== null ? t`已攒 ${pending} 分钟的行情，满 5 分钟后给出涨速` : t`盘中才有涨速`}
        sort={sort}
        onSortChange={(next) => setSort(next && next.id !== sort?.id ? { id: next.id, desc: true } : next)}
        onRow={(row) => onLink(String(row.symbol))}
        rowLabel={(row) => t`联动到 ${String(row.name)}`}
        symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
        actions={actions}
      />
    </div>
  )
}
