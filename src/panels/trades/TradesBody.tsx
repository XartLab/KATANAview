// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { usePanelHost } from '../kit/host'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { openJournal } from '../kit/today-view'
import { DataTable } from '../kit/table/DataTable'
import { PanelState } from '../kit/PanelState'
import type { MenuEntry, PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { PendingNotice } from '../ledger-tables/PendingNotice'
import { useToday } from '../ledger-tables/use-today'
import type { Account, Trade, InstrumentSpec } from '@katanaview/ledger'
import type { Owner } from '../ledger-tables/attribution'
import { blankEntries } from '../ledger-tables/ledger-tools'
import {
  TABLE_LIMIT,
  readAccounts,
  readOrderOwners,
  readPending,
  readSpecs,
  readTrades,
  tradeInfo,
  tradeRows,
  type TradeTableRow,
} from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { tradeColumns } from '../ledger-tables/trades-columns'
import { tradeAskText } from '../ledger-tables/trades-ask'
import { StrategyBar } from '../ledger-tables/StrategyBar'
import { filterByOwner } from '../ledger-tables/attribution'
import { mergeByOrder } from '../ledger-tables/execution-tree'

// 交易表（目录「表格」组的「交易」，#237）：台账里已生效的成交，默认按时间倒序。点一行：同联动组的图表换到那个品种。
// Agent 补录的成交先是待确认，不在这张表里；表上方有一条提示，点开逐批接受或拒绝（决策记录 0014）。

const readBundle = (ledger: Parameters<typeof readAccounts>[0]) => ({
  accounts: readAccounts(ledger),
  trades: readTrades(ledger),
  pending: readPending(ledger),
  specs: readSpecs(ledger),
  owners: readOrderOwners(ledger),
})

export function TradesBody({ ctx }: { ctx: PanelContext }) {
  return ctx.settings.todayView ? <TodayTrades ctx={ctx} /> : <AllTrades ctx={ctx} />
}

function TodayTrades({ ctx }: { ctx: PanelContext }) {
  const { data, fills } = useToday(ctx)
  const specs = useLedgerRead(readSpecs)
  return (
    <TradeTable
      ctx={ctx}
      accounts={data.accounts}
      trades={fills}
      owners={data.owners}
      specs={specs}
      pendingTrades={0}
    />
  )
}

function AllTrades({ ctx }: { ctx: PanelContext }) {
  const { pending, ...bundle } = useLedgerRead(readBundle)
  return (
    <TradeTable ctx={ctx} {...bundle} pendingTrades={pending.reduce((sum, entry) => sum + entry.trades.length, 0)} />
  )
}

function TradeTable({
  ctx,
  accounts,
  trades,
  owners,
  specs,
  pendingTrades,
}: {
  ctx: PanelContext
  accounts: readonly Account[]
  trades: readonly Trade[]
  owners: ReadonlyMap<string, Owner>
  specs: ReadonlyMap<string, InstrumentSpec>
  pendingTrades: number
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const today = !!ctx.settings.todayView
  const places = useInstrumentPlaces()
  const rows = useMemo(() => {
    const fills = tradeRows(trades, accounts, places, owners)
    // 「今天」里一张委托一行：一张市价单会撮合成几十笔碎成交。逐笔在「追踪这笔单」和交易日志的成交页看
    return today ? mergeByOrder(fills).map((group) => group.head) : fills
  }, [trades, accounts, places, owners, today])
  const owner = !today && typeof ctx.settings.strategy === 'string' ? ctx.settings.strategy : ''
  const shown = useMemo(() => filterByOwner(rows, owner), [rows, owner])
  const open = (row: TradeTableRow) => {
    openSymbolOnChart(ctx, host, row.instrument)
  }
  const rowMenu = (picked: TradeTableRow[]): MenuEntry[] => [
    {
      type: 'item',
      label: t`在图上打开`,
      disabled: picked.length !== 1,
      onSelect: () => open(picked[0]),
    },
    {
      type: 'item',
      label: t`在交易日志里打开`,
      disabled: picked.length !== 1,
      onSelect: () =>
        openJournal(host, 'trips', {
          account: picked[0].accountId,
          instrument: picked[0].instrument,
          focus: `fill:${picked[0].id}`,
        }),
    },
    {
      type: 'item',
      label: t`追踪这笔单…`,
      disabled: picked.length !== 1 || picked[0].orderId === null,
      hint: picked.length === 1 && picked[0].orderId === null ? t`没有委托` : undefined,
      onSelect: () => ctx.openPanelDialog('trace', { orderId: picked[0].orderId }),
    },
  ]
  const foot = [
    !today && rows.length >= TABLE_LIMIT ? t`${plural(TABLE_LIMIT, { other: '只显示最新的 # 笔成交。' })}` : null,
  ].filter((line) => line !== null)
  return (
    <LedgerFrame ctx={ctx} strip={!today}>
      {!today && <PendingNotice ctx={ctx} count={pendingTrades} />}
      {accounts.length === 0 ? (
        <NoAccountsHint ctx={ctx} />
      ) : rows.length === 0 ? (
        <PanelState title={t`还没有成交`} />
      ) : (
        <>
          {!today && <StrategyBar ctx={ctx} rows={rows} value={owner} />}
          <DataTable
            // 换筛选时整张表重挂：live 只把真新来的行当新行，切回「全部」时别的策略的行不该一起亮
            key={owner}
            ctx={ctx}
            columns={tradeColumns}
            rows={shown}
            rowId={(row) => row.id}
            label={t`交易表`}
            live
            exportName="trades"
            defaultSort="time:desc"
            onOpen={open}
            isOpened={(row) => row.instrument === ctx.instance.symbol}
            menu={rowMenu}
            rowInfo={tradeInfo}
            askText={(picked) => tradeAskText(picked, specs)}
            panelMenu={() => blankEntries(ctx)}
            foot={foot.length ? foot.join(' ') : undefined}
          />
        </>
      )}
    </LedgerFrame>
  )
}
