import { useMemo } from 'react'
import type { Ledger } from '../../ledger/ledger-store'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/DataTable'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { LedgerFrame, NoAccounts } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import {
  positionRows,
  readAccounts,
  readPositions,
  readSpecs,
  type PositionTableRow,
} from '../ledger-tables/ledger-view'
import { useLedgerRead, usePrices } from '../ledger-tables/use-ledger'
import { positionColumns } from './positions-columns'

// 仓位表（目录「表格」组的「仓位」，#237）：持有中的仓位，从成交按账户的记账方法（FIFO 或均价）算出来。
// 点一行：同联动组的图表换到那个品种（照自选表的做法，ATAS 的颜色联动）。浮动盈亏要实时价，没有行情写「—」。

const readBundle = (ledger: Ledger) => ({
  accounts: readAccounts(ledger),
  positions: readPositions(ledger),
  specs: readSpecs(ledger),
})

export function PositionsBody({ ctx }: { ctx: PanelContext }) {
  const bundle = useLedgerRead(readBundle)
  const prices = usePrices(useMemo(() => [...new Set(bundle.positions.map((p) => p.instrument))], [bundle.positions]))
  const rows = useMemo(() => positionRows({ ...bundle, prices }), [bundle, prices])
  const open = (row: PositionTableRow) => {
    if (row.instrument !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol: row.instrument })
  }
  const rowMenu = (picked: PositionTableRow[]): MenuEntry[] => [
    {
      type: 'item',
      label: '在图上打开',
      hint: ctx.instance.group === null ? '先联动' : undefined,
      disabled: picked.length !== 1,
      onSelect: () => open(picked[0]),
    },
    { type: 'item', label: '平仓', hint: '下单还没接', disabled: true, onSelect: () => {} },
  ]
  return (
    <LedgerFrame ctx={ctx}>
      {bundle.accounts.length === 0 ? (
        <NoAccounts ctx={ctx} />
      ) : rows.length === 0 ? (
        <PanelState
          tag="空"
          title="现在没有持仓"
          actions={
            <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
              补录成交…
            </Button>
          }
        >
          <p>持仓从成交算出来：买入多于卖出是多头，反过来是空头，平完就从这里消失（已平的成交在交易表里）。</p>
        </PanelState>
      ) : (
        <DataTable
          ctx={ctx}
          columns={positionColumns}
          rows={rows}
          rowId={(row) => row.id}
          label="仓位表"
          exportName="positions"
          onOpen={open}
          isOpened={(row) => row.instrument === ctx.instance.symbol}
          menu={rowMenu}
          panelMenu={() => blankEntries(ctx)}
          foot={
            ctx.instance.group === null ? (
              <>没联动：给仓位表和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。</>
            ) : undefined
          }
        />
      )}
    </LedgerFrame>
  )
}
