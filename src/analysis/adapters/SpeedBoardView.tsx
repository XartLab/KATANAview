// SPDX-License-Identifier: AGPL-3.0-only
import { Stack } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { SymbolRowActions } from '../functions'
import { speedBoard } from '../intraday-model'
import type { TableColumn, TableData, TableRow } from '../table-rows'
import { TextView } from '../views/TextView'
import { DataTable } from './DataTable'
import { FILL } from './IntradaySignalsView'

// 5 分钟涨速 / 跌速（#2689，对齐表复盘吧 Z09）：cn.speed 按涨速排，涨速榜从高到低、跌速榜从低到高。
// 涨速是真实的差分（此刻价 ÷ 不晚于 5 分钟前最近一次快照价 − 1），表头写比的是几分钟前（两份快照实际相隔的分钟，快照约一分钟一份，所以常是 5–6 分钟）；
// 缓冲还不够 5 分钟（服务刚起、开盘与午后开盘头几分钟）时不硬算，写「样本 n 分钟」。表撑满格子、只画看得见的行。

export function SpeedBoardView({
  data,
  direction,
  onLink,
  actions,
  footnote,
}: {
  data: TableData
  direction: 'up' | 'down'
  onLink: (symbol: string) => void
  actions?: SymbolRowActions
  /** 格子底下的说明与出处。 */
  footnote?: string
}) {
  const { t } = useLingui()
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null)
  const board = useMemo(() => speedBoard(data.rows, direction), [data.rows, direction])
  const span = board.span
  const speedLabel =
    span === null
      ? t`5 分钟涨速`
      : span.min === span.max
        ? t`涨速 · ${span.min} 分钟`
        : t`涨速 · ${span.min}–${span.max} 分钟`
  const columns: TableColumn[] = [
    { key: 'name', label: t`名称`, item: 'symbol', maxWidth: 150 },
    { key: 'speed', label: speedLabel, format: 'percent', item: 'centerBar' },
    { key: 'changePercent', label: t`涨跌幅`, format: 'percent' },
    { key: 'last', label: t`最新`, format: 'price', digits: 2 },
    { key: 'amount', label: t`成交额`, format: 'cnAmount', signed: false },
    { key: 'turnoverRate', label: t`换手`, format: 'percent', signed: false },
  ]
  const empty =
    board.pending !== null
      ? t`样本 ${board.pending} 分钟：本机服务攒满 5 分钟的快照才有涨速（它开着、有面板在看时约一分钟存一份）`
      : t`还没有涨速（本机服务还没存下快照）`
  return (
    <Stack gap="space-2" style={FILL}>
      <DataTable
        fill
        columns={columns}
        sections={[{ key: 'all', rows: board.rows }]}
        reason={data.reason}
        stale={data.stale}
        exchangeZone={data.exchangeZone}
        cn
        empty={empty}
        sort={sort}
        onSortChange={(next) => setSort(next && next.id !== sort?.id ? { id: next.id, desc: true } : next)}
        onRow={(row: TableRow) => onLink(String(row.symbol))}
        rowLabel={(row) => t`联动到 ${String(row.name)}`}
        symbolOf={(row) => (typeof row.symbol === 'string' ? row.symbol : undefined)}
        actions={actions}
      />
      {footnote && <TextView text={footnote} variant="note" />}
    </Stack>
  )
}
