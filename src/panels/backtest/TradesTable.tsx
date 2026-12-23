// SPDX-License-Identifier: AGPL-3.0-only
import { inferPrecision } from '@katanaview/chart'
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState } from 'react'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { formatSort, parseSort } from '../kit/table/data-table-model'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { PanelContext } from '../kit/types'
import { TradeKlineDialog, type DialogOrigin } from './TradeKlineDialog'
import { useSignalText } from './use-signal-text'
import {
  exitSignalIndex,
  showsClock,
  sortTrades,
  tradeTimeText,
  type TradeColumn,
  type TradeSort,
} from './trade-kline-model'

// 回测报告的「交易列表」（#2852）：原来是只读的小表，改成能点、能排序的表。点一行（或键盘移到一行按 Enter）弹出这笔交易的 K 线，
// 弹层里的上一笔 / 下一笔跟表格现在的排序走（排好的顺序由 sortTrades 算一次，表格与弹层用同一份，所以不会对不上）。
// 排序存面板设置 sortTrades（改动走 ctx.dispatch，同「回合」表的 sortRounds）；空是回测的原始顺序。

const COLUMNS: readonly TradeColumn[] = ['id', 'side', 'entry', 'entryPrice', 'exit', 'exitPrice', 'quantity', 'pnl']

const signed = (value: number) => (Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}` : '—')

export function TradesTable({ ctx, run, result }: { ctx: PanelContext; run: StrategyRun; result: BacktestResult }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const sortText = ctx.settings.sortTrades
  const sort = parseSort(sortText, COLUMNS) as TradeSort
  const rows = useMemo(
    () => sortTrades(result.trades, parseSort(sortText, COLUMNS) as TradeSort),
    [result.trades, sortText],
  )
  const order = useMemo(() => rows.map((trade) => trade.id), [rows])
  // 弹层看的是哪一笔、开没开着：关上时留着这一笔，弹层照常放完退场动画；表上标着最后看的那一笔，键盘回到它那一行。
  const [shown, setShown] = useState<{ id: number; open: boolean } | null>(null)
  const [origin, setOrigin] = useState<DialogOrigin>(null)
  // 关上弹层时重挂表格，让键盘所在的行落到最后看的那一笔上（DataGrid 的 restoreRow 只在挂上那一刻认）。
  const [mount, setMount] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const signal = useSignalText(run)
  // 日线及更粗只写交易日（北京时间），日内写到分；信号名不占时间列（跟「方向」列重复），放在悬停提示里。
  const intraday = showsClock(run.cadence)
  const when = (time: number) => tradeTimeText(time, intraday, (at) => formatDateTime(at, zone).slice(0, 16))
  // 价格按这段 K 线的小数位写，一列里位数对齐（4.6 与 5.36 不混写）。
  const places = useMemo(() => (run.bars && run.bars.length > 0 ? inferPrecision(run.bars) : 2), [run.bars])
  const price = (value: number) => value.toFixed(places)
  const columns: GridColumn<BacktestTrade>[] = [
    { id: 'id', type: 'number', text: (trade) => String(trade.id + 1) },
    {
      id: 'side',
      text: (trade) => (trade.side === 'long' ? t`多` : t`空`),
      tone: (trade) => (trade.side === 'long' ? 'up' : 'down'),
    },
    {
      id: 'entry',
      type: 'number',
      text: (trade) => when(trade.entryTime),
      title: (trade) => {
        const name = signal(trade.signal)
        return t`进场${name}`
      },
    },
    { id: 'entryPrice', type: 'number', text: (trade) => price(trade.entryPrice) },
    {
      id: 'exit',
      type: 'number',
      text: (trade) => (trade.open || trade.exitTime === null ? t`未平` : when(trade.exitTime)),
      title: (trade) => {
        const exit = exitSignalIndex(trade)
        if (exit === null) return undefined
        const name = signal(exit)
        return t`出场${name}`
      },
    },
    { id: 'exitPrice', type: 'number', text: (trade) => (trade.exitPrice === null ? '—' : price(trade.exitPrice)) },
    { id: 'quantity', type: 'number', text: (trade) => String(trade.quantity) },
    {
      id: 'pnl',
      type: 'number',
      text: (trade) => signed(trade.pnl),
      tone: (trade) => (trade.pnl > 0 ? 'up' : trade.pnl < 0 ? 'down' : undefined),
    },
  ]
  const layout: GridColumnLayout[] = [
    { id: 'id', label: '#', width: 40, visible: true, align: 'end' },
    { id: 'side', label: t`方向`, width: 60, visible: true },
    // 时间列也右对齐、等宽数字：跟旁边的价格列都靠右，表头不会一个靠右一个靠左地贴在一起。
    { id: 'entry', label: t`进场`, width: intraday ? 130 : 100, visible: true, align: 'end' },
    { id: 'entryPrice', label: t`进场价`, width: 80, visible: true, align: 'end' },
    { id: 'exit', label: t`出场`, width: intraday ? 130 : 100, visible: true, align: 'end' },
    { id: 'exitPrice', label: t`出场价`, width: 80, visible: true, align: 'end' },
    { id: 'quantity', label: t`数量`, width: 70, visible: true, align: 'end' },
    { id: 'pnl', label: t`净盈亏`, width: 90, visible: true, align: 'end' },
  ]
  const open = (trade: BacktestTrade) => {
    // 从键盘所在的那一行升起；找不到那一行（虚拟滚动滚走了）就从表的中间。
    const row = box.current?.querySelector<HTMLElement>(`[data-row="${trade.id}"]`)
    const rect = (row ?? box.current)?.getBoundingClientRect()
    setOrigin(rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null)
    setShown({ id: trade.id, open: true })
  }
  const close = () => {
    setShown((current) => current && { ...current, open: false })
    setMount((value) => value + 1)
  }
  return (
    <div ref={box} className="kc-backtest-trades">
      <DataGrid
        key={mount}
        columns={columns}
        layout={layout}
        rows={rows}
        rowId={(trade) => String(trade.id)}
        label={t`交易列表`}
        sort={sort}
        onSortChange={(next) => ctx.dispatch({ type: 'set', key: 'sortTrades', value: formatSort(next) })}
        presorted
        onOpen={open}
        isOpened={(trade) => trade.id === shown?.id}
        restoreRow={shown && !shown.open ? String(shown.id) : null}
        timeZone={zone}
        fit
        stretch
        maxHeight={360}
        collapseColumns={false}
      />
      {/* 一笔都没有时不写「点一笔看 K 线」（没得点），说清是这次回测没有成交，没下单的原因在「成交约束」页。 */}
      <p className="kc-backtest-note" data-empty={rows.length === 0 || undefined}>
        {rows.length === 0
          ? t`这次回测没有成交的交易。策略没发出进场信号，或者进场被挡下了（原因见「成交约束」页）。`
          : t`点一笔（或键盘移到那一行按 Enter）看它的 K 线：买卖点、持有区间、成交价线。`}
      </p>
      {shown && (
        <TradeKlineDialog
          open={shown.open}
          ctx={ctx}
          run={run}
          result={result}
          order={order}
          current={shown.id}
          origin={origin}
          onNavigate={(id) => setShown({ id, open: true })}
          onClose={close}
          finalFocus={() => box.current?.querySelector<HTMLElement>('[data-slot="data-grid-body"]') ?? null}
        />
      )}
    </div>
  )
}
