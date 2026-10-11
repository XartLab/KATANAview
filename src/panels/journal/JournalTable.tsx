import { useMemo, useState } from 'react'
import type { LedgerAction, LedgerResult } from '../../ledger/actions'
import type { JournalRow } from '../../ledger/journal'
import { resultOf } from '../../ledger/journal-stats'
import type { Account, Playbook } from '../../ledger/types'
import {
  codeOf,
  DEFAULT_SORT,
  formatAmount,
  formatDateTime,
  formatPnl,
  pnlClass,
  sortRows,
  type SortKey,
  type SortState,
} from './journal-view'
import { NoteCell } from './NoteCell'
import { PlaybookCell } from './PlaybookCell'
import { VirtualTable, type TableColumn } from './VirtualTable'

// 日志页（照 ATAS X Trading Journal 的 Journal 页，#232 实测）：每笔开平仓一行。列：账户、品种、开仓时间 / 价、数量、平仓时间 / 价、
// 盈亏跳数、盈亏、佣金、备注、剧本；默认按开仓时间。备注和剧本直接在格子里改，经 ledgerAction（trade.annotate，挂在平仓那笔成交上，
// 同一笔平仓拆出的几行共用）。缺开仓数据的行（平的比持仓多，多出来的那段）整行标出来，不算盈亏。

const flagTitle = (row: JournalRow): string | undefined =>
  row.flags.includes('missingOpen')
    ? '缺开仓数据：平仓的数量比持仓多，多出来的这一段没有对应的开仓记录，不算盈亏，也不进统计。补上缺的开仓成交就会配上。'
    : row.flags.includes('averaged')
      ? '均价法：开仓价是持仓均价，开仓时间是这一轮第一次开仓的时间。'
      : undefined

export function JournalTable({
  rows,
  accounts,
  playbooks,
  act,
}: {
  rows: readonly JournalRow[]
  accounts: readonly Account[]
  playbooks: readonly Playbook[]
  act: (action: LedgerAction) => LedgerResult
}) {
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT)
  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])
  const names = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const header = (key: SortKey) => ({
    dir: sort.key === key ? sort.dir : null,
    onSort: () =>
      setSort((current) =>
        current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' },
      ),
  })
  const columns: TableColumn<JournalRow>[] = [
    { id: 'account', label: '账户', width: 96, render: (row) => names.get(row.accountId) ?? '—' },
    { id: 'instrument', label: '品种', width: 120, render: (row) => codeOf(row.instrument) },
    {
      id: 'open',
      label: '开仓时间',
      width: 156,
      sort: header('open'),
      render: (row) => <span className="kc-jr-num">{formatDateTime(row.openTime)}</span>,
    },
    {
      id: 'openPrice',
      label: '开仓价',
      width: 84,
      align: 'end',
      render: (row) => <span className="kc-jr-num">{formatAmount(row.openPrice)}</span>,
    },
    {
      id: 'qty',
      label: '数量',
      width: 84,
      align: 'end',
      render: (row) => (
        <span className="kc-jr-num">
          <small className={row.direction === 'long' ? 'is-up' : 'is-down'}>
            {row.direction === 'long' ? '多' : '空'}
          </small>{' '}
          {formatAmount(row.qty)}
        </span>
      ),
    },
    {
      id: 'close',
      label: '平仓时间',
      width: 156,
      sort: header('close'),
      render: (row) => <span className="kc-jr-num">{formatDateTime(row.closeTime)}</span>,
    },
    {
      id: 'closePrice',
      label: '平仓价',
      width: 84,
      align: 'end',
      render: (row) => <span className="kc-jr-num">{formatAmount(row.closePrice)}</span>,
    },
    {
      id: 'ticks',
      label: '盈亏（跳）',
      width: 84,
      align: 'end',
      render: (row) => <span className={`kc-jr-num ${pnlClass(row.ticks)}`}>{formatPnl(row.ticks, 2)}</span>,
    },
    {
      id: 'pnl',
      label: '盈亏',
      width: 96,
      align: 'end',
      sort: header('pnl'),
      render: (row) => (
        <span className={`kc-jr-num ${pnlClass(row.pnl)}`} title="毛盈亏，没扣佣金">
          {formatPnl(row.pnl)}
          {row.pnl !== null && <small> {row.pnlCurrency}</small>}
        </span>
      ),
    },
    {
      id: 'fees',
      label: '佣金',
      width: 90,
      align: 'end',
      render: (row) => (
        <span className="kc-jr-num">
          {row.fees.length ? row.fees.map((f) => `${formatAmount(f.amount)} ${f.currency}`).join('，') : '—'}
        </span>
      ),
    },
    {
      id: 'net',
      label: '净盈亏',
      width: 96,
      align: 'end',
      render: (row) => {
        const net = resultOf(row)?.net ?? null
        return (
          <span className={`kc-jr-num ${pnlClass(net)}`} title="盈亏减同币种佣金，统计用的就是它">
            {formatPnl(net)}
          </span>
        )
      },
    },
    {
      id: 'note',
      label: '备注',
      width: 180,
      grow: true,
      render: (row) => (
        <NoteCell
          value={row.note}
          label={`备注：${codeOf(row.instrument)} ${formatDateTime(row.closeTime)} 平仓`}
          onSave={(note) => act({ type: 'trade.annotate', id: row.closeId, note })}
        />
      ),
    },
    {
      id: 'playbook',
      label: '剧本',
      width: 150,
      render: (row) => (
        <PlaybookCell
          value={row.playbookId}
          playbooks={playbooks}
          label={`剧本：${codeOf(row.instrument)} ${formatDateTime(row.closeTime)} 平仓`}
          onPick={(playbookId) => act({ type: 'trade.annotate', id: row.closeId, playbookId })}
        />
      ),
    },
  ]
  return (
    <VirtualTable
      label="日志"
      columns={columns}
      rows={sorted}
      rowKey={(row) => row.key}
      rowClass={(row) => (row.flags.includes('missingOpen') ? 'is-missing' : '')}
      rowTitle={flagTitle}
    />
  )
}
