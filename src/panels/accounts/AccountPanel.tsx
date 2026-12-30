// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 2026-12-22 移自 design/account-board/AccountPanel.tsx，改编自 XartLab/KatanaUI 0a7c4963 的
// gallery/patterns/position-monitoring.tsx 与 blocks/positions-table/positions-orders-tabs.tsx。
// Copyright (c) 2026 Curry，许可见 design/account-board/LICENSE-katanaui。
import { useCallback, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@katana-ui/react'
import { ChevronDown } from 'lucide-react'
import { buttonClass } from '../../ui/Button'
import { useTableDensity } from '../../analysis/adapters/density'
import { accountTabScroll } from './account-tab-scroll'
import {
  AccountEquity,
  DataGrid,
  OrdersTable,
  type GridColumn,
  type GridColumnLayout,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { formatMoneyAmount, formatPrice, formatQty, type Account, type Ledger, type Order } from '@katanaview/ledger'
import { OrderBracketsButton } from './OrderBracketsButton'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { exitCover } from '../ledger-tables/position-levels'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { isLiquidation, pricingText, pricingTitle, tradeSideText } from '../ledger-tables/ledger-view'
import { IntradayMark } from '../ledger-tables/IntradayMark'
import { CashEquity } from './CashEquity'
import { stoppedText } from '../ledger-tables/position-risk'
import { openSourceIds } from '../../connections/connect/connection'
import { useDirectory } from '../../connections/sources/data-sources'
import { contractLot, contractsHint } from '../ledger-tables/contract-lot'
import { FundsView } from './FundsView'
import { AccountPositionsTable } from './AccountPositionsTable'
import { AccountOrderHistory } from './AccountOrderHistory'
import { accountLabels } from './account-labels'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneShort } from '../../time/zone'
import { cancelCurrentOrder } from './cancel-order'
import { checkPosition, manageable } from './position-action'
import { BitOrders } from './BitOrders'
import { LotReminderStrip } from '../ledger-tables/LotReminderStrip'
import { bitOrders, mergeFills, type MergedFill, type accountDetails, type accountFills } from './account-data'
import { sortHeads } from '../kit/table/data-table-model'
import type { EngineMarks } from './engine-pnl'
import { scopeOf } from '../ledger-tables/book-overview'
import { OldFeesNote } from './OldFeesNote'
import { EnginePnlNote } from './EnginePnlNote'

// 白板读数和 KatanaUI gallery/pages/account.tsx 的展示阈值。只对模拟保证金占用率标档，不作用于实盘风控。
const thresholds = { warn: 50, danger: 80 }
type Fill = ReturnType<typeof accountFills>[number]

// 仓位表与 KatanaUI 0.8.0 的 OrdersTable 均未透传 DataGrid.onOpen（2026-12-22 核对）。
// 只在这两页接收普通点击和网格内的回车。行号会随排序改变，用 data-row 对到原始记录。
function rowActions(rows: { id: string; instrument: string }[], open: (row: { instrument: string }) => void) {
  const openRow = (id?: string) => {
    const row = rows.find((item) => item.id === id)
    if (row) open(row)
  }
  return {
    onClick(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey
      )
        return
      const target = event.target
      if (
        !(target instanceof Element) ||
        target.closest('button, a, input, select, textarea, [role="button"], [contenteditable]')
      )
        return
      const row = target.closest<HTMLElement>('[role="row"][data-row]')
      if (row && event.currentTarget.contains(row)) openRow(row.dataset.row)
    },
    onKeyDownCapture(event: KeyboardEvent) {
      const grid = event.target
      if (
        event.key !== 'Enter' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        !(grid instanceof HTMLElement) ||
        grid.role !== 'grid'
      )
        return
      const active = grid.getAttribute('aria-activedescendant')
      const row = active && grid.ownerDocument.getElementById(active)
      if (row && grid.contains(row)) openRow(row.dataset.row)
    },
  }
}

