// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { i18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import {
  dec,
  formatPrice,
  formatQty,
  type Dec,
  type Ledger,
  type Money,
  type Trade,
  type Trip,
} from '@katanaview/ledger'
import { useMemo } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import type { PanelDialogProps } from '../kit/types'
import { feeSummary } from '../ledger-tables/order-trace-view'
import { SIDE_NAMES, instrumentCode } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'

// 盈亏由哪些成交构成（#1992，能力地图 3.4 的「从盈亏数字追到成交」）：仓位簿点浮盈 / 已平盈亏、或右键「盈亏由哪些成交构成…」打开。
// params 是 { sources: { accountId, instrument }[], label }。列的是这几个（账户、品种）下的全部普通成交：已平盈亏由其中配对平掉的部分算出，
// 浮盈由还持有的部分算出，两者用的是同一批成交，所以不拆开；每笔有委托号的行尾「追踪这笔单」，没有委托号的（补录的）不给。

type Source = { accountId: string; instrument: string }
export type PnlFillsParams = { sources: Source[]; label: string }

export function asPnlFillsParams(params: unknown): PnlFillsParams | null {
  if (typeof params !== 'object' || params === null) return null
  const { sources, label } = params as Record<string, unknown>
  if (!Array.isArray(sources) || typeof label !== 'string') return null
  const valid = sources.filter(
    (item): item is Source =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Source).accountId === 'string' &&
      typeof (item as Source).instrument === 'string',
  )
  return { sources: valid, label }
}

type PnlData = { trades: Trade[]; trips: Trip[] }
const readPnlData = (ledger: Ledger): PnlData => ({
  trades: ledger.queryAll({ kind: 'trades' }) as Trade[],
  trips: ledger.queryAll({ kind: 'trips' }) as Trip[],
})

type Group = { key: 'closed' | 'open' | 'loose'; rows: Trade[]; pnl: Money[] }

/** 小计里的盈亏：按币种加（不跨币种求和）。 */
function sumPnl(trips: readonly Trip[]): Money[] {
  const byCurrency = new Map<string, Dec>()
  for (const trip of trips)
    byCurrency.set(trip.pnlCurrency, (byCurrency.get(trip.pnlCurrency) ?? dec('0')).plus(trip.pnl))
  return [...byCurrency].map(([currency, amount]) => ({ currency, amount: amount.toFixed() }))
}

