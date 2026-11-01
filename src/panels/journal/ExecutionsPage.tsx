// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { LedgerAction, Account, Trade } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/DataTable'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { tradeInfo, tradeRows, type TradeTableRow } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import { EXECUTIONS_SORT, executionsColumns, executionsColumnSpecs } from '../ledger-tables/journal-columns'
import type { LedgerOutcome } from '../../ledger/outcome'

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
  const rows = useMemo(() => tradeRows(trades, accounts, places), [trades, accounts, places])
  const rowMenu = (picked: TradeTableRow[]): MenuEntry[] => [
    {
      type: 'item',
      label: picked.length > 1 ? t`删除 ${picked.length} 笔成交` : t`删除成交`,
      onSelect: () => act({ type: 'trade.delete', ids: picked.map((row) => row.id) }),
    },
  ]
  if (rows.length === 0)
    return (
      <PanelState
        title={t`没有成交记录`}
        actions={
          <>
            <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
              {t`补录成交…`}
            </Button>
            <Button onClick={() => ctx.openPanelDialog('import')}>{t`导入 CSV…`}</Button>
          </>
        }
      >
        <p>{t`台账里还没有符合过滤条件的成交。手工补录一笔，或者导入交易所的成交文件。`}</p>
      </PanelState>
    )
  return (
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
}
