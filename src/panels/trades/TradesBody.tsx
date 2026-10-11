import { useMemo } from 'react'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/DataTable'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { LedgerFrame, NoAccounts } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import {
  TABLE_LIMIT,
  readAccounts,
  readPending,
  readTrades,
  tradeInfo,
  tradeRows,
  type TradeTableRow,
} from '../ledger-tables/ledger-view'
import { useLedgerRead } from '../ledger-tables/use-ledger'
import { tradeColumns } from './trades-columns'

// 交易表（目录「表格」组的「交易」，#237）：台账里已生效的成交，默认按时间倒序。点一行：同联动组的图表换到那个品种。
// Agent 补录的成交先是待确认，不在这张表里；表上方有一条提示，点开逐批接受或拒绝（决策记录 0014）。

const readBundle = (ledger: Parameters<typeof readAccounts>[0]) => ({
  accounts: readAccounts(ledger),
  trades: readTrades(ledger),
  pending: readPending(ledger),
})

export function TradesBody({ ctx }: { ctx: PanelContext }) {
  const { accounts, trades, pending } = useLedgerRead(readBundle)
  const rows = useMemo(() => tradeRows(trades, accounts), [trades, accounts])
  const pendingTrades = pending.reduce((sum, entry) => sum + entry.trades.length, 0)
  const open = (row: TradeTableRow) => {
    if (row.instrument !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol: row.instrument })
  }
  const rowMenu = (picked: TradeTableRow[]): MenuEntry[] => [
    {
      type: 'item',
      label: '在图上打开',
      hint: ctx.instance.group === null ? '先联动' : undefined,
      disabled: picked.length !== 1,
      onSelect: () => open(picked[0]),
    },
  ]
  const foot = [
    ctx.instance.group === null
      ? '没联动：给交易表和图表选同一个联动组（左上角的圆点），点一行就在那张图上打开。'
      : null,
    rows.length >= TABLE_LIMIT ? `只显示最新的 ${TABLE_LIMIT} 笔成交。` : null,
  ].filter((line) => line !== null)
  return (
    <LedgerFrame ctx={ctx}>
      {pendingTrades > 0 && (
        <div className="kc-lt-pending" role="status">
          <span>Agent 补录了 {pendingTrades} 笔，待你确认</span>
          <Button size="sm" variant="primary" onClick={() => ctx.openPanelDialog('pending')}>
            查看…
          </Button>
        </div>
      )}
      {accounts.length === 0 ? (
        <NoAccounts ctx={ctx} />
      ) : rows.length === 0 ? (
        <PanelState
          tag="空"
          title="还没有成交"
          actions={
            <>
              <Button variant="primary" onClick={() => ctx.openPanelDialog('execution')}>
                补录成交…
              </Button>
              <Button onClick={() => ctx.openPanelDialog('import')}>导入 CSV…</Button>
            </>
          }
        >
          <p>补录或导入的成交会出现在这里，最新的在最上面。</p>
        </PanelState>
      ) : (
        <DataTable
          ctx={ctx}
          columns={tradeColumns}
          rows={rows}
          rowId={(row) => row.id}
          label="交易表"
          exportName="trades"
          defaultSort="time:desc"
          onOpen={open}
          isOpened={(row) => row.instrument === ctx.instance.symbol}
          menu={rowMenu}
          rowInfo={tradeInfo}
          panelMenu={() => blankEntries(ctx)}
          foot={foot.length ? foot.join(' ') : undefined}
        />
      )}
    </LedgerFrame>
  )
}