export function PnlFillsDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const target = asPnlFillsParams(params)
  const data = useLedgerRead(readPnlData)
  // 成交按所在的分笔（Trip）归组：已平的分笔里的成交算已实现盈亏，还没平完的分笔里的成交构成持仓与浮盈；期初持仓（对账单带入的成本基础）也在里面
  const { fills, groups } = useMemo(() => {
    if (!target) return { fills: [] as Trade[], groups: [] as Group[] }
    const keys = new Set(target.sources.map((source) => `${source.accountId}\u0000${source.instrument}`))
    const mine = (item: { accountId: string; instrument: string }) =>
      keys.has(`${item.accountId}\u0000${item.instrument}`)
    const rows = data.trades
      // 送转（#2984）不是成交：在「除权」的明细里，不列在这里
      .filter((trade) => (trade.kind === 'fill' || trade.kind === 'opening') && !trade.corp && mine(trade))
      .sort((a, b) => b.time - a.time || b.seq - a.seq)
    const trips = data.trips.filter(mine)
    const closedIds = new Set(trips.filter((trip) => trip.status === 'closed').flatMap((trip) => trip.fillIds))
    const openIds = new Set(trips.filter((trip) => trip.status === 'open').flatMap((trip) => trip.fillIds))
    const closed = rows.filter((trade) => closedIds.has(trade.id) && !openIds.has(trade.id))
    const open = rows.filter((trade) => openIds.has(trade.id))
    const loose = rows.filter((trade) => !closedIds.has(trade.id) && !openIds.has(trade.id))
    const groups: Group[] = [
      { key: 'closed', rows: closed, pnl: sumPnl(trips.filter((trip) => trip.status === 'closed')) },
      { key: 'open', rows: open, pnl: sumPnl(trips.filter((trip) => trip.status === 'open')) },
      { key: 'loose', rows: loose, pnl: [] },
    ]
    return { fills: rows, groups: groups.filter((group) => group.rows.length > 0) }
  }, [data, target])
  const instrument = fills[0]?.instrument ?? target?.sources[0]?.instrument ?? ''
  const places = useInstrumentPlaces()(instrument)
  const groupTitle = (key: Group['key']): string =>
    key === 'closed' ? t`已平的分笔` : key === 'open' ? t`持仓中的分笔（含已部分平掉的）` : t`没归进分笔的成交`

  /** 小计：几笔成交；已平的写已实现毛盈亏，持仓中的写其中已实现的部分（浮盈不在这里，随行情变，看仓位簿）。 */
  function subtotal(group: Group): string {
    const count = group.rows.length
    const pnl = group.pnl.length === 0 ? '—' : group.pnl.map((item) => `${item.amount} ${item.currency}`).join(', ')
    if (group.key === 'closed') return t`小计：${count} 笔成交，已实现毛盈亏 ${pnl}`
    if (group.key === 'open') return t`小计：${count} 笔成交，其中已实现的毛盈亏 ${pnl}；浮盈见仓位簿`
    return t`小计：${count} 笔成交`
  }

  const columns: ListColumn<Trade>[] = [
    { id: 'time', label: i18n._(msg`时间`), width: 150, type: 'time', value: (f) => f.time },
    {
      id: 'side',
      label: i18n._(msg`方向`),
      width: 90,
      text: (f) => i18n._(SIDE_NAMES[f.side]) + (f.kind === 'opening' ? i18n._(msg`（期初）`) : ''),
    },
    {
      id: 'qty',
      label: i18n._(msg`数量`),
      width: 90,
      align: 'end',
      text: (f) => formatQty(f.qty, places.qty),
    },
    {
      id: 'price',
      label: i18n._(msg`价格`),
      width: 110,
      align: 'end',
      text: (f) => formatPrice(f.price, places.price),
    },
    { id: 'fee', label: i18n._(msg`手续费`), width: 110, align: 'end', text: (f) => feeSummary(f.fees) ?? '—' },
    {
      id: 'trace',
      label: '',
      width: 110,
      type: 'custom',
      text: () => '',
      cell: (f) =>
        f.orderId === null ? (
          <span title={t({ message: '补录的成交没有委托，没有链路可追', context: 'tooltip' })}>—</span>
        ) : (
          <button
            type="button"
            className="kc-dt-link"
            onClick={() => ctx.openPanelDialog('trace', { orderId: f.orderId })}
          >
            {t`追踪这笔单`}
          </button>
        ),
    },
  ]
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`盈亏由哪些成交构成`}
      description={t({
        message:
          '这几个账户与品种下的全部成交，含对账单带入的期初持仓（标「期初」，它是已平盈亏的成本基础）。按所在的分笔分两组：已平的分笔算已实现盈亏，还没平完的分笔构成持仓与浮盈（浮盈随行情变，数在仓位簿）。小计的盈亏是毛盈亏，不含手续费。',
        context: 'tooltip',
      })}
      width={760}
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      {target && (
        <div className="kc-ot">
          <p className="kc-ot-head" data-testid="pnl-fills-head">
            {target.label || instrumentCode(instrument)}
          </p>
          {fills.length === 0 ? (
            <p>{t`这里还没有成交。`}</p>
          ) : (
            groups.map((group) => (
              <section key={group.key} className="kc-ot-section" data-testid={`pnl-group-${group.key}`}>
                <h4>{groupTitle(group.key)}</h4>
                <ListTable label={groupTitle(group.key)} rows={group.rows} rowId={(f) => f.id} columns={columns} />
                <p className="kc-ot-sub">{subtotal(group)}</p>
              </section>
            ))
          )}
        </div>
      )}
    </ConsoleDialog>
  )
}
