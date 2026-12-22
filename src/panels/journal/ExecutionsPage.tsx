// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { LedgerAction, Account, Trade } from '@katanaview/ledger'
import { DataTable } from '../kit/table/DataTable'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { readOrderOwners, tradeInfo, tradeRows, type TradeTableRow } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { EXECUTIONS_SORT, executionsColumns, executionsColumnSpecs } from '../ledger-tables/journal-columns'
import type { LedgerOutcome } from '../../ledger/outcome'
import { useDisplayZone } from '../../time/use-display-zone'
import { CorpActions, useCorpEntries } from '../ledger-tables/CorpActions'

// 成交页（照 ATAS X Trading Journal 的 Executions 页，#232 实测）：台账里已生效的原始成交，用来核对；列和「交易」表同一套
// （trades/trades-columns.tsx），成交号、委托号在右键菜单底部。ATAS 的右键有 Remove：这里是右键菜单的「删除」。
// 补录窗是四张表共用的（ledger-tables/ExecutionDialog）。Agent 补录的待确认成交不在这张表里，面板顶上的提示条里逐批接受或拒绝。

export function ExecutionsPage({
  ctx,
  trades,
  accounts,
  act,
}: {
  ctx: PanelContext
  trades: readonly Trade[]
  accounts: readonly Account[]
  act: (action: LedgerAction) => LedgerOutcome
}) {
  const { t } = useLingui()
  const places = useInstrumentPlaces()
  const owners = useLedgerRead(readOrderOwners)
  const rows = useMemo(() => tradeRows(trades, accounts, places, owners), [trades, accounts, places, owners])
  const zone = useDisplayZone()
  // 公司行为（#2984）：表里这些成交所在的（账户，品种）的送转、红利、红利税，写在表上面；送转那一笔在表里写「送转」、价格写「—」
  const sources = useMemo(() => {
    const seen = new Map<string, { accountId: string; instrument: string }>()
    for (const trade of trades)
      seen.set(`${trade.accountId}|${trade.instrument}`, { accountId: trade.accountId, instrument: trade.instrument })
    return [...seen.values()]
  }, [trades])
  const corp = useCorpEntries({ sources })
  const currencyOf = (accountId: string) => accounts.find((account) => account.id === accountId)?.currency ?? ''
  const rowMenu = (picked: TradeTableRow[]): MenuEntry[] => [
    {
      type: 'item',
      label: picked.length > 1 ? t`删除 ${picked.length} 笔成交` : t`删除成交`,
      onSelect: () => act({ type: 'trade.delete', ids: picked.map((row) => row.id) }),
    },
  ]
  if (rows.length === 0) return <PanelState title={t`没有成交记录`} />
  const table = (
    <DataTable
      ctx={ctx}
      columns={executionsColumns}
      columnSpecs={executionsColumnSpecs}
      sortKey="sortExecutions"
      rows={rows}
      rowId={(row) => row.id}
      label={t`成交表`}
      exportName="executions"
      defaultSort={EXECUTIONS_SORT}
      menu={rowMenu}
      rowInfo={tradeInfo}
      panelMenu={() => blankEntries(ctx)}
    />
  )
  if (corp.length === 0) return table
  return (
    <div className="kc-corp-page">
      <div className="kc-corp-page-top">
        <CorpActions entries={corp} currency={currencyOf} zone={zone} multi />
      </div>
      {table}
    </div>
  )
}
