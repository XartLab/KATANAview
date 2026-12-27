// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { LedgerAction, Account, Trade } from '@katanaview/ledger'
import { DataTable } from '../kit/table/DataTable'
import { parseSort, sortHeads } from '../kit/table/data-table-model'
import { execTreeRows, mergeByOrder, type ExecRow } from './execution-tree'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { readOrderOwners, tradeInfo, tradeRows } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { EXECUTIONS_SORT, executionsColumns, executionsColumnSpecs } from '../ledger-tables/journal-columns'
import type { LedgerOutcome } from '../../ledger/outcome'
import {
  RfqLegAndTcaDrawer,
  RfqSettlementCreditPanel,
  RfqTcaMandateChart,
  type RfqLegAndTcaDrawerProps,
  type RfqSettlementCreditPanelProps,
} from '../kit/rfq'

// 成交页按委托合并：一张委托一行（笔数按委托，不按碎成交），点开看逐笔（execution-tree.ts）。
// 成交页（照 ATAS X Trading Journal 的 Executions 页，#232 实测）：台账里已生效的原始成交，用来核对；列和「交易」表同一套
// （trades/trades-columns.tsx），成交号、委托号在右键菜单底部。ATAS 的右键有 Remove：这里是右键菜单的「删除」。
// 补录窗是四张表共用的（ledger-tables/ExecutionDialog）。Agent 补录的待确认成交不在这张表里，面板顶上的提示条里逐批接受或拒绝。

export function ExecutionsPage({
  ctx,
  trades,
  accounts,
  act,
  rfqTca,
  settlementCredit,
}: {
  ctx: PanelContext
  trades: readonly Trade[]
  accounts: readonly Account[]
  act: (action: LedgerAction) => LedgerOutcome
  rfqTca?: RfqLegAndTcaDrawerProps | null
  settlementCredit?: RfqSettlementCreditPanelProps | null
}) {
  const { t } = useLingui()
  const places = useInstrumentPlaces()
  const owners = useLedgerRead(readOrderOwners)
  const rows = useMemo(() => tradeRows(trades, accounts, places, owners), [trades, accounts, places, owners])
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const groups = useMemo(() => mergeByOrder(rows), [rows])
  const known = useMemo(() => executionsColumns.map((column) => column.id), [])
  const sort = parseSort(ctx.settings.sortExecutions, known) ?? parseSort(EXECUTIONS_SORT, known)
  const tree = useMemo(() => {
    const column = executionsColumns.find((item) => item.id === sort?.id)
    const heads = sortHeads(
      groups,
      column && { ...column, text: (g) => column.text(g.head), sort: column.sort && ((g) => column.sort!(g.head)) },
      sort,
      (a, b) => a.head.time - b.head.time || (a.head.id < b.head.id ? -1 : 1),
    )
    return execTreeRows(heads, open)
  }, [groups, open, sort])
  const rowMenu = (picked: ExecRow[]): MenuEntry[] => {
    const ids = [...new Set(picked.flatMap((row) => row.fillIds))]
    // 删除前写明是哪个账户的：两个账户可以同名，所以名字后面跟内部编号的尾巴
    const owners = [...new Set(picked.map((row) => t`${row.account}（${row.accountId.slice(-4)}）`))].join(t`、`)
    return [
      {
        type: 'item',
        label: ids.length > 1 ? t`删除 ${ids.length} 笔成交（账户 ${owners}）` : t`删除成交（账户 ${owners}）`,
        onSelect: () => act({ type: 'trade.delete', ids }),
      },
    ]
  }
  const table =
    rows.length === 0 ? (
      <PanelState title={t`没有成交记录`} />
    ) : (
      <DataTable
      ctx={ctx}
      columns={executionsColumns}
      columnSpecs={executionsColumnSpecs}
      sortKey="sortExecutions"
      rows={tree}
      rowId={(row) => `${row.level}:${row.id}`}
      presorted
      rowTree={(row) => ({ level: row.level, expanded: row.count > 1 && row.level === 1 ? row.expanded : undefined })}
      onOpen={(row) => {
        if (row.level === 1 && row.count > 1)
          setOpen((set) => {
            const next = new Set(set)
            if (!next.delete(row.id)) next.add(row.id)
            return next
          })
      }}
      rowClass={(row) => (row.level === 2 ? 'is-detail is-order' : undefined)}
      label={t`成交表`}
      exportName="executions"
      defaultSort={EXECUTIONS_SORT}
      menu={rowMenu}
      rowInfo={tradeInfo}
      panelMenu={() => (ctx.instance.kind === 'accounts' ? [] : blankEntries(ctx))}
    />
    )
  if (!rfqTca && !settlementCredit) return table
  return (
    <div className="kc-exec-rfq-host">
      {table}
      {rfqTca && <RfqLegAndTcaDrawer {...rfqTca} />}
      {rfqTca?.tcaReport && <RfqTcaMandateChart tcaReport={rfqTca.tcaReport} />}
      {settlementCredit && <RfqSettlementCreditPanel {...settlementCredit} />}
    </div>
  )
}