export function AccountPanel({
  ctx,
  details,
  account,
  controls,
  fills,
  journal,
  risk,
  engine = null,
}: {
  ctx: PanelContext
  account: Account
  controls: ReactNode
  details: ReturnType<typeof accountDetails>
  fills: Fill[]
  journal?: () => ReactNode
  risk?: () => ReactNode
  engine?: EngineMarks | null
}) {
  const { t } = useLingui()
  const zone = zoneShort(useDisplayZone())
  const labels = accountLabels(zone)
  const places = useInstrumentPlaces()
  const [sort, setSort] = useState<SortSpec | null>(null)
  const [openFills, setOpenFills] = useState<ReadonlySet<string>>(new Set())
  const merged = useMemo(() => mergeFills(fills), [fills])
  const { equity, positions, orders } = details
  const bit = account.venue?.bit
  // 矮面板（AccountsBody 按容器高给的 compact）：成交表用紧的一档；当前委托表上面那条「N 张委托」页签上已经有数，不画
  const short = useTableDensity() === 'compact'
  const accountId = account.id
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  const lotOf = (instrument: string) => contractLot(directory?.byRef.get(instrument))
  const canCancel = useSelector(
    host.execution.store,
    (state) => !bit && state.connected && host.execution.tradable(account),
  )
  const [canceling, setCanceling] = useState<ReadonlySet<string>>(() => new Set())
  const [failure, setFailure] = useState<string | null>(null)
  const [positionFailure, setPositionFailure] = useState<string | null>(null)
  const positionAction = (action: 'close' | 'protect') =>
    canCancel && manageable(account)
      ? ({ id }: { id: string }) => {
          const leg = positions.find((row) => row.id === id)?.closeLeg
          if (!leg) return setPositionFailure(t`该仓位已不存在，请返回仓位列表`)
          const { version, error } = checkPosition(host, ctx, leg)
          if (!version) return setPositionFailure(error)
          setPositionFailure(null)
          ctx.openPanelDialog('position', { action, leg, version })
        }
      : undefined
  const cancel = ({ id }: { id: string }) => {
    void cancelCurrentOrder(host, accountId, id, (busy) => {
      if (busy) setFailure(null)
      setCanceling((current) => {
        const next = new Set(current)
        if (busy) next.add(id)
        else next.delete(id)
        return next
      })
    }).then((message) => {
      if (message) setFailure(message)
    })
  }
  const openChart = ({ instrument }: { instrument: string }) => {
    if (instrument !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol: instrument })
  }
  const amount = (value: number) => (Number.isFinite(value) ? formatMoneyAmount(String(value), equity.currency) : '—')
  const columns: GridColumn<MergedFill>[] = [
    { id: 'symbol', type: 'symbol', value: (row) => row.symbol },
    {
      id: 'side',
      type: 'side',
      value: (row) => row.side,
      // 窄窗里「成交价依据」会收起来，强平要在方向这一格就看得出
      text: (row) => (isLiquidation(row) ? tradeSideText(row) : labels.ORDERS_LABELS.side[row.side]),
    },
    {
      id: 'price',
      type: 'price',
      value: (row) => row.price,
      text: (row) => formatPrice(row.price, places(row.instrument).price),
      // 模拟盘的成交写清按哪个价、滑点挪了多少、费用逐项（#3044）
      title: (row) => (row.trade ? pricingTitle({ ...row.trade, places: places(row.instrument) }) : undefined),
    },
    {
      id: 'basis',
      value: (row) => pricingText({ pricing: row.pricing }),
      tone: (row) => (row.pricing ? undefined : 'muted'),
      title: (row) => (row.trade ? pricingTitle({ ...row.trade, places: places(row.instrument) }) : undefined),
    },
    {
      id: 'quantity',
      type: 'quantity',
      value: (row) => row.quantity,
      text: (row) => formatQty(row.quantity, places(row.instrument).qty),
    },
    { id: 'fees', value: (row) => row.fees, title: (row) => row.feeItems },
    { id: 'time', type: 'time', value: (row) => row.time, text: (row) => formatDateTime(row.time) },
  ]
  // 只排委托这一层，展开的逐笔跟在自己的委托后面
  const sortColumn = columns.find((column) => column.id === sort?.id)
  const heads = sortHeads(
    merged,
    sortColumn && {
      kind:
        sortColumn.type === 'price' || sortColumn.type === 'quantity'
          ? 'number'
          : sortColumn.type === 'time'
            ? 'time'
            : 'text',
      text: (group) => {
        const value = sortColumn.value?.(group.head)
        return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
      },
      sort: (group) => {
        const value = sortColumn.value?.(group.head)
        return typeof value === 'string' || typeof value === 'number' ? value : undefined
      },
    },
    sort,
    () => 0,
  )
  const fillRows = heads.flatMap((group) =>
    group.head.count > 1 && openFills.has(group.head.id)
      ? [{ ...group.head, expanded: true }, ...group.children]
      : [group.head],
  )
  const layout: GridColumnLayout[] = [
    { id: 'symbol', label: t`品种`, width: 128, visible: true },
    { id: 'side', label: t`方向`, width: 72, visible: true },
    { id: 'price', label: t`成交价`, width: 110, visible: true, align: 'end' },
    { id: 'basis', label: t`成交价依据`, width: 176, visible: true },
    { id: 'quantity', label: t`成交数量`, width: 110, visible: true, align: 'end' },
    { id: 'fees', label: t`手续费`, width: 128, visible: true, align: 'end' },
    { id: 'time', label: t`成交时间（${zone}）`, width: 176, visible: true, align: 'end' },
  ]
  // 复用旧存档的订单页与范围，首行即可切换，不再套第二组页签。
  const { accountTab, orderHistory, equityExpanded } = ctx.settings
  const showProtection =
    accountTab === 'positions' &&
    canCancel &&
    manageable(account) &&
    account.source === 'paper' &&
    account.paper?.market === 'crypto' &&
    positions.length > 0
  const exits = useLedgerRead(
    useCallback(
      (ledger: Ledger) => {
        const grouped = new Map<string, Order[]>()
        if (!showProtection) return grouped
        for (const order of ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]) {
          const rows = grouped.get(order.instrument)
          if (rows) rows.push(order)
          else grouped.set(order.instrument, [order])
        }
        return grouped
      },
      [showProtection, accountId],
    ),
  )
  const protection = new Map<string, { text: string; short: boolean }>()
  if (showProtection) {
    for (const { id, closeLeg } of positions) {
      if (!closeLeg) continue
      const own = exits.get(closeLeg.instrument) ?? []
      const { stopLoss, takeProfit, short, levels: count } = exitCover(own, closeLeg, closeLeg.qty)
      const held = closeLeg.qty.replace(/^-/, '')
      const text =
        stopLoss === null && takeProfit === null
          ? t`未设保护`
          : short
            ? stopLoss === null
              ? t`止盈只护住 ${takeProfit} / ${held}`
              : takeProfit === null
                ? t`止损只护住 ${stopLoss} / ${held}`
                : stopLoss === takeProfit
                  ? t`止盈止损只护住 ${stopLoss} / ${held}`
                  : t`止损护住 ${stopLoss}、止盈 ${takeProfit} / ${held}`
            : count > 1
              ? t`保护 ${count} 档`
              : stopLoss === null
                ? t`仅止盈`
                : takeProfit === null
                  ? t`仅止损`
                  : t`止盈止损 1 档`
      protection.set(id, { text, short })
    }
  }
  if (!bit && account.external?.provider === 'bit')
    return (
      <>
        <div className="kc-account-switch">{controls}</div>
        <p role="status" className="k-pos-empty">{t`尚未收到 BIT 账户快照`}</p>
      </>
    )
  const active = bit && bitOrders(bit.orders, false)
  const holding = new Map(bit?.positions.map((p) => [encodeURIComponent(p.symbol), p]))
  const uta = bit && bit.fills === undefined
  const tab =
    bit && (accountTab === 'journal' || accountTab === 'risk')
      ? 'assets'
      : accountTab === 'orders' && orderHistory === true
        ? 'history'
        : String(accountTab)
  const mark =
    account.source === 'paper' && account.paper?.market === 'ashare' && positions.length > 0 ? (
      <IntradayMark detail instruments={[...new Set(positions.map((row) => row.instrument))]} />
    ) : null
  // A 股模拟盘是现金账户（#3044）：不画保证金口径的几项，换成现金账户的读数
  const stopped = stoppedText(details.priceStoppedAt ?? null)
  const stoppedNote = stopped && (
    <p className="kc-lt-note is-warn" role="status" data-slot="price-stopped">
      {t`${stopped}：行情断了，权益、浮动盈亏、强平价还是那时的`}
    </p>
  )
  // 行情断了不下「安全」这类结论
  const unsure = t`行情断了，算不准`
  const verdict = stopped ? unsure : details.reached ? t`已到强平线` : null
  const equityLabels =
    verdict === null
      ? labels.EQUITY_LABELS
      : { ...labels.EQUITY_LABELS, level: { safe: verdict, warn: verdict, danger: verdict } }
  const readouts = details.cashEquity ? (
    <CashEquity values={details.cashEquity} formatAmount={amount} mark={mark} />
  ) : (
    <>
      <AccountEquity {...equity} formatAmount={amount} thresholds={thresholds} labels={equityLabels} />
      {bit && (
        <p className="kc-lt-note">
          {t`现金`} {formatMoneyAmount(bit.cash, account.currency)} {account.currency}
        </p>
      )}
      {typeof details.marginFunds === 'string' && (
        <p className="kc-lt-note" data-slot="account-margin-funds">
          {t`能当保证金 ${formatMoneyAmount(details.marginFunds, account.currency)} ${account.currency}：权益按市值算进了现货，但现货不当合约的保证金`}
        </p>
      )}
    </>
  )
  const select = (value: string) => {
    const next = value === 'history' ? 'orders' : value
    if (next === 'orders' && orderHistory !== (value === 'history'))
      ctx.dispatch({ type: 'set', key: 'orderHistory', value: value === 'history' })
    if (accountTab !== next) ctx.dispatch({ type: 'set', key: 'accountTab', value: next })
  }
  const sections = [
    { value: 'positions', label: t`仓位`, count: positions.length },
    { value: 'orders', label: t`当前委托`, count: active?.length ?? orders.length },
    { value: 'history', label: bit ? (uta ? t`近 24 小时委托` : t`今日委托`) : t`全部委托` },
    { value: 'fills', label: bit && !uta ? t`今日成交` : t`成交`, count: uta ? undefined : merged.length },
    ...(!bit && journal ? [{ value: 'journal', label: t`交易日志` }] : []),
    { value: 'assets', label: t`资产` },
    ...(!bit && risk ? [{ value: 'risk', label: t`风险管理` }] : []),
  ]
  return (
    <Tabs className="k-pot" value={tab} onValueChange={select}>
      <div className="kc-account-switch kc-account-bar" ref={accountTabScroll}>
        <TabsList variant="line" aria-label={t`账户明细`}>
          {sections.map(({ value, label, count }) => (
            <TabsTrigger key={value} value={value}>
              {label} {count}
            </TabsTrigger>
          ))}
        </TabsList>
        <DropdownMenu>
          <DropdownMenuTrigger
            className={buttonClass({ variant: 'ghost', size: 'sm' }) + ' kc-account-more'}
            aria-label={t`更多`}
          >
            {t`更多`} <ChevronDown size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label={t`账户明细`}>
            {sections.map(({ value, label, count }) => (
              <DropdownMenuItem
                key={value}
                onSelect={() => select(value)}
                aria-current={value === tab ? 'page' : undefined}
              >
                {label} {count}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {tab === 'orders' &&
          canCancel &&
          account.source === 'paper' &&
          manageable(account) &&
          host.execution.canAttachBrackets(account) && (
            <OrderBracketsButton ctx={ctx} accountId={accountId} canceling={canceling} />
          )}
        {controls}
      </div>
      {bit && (
        <p className="kc-lt-note">
          {t`BIT 只读`} · {formatDateTime(bit.at)}
          {uta && tab === 'history' && <> · {t`UTA 仅查询持仓、跟踪和在途品种，历史委托可能不全`}</>}
        </p>
      )}
      {tab !== 'assets' && equityExpanded === true && (
        <div className={stopped ? 'kc-stopped' : undefined}>{readouts}</div>
      )}
      <TabsContent value="positions" {...rowActions(positions, openChart)}>
        <OldFeesNote account={account} />
        {stoppedNote}
        {engine && <EnginePnlNote marks={engine} />}
        {positionFailure && (
          <p role="alert" className="kc-lt-note is-warn">
            {positionFailure}
          </p>
        )}
        <AccountPositionsTable
          positions={positions}
          onClose={positionAction('close')}
          onSetTpsl={positionAction('protect')}
          labels={
            bit
              ? {
                  ...labels.POSITIONS_LABELS,
                  columns: { ...labels.POSITIONS_LABELS.columns, quantity: t`持仓 / 可用` },
                }
              : labels.POSITIONS_LABELS
          }
          protection={protection}
          formatQuantity={(value, row) => {
            const held = bit ? `${value} / ${holding.get(row.id)?.available ?? '—'}` : String(Number(value.toFixed(8)))
            const lot = lotOf(row.instrument)
            return lot ? `${held} ${lot.unit}` : held
          }}
          quantityTitle={(row) => {
            const lot = lotOf(row.instrument)
            return lot ? contractsHint(String(row.quantity), lot) : undefined
          }}
          formatAmount={amount}
          formatPrice={(value, p) =>
            Number.isFinite(value) ? formatPrice(String(value), p.pricePrecision ?? null) : '—'
          }
          hideTotals={engine !== null || positions.some((p) => p.margin === null || !Number.isFinite(p.unrealizedPnl))}
        />
        {!bit && (
          <LotReminderStrip
            account={account}
            legs={positions.flatMap((p) => (p.closeLeg ? [p.closeLeg] : []))}
            onOpen={(leg) => ctx.openPanelDialog('lots', leg)}
          />
        )}
      </TabsContent>
      {active ? (
        <TabsContent value="orders">
          <BitOrders rows={active} onOpen={openChart} />
        </TabsContent>
      ) : orders.some((order) => order.slice) ? (
        <TabsContent value="orders">
          <AccountOrderHistory ctx={ctx} accountId={accountId} current />
        </TabsContent>
      ) : (
        <TabsContent value="orders" {...rowActions(orders, openChart)}>
          {failure && (
            <p className="kc-lt-note is-warn" role="alert">
              {failure}
            </p>
          )}
          {!failure && !canCancel && orders.length > 0 && (
            <p className="kc-lt-note" role="status">{t`当前账户暂不可撤单`}</p>
          )}
          <OrdersTable
            orders={
              canceling.size
                ? orders.map((order) => (canceling.has(order.id) ? { ...order, status: 'canceling' as const } : order))
                : orders
            }
            labels={labels.ORDERS_LABELS}
            formatTime={(time) => formatDateTime(time)}
            onCancel={canCancel ? cancel : undefined}
            hideBar={short}
          />
        </TabsContent>
      )}
      <TabsContent value="history">
        {tab === 'history' &&
          (bit ? (
            <BitOrders rows={bitOrders(bit.orders, true)} onOpen={openChart} />
          ) : (
            <AccountOrderHistory ctx={ctx} accountId={accountId} />
          ))}
      </TabsContent>
      <TabsContent value="fills">
        {uta ? (
          <p role="status" className="k-pos-empty">{t`UTA 股票 API 不提供独立逐笔成交`}</p>
        ) : fills.length === 0 ? (
          <p role="status" className="k-pos-empty">{t`还没有成交`}</p>
        ) : (
          <DataGrid
            label={t`账户成交`}
            columns={columns}
            layout={layout}
            rows={fillRows}
            rowId={(row) => `${row.level}:${row.id}`}
            presorted
            rowTree={(row) => ({
              level: row.level,
              expanded: row.level === 1 && row.count > 1 ? row.expanded : undefined,
            })}
            onOpen={(row) => {
              if (row.level === 1 && row.count > 1)
                setOpenFills((set) => {
                  const next = new Set(set)
                  if (!next.delete(row.id)) next.add(row.id)
                  return next
                })
              else openChart(row)
            }}
            density={short ? 'compact' : 'relaxed'}
            sort={sort}
            onSortChange={setSort}
          />
        )}
      </TabsContent>
      {!bit && journal && <TabsContent value="journal">{tab === 'journal' && journal()}</TabsContent>}
      <TabsContent value="assets">
        {tab === 'assets' && stoppedNote}
        {tab === 'assets' && <div className={stopped ? 'kc-stopped' : undefined}>{readouts}</div>}
        {tab === 'assets' && (
          <FundsView ctx={ctx} only={scopeOf(account)} lead={<h4 className="kc-fd-title">{t`钱在哪`}</h4>} />
        )}
      </TabsContent>
      {!bit && risk && <TabsContent value="risk">{tab === 'risk' && risk()}</TabsContent>}
    </Tabs>
  )
}
