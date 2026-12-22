// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { LedgerAction, JournalRow, Account, Playbook } from '@katanaview/ledger'
import { DataTable } from '../kit/table/DataTable'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import type { PanelContext } from '../kit/types'
import { journalColumns, journalColumnSpecs, JOURNAL_SORT } from '../ledger-tables/journal-columns'
import type { LedgerOutcome } from '../../ledger/outcome'

// 日志页（照 ATAS X Trading Journal 的 Journal 页，#232 实测）：每笔开平仓一行，用公共的数据表（kit/DataTable）。
// 备注和剧本直接在格子里改，经 ledgerAction（trade.annotate，挂在平仓那笔成交上，同一笔平仓拆出的几行共用）。
// 缺开仓数据的行（平的比持仓多，多出来的那段）整行标出来，不算盈亏。

export function JournalTable({
  ctx,
  rows,
  accounts,
  playbooks,
  act,
}: {
  ctx: PanelContext
  rows: readonly JournalRow[]
  accounts: readonly Account[]
  playbooks: readonly Playbook[]
  act: (action: LedgerAction) => LedgerOutcome
}) {
  const { t } = useLingui()
  const names = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const places = useInstrumentPlaces()
  const columns = useMemo(
    () => journalColumns({ accountName: (id) => names.get(id) ?? '—', playbooks, act, places }),
    [names, playbooks, act, places],
  )
  return (
    <DataTable
      ctx={ctx}
      columns={columns}
      columnSpecs={journalColumnSpecs}
      sortKey="sortJournal"
      rows={rows}
      rowId={(row) => row.key}
      label={t`日志表`}
      exportName="journal"
      defaultSort={JOURNAL_SORT}
      rowClass={(row) => (row.flags.includes('missingOpen') ? 'is-missing' : undefined)}
    />
  )
}
