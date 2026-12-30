// SPDX-License-Identifier: AGPL-3.0-only
import {
  type LedgerAction,
  type JournalRow,
  type Playbook,
  formatAmount,
  formatPrice,
  formatQty,
  formatSignedMoney,
  type PlacesOf,
  resultOf,
} from '@katanaview/ledger'
import { msg, t } from '@lingui/core/macro'
import type { DataColumn, Tone } from '../kit/table/DataTable'
import type { ColumnSpec } from '../kit/types'
import { plainOrderColumnSpecs as orderColumnSpecs, plainOrderColumns as orderColumns } from './orders-columns'
import { tradeColumnSpecs, tradeColumns } from './trades-columns'
import { instrumentCode, type TradeTableRow } from './ledger-view'
import type { DisplayZone } from '../../time/zone'
import { formatDateTimeOrDash, formatPnl, pnlClass } from './journal-view'
import { NoteCell } from './NoteCell'
import { PlaybookCell } from './PlaybookCell'
import type { LedgerOutcome } from '../../ledger/outcome'

// 交易日志里三张表（日志、委托、成交）的列。三张表在同一个面板里，面板的列配置里列 id 不能重，所以各加一个前缀；
// 委托与成交两张表直接用订单表、交易表的列（同一套定义，不写两份），只是 id 加了前缀。

const prefixSpecs = (prefix: string, specs: readonly ColumnSpec[]): ColumnSpec[] =>
  specs.map((spec) => ({ ...spec, id: `${prefix}-${spec.id}` }))
const prefixColumns = <Row extends object>(prefix: string, columns: readonly DataColumn<Row>[]): DataColumn<Row>[] =>
  columns.map((column) => ({ ...column, id: `${prefix}-${column.id}` }))

export const ordersColumnSpecs = prefixSpecs('orders', orderColumnSpecs)
export const ordersColumns = prefixColumns('orders', orderColumns)
export const executionsColumnSpecs = prefixSpecs('executions', tradeColumnSpecs)
export const executionsColumns = prefixColumns('executions', tradeColumns)

// 「交易」页的列配置在这里（和另三张表的一起）；列的取值在 trips-columns.tsx。
export const TRIPS_SORT = 'trips-open:desc'

// 列序先看钱（净盈亏排在品种、方向、数量之后，宽 1120 时落在第一屏内），再是时间与价格，手续费、复盘这些排后面；
// 账户放最后：只有一个账户时不显示（tripsColumnSpecsFor）。存过列设置的面板按存的来，不动。
export const tripsColumnSpecs: ColumnSpec[] = [
  { id: 'trips-instrument', label: msg`品种`, width: 120, fixed: true },
  { id: 'trips-direction', label: msg`方向`, width: 60 },
  { id: 'trips-qty', label: msg`数量`, width: 90, align: 'right' },
  { id: 'trips-net', label: msg`净盈亏`, width: 120, align: 'right' },
  { id: 'trips-open', label: msg`进场时间`, width: 160 },
  { id: 'trips-close', label: msg`出场时间`, width: 160 },
  { id: 'trips-entry', label: msg`进场均价`, width: 100, align: 'right' },
  { id: 'trips-exit', label: msg`出场均价`, width: 100, align: 'right' },
  { id: 'trips-hold', label: msg`持仓时长`, width: 110, align: 'right' },
  { id: 'trips-gross', label: msg`毛盈亏`, width: 120, align: 'right' },
  { id: 'trips-fees', label: msg`手续费`, width: 130, align: 'right' },
  { id: 'trips-mfe', label: msg`最大浮盈`, width: 130, align: 'right' },
  { id: 'trips-mae', label: msg`最大浮亏`, width: 130, align: 'right' },
  { id: 'trips-status', label: msg`状态`, width: 110 },
  { id: 'trips-reviewed', label: msg`复盘`, width: 70 },
  { id: 'trips-playbook', label: msg`剧本`, width: 130 },
  { id: 'trips-mistakes', label: msg`错误类型`, width: 160 },
  { id: 'trips-account', label: msg`账户`, width: 110 },
]

/** 台账里只有一个账户时，账户列没有信息：默认不显示（用户在列设置里手动打开的照旧）。 */
export const tripsColumnSpecsFor = (accountCount: number): ColumnSpec[] =>
  accountCount > 1
    ? tripsColumnSpecs
    : tripsColumnSpecs.map((spec) => (spec.id === 'trips-account' ? { ...spec, visible: false } : spec))

export const JOURNAL_SORT = 'journal-open:desc'
export const ORDERS_SORT = 'orders-time:desc'
export const EXECUTIONS_SORT = 'executions-time:desc'
/** 单笔页里这一笔的成交：从开仓到平仓按时间顺着看。 */
export const TRIP_FILLS_SORT = 'executions-time:asc'
/** 单笔页里的成交表：这一笔里每次成交的费用直接看得见（成交页里默认收着），账户和策略是同一个，不占地方。 */
export const tripFillsColumnSpecs: ColumnSpec[] = executionsColumnSpecs.map((spec) =>
  spec.id === 'executions-fees'
    ? { ...spec, visible: true }
    : spec.id === 'executions-qty'
      ? { ...spec, width: 190 }
      : spec.id === 'executions-account' || spec.id === 'executions-strategy'
        ? { ...spec, visible: false }
        : spec,
)

/** 单笔页里的一次成交；splitFrom 是反手那张整张多大（这里只写分到这一笔的一段），别的是 null。 */
export type TripFillRow = TradeTableRow & { splitFrom: string | null }
export const tripFillsColumns: DataColumn<TripFillRow>[] = executionsColumns.map((column) =>
  column.id === 'executions-qty'
    ? {
        ...column,
        text: (row) => {
          const qty = formatQty(row.qty, row.places.qty)
          return row.splitFrom === null ? qty : t`${qty}（反手，原单 ${formatQty(row.splitFrom, row.places.qty)}）`
        },
        title: (row) =>
          row.splitFrom === null ? undefined : t`这张成交同时平了旧仓、开了新仓：数量和手续费只写分到这一笔的那一段`,
      }
    : column,
)

export const journalColumnSpecs: ColumnSpec[] = [
  { id: 'journal-account', label: msg`账户`, width: 110, fixed: true },
  { id: 'journal-instrument', label: msg`品种`, width: 120 },
  { id: 'journal-open', label: msg`开仓时间`, width: 160 },
  { id: 'journal-openPrice', label: msg`开仓价`, width: 100, align: 'right' },
  { id: 'journal-qty', label: msg`方向 / 数量`, width: 110, align: 'right' },
  { id: 'journal-close', label: msg`平仓时间`, width: 160 },
  { id: 'journal-closePrice', label: msg`平仓价`, width: 130, align: 'right' },
  { id: 'journal-ticks', label: msg`盈亏（跳）`, width: 100, align: 'right' },
  { id: 'journal-pnl', label: msg`盈亏`, width: 130, align: 'right' },
  { id: 'journal-fees', label: msg`佣金`, width: 110, align: 'right' },
  { id: 'journal-net', label: msg`净盈亏`, width: 110, align: 'right' },
  { id: 'journal-note', label: msg`备注`, width: 200 },
  { id: 'journal-playbook', label: msg`剧本`, width: 150 },
]

/** 盈亏的颜色类 → 数据表的字色。 */
const toneOf = (value: string | null): Tone | undefined => {
  const cls = pnlClass(value)
  return cls === 'is-up' ? 'up' : cls === 'is-down' ? 'down' : undefined
}
const netOf = (row: JournalRow): string | null => resultOf(row)?.net.toFixed() ?? null

export const flagTitle = (row: JournalRow): string | undefined =>
  row.flags.includes('missingOpen')
    ? t({
        message:
          '缺开仓数据：平仓的数量比仓位多，多出来的这一段没有对应的开仓记录，不算盈亏，也不进统计。补上缺的开仓成交就会配上。',
        context: 'tooltip',
      })
    : row.flags.includes('averaged')
      ? t({ message: '均价法：开仓价是仓位均价，开仓时间是这一轮第一次开仓的时间。', context: 'tooltip' })
      : undefined

/** 日志表的列。备注、剧本两格能直接改（trade.annotate），所以列里要带 act 和剧本列表：它们变了才重新建。 */
export function journalColumns(input: {
  accountName: (id: string) => string
  playbooks: readonly Playbook[]
  act: (action: LedgerAction) => LedgerOutcome
  /** 时刻写哪个时区：交易日志跟全局显示时区（默认），回放交易面板的交易列表照这张图的时区。 */
  zone?: DisplayZone
  /** 品种的价格、数量写几位小数（#336：价格按品种精度、数量按步长、盈亏按计价币种，全应用一个写法）。 */
  places: PlacesOf
}): DataColumn<JournalRow>[] {
  const { accountName, playbooks, act, zone, places } = input
  const where = (row: JournalRow) =>
    t`${instrumentCode(row.instrument)} ${formatDateTimeOrDash(row.closeTime, zone)} 平仓`
  return [
    { id: 'journal-account', text: (row) => accountName(row.accountId), title: flagTitle },
    { id: 'journal-instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
    {
      id: 'journal-open',
      kind: 'time',
      text: (row) => formatDateTimeOrDash(row.openTime, zone),
      // 缺开仓时间的行（缺数据、均价法之外）按平仓时间排在一起
      sort: (row) => row.openTime ?? row.closeTime,
    },
    {
      id: 'journal-openPrice',
      kind: 'number',
      text: (row) => (row.openPrice === null ? '—' : formatPrice(row.openPrice, places(row.instrument).price)),
      sort: (row) => row.openPrice ?? undefined,
    },
    {
      id: 'journal-qty',
      kind: 'number',
      text: (row) => `${row.direction === 'long' ? t`多` : t`空`} ${formatQty(row.qty, places(row.instrument).qty)}`,
      sort: (row) => row.qty,
      tone: (row) => (row.direction === 'long' ? 'buy' : 'sell'),
    },
    {
      id: 'journal-close',
      kind: 'time',
      text: (row) => formatDateTimeOrDash(row.closeTime, zone),
      sort: (row) => row.closeTime,
    },
    {
      id: 'journal-closePrice',
      kind: 'number',
      // 强平的写在价前面：这一段不是自己平的
      text: (row) =>
        (row.liquidated ? `${t({ message: '强平', context: '成交来历' })} ` : '') +
        formatPrice(row.closePrice, places(row.instrument).price),
      sort: (row) => row.closePrice,
    },
    {
      id: 'journal-ticks',
      kind: 'number',
      text: (row) => formatPnl(row.ticks, 2),
      sort: (row) => row.ticks ?? undefined,
      tone: (row) => toneOf(row.ticks),
    },
    {
      id: 'journal-pnl',
      kind: 'number',
      text: (row) => (row.pnl === null ? '—' : `${formatSignedMoney(row.pnl, row.pnlCurrency)} ${row.pnlCurrency}`),
      sort: (row) => row.pnl ?? undefined,
      tone: (row) => toneOf(row.pnl),
      title: () => t({ message: '毛盈亏，没扣佣金', context: 'tooltip' }),
    },
    {
      id: 'journal-fees',
      text: (row) =>
        row.fees.length ? row.fees.map((f) => `${formatAmount(f.amount)} ${f.currency}`).join(t`，`) : '—',
    },
    {
      id: 'journal-net',
      kind: 'number',
      text: (row) => {
        const net = netOf(row)
        return net === null ? '—' : formatSignedMoney(net, row.pnlCurrency)
      },
      sort: (row) => netOf(row) ?? undefined,
      tone: (row) => toneOf(netOf(row)),
      title: () => t({ message: '盈亏减同币种佣金，统计用的就是它', context: 'tooltip' }),
    },
    {
      id: 'journal-note',
      text: (row) => row.note,
      render: (row) => (
        <NoteCell
          value={row.note}
          label={t`备注：${where(row)}`}
          onSave={(note) => act({ type: 'trade.annotate', id: row.closeId, note })}
        />
      ),
    },
    {
      id: 'journal-playbook',
      text: (row) => playbooks.find((p) => p.id === row.playbookId)?.name ?? '',
      render: (row) => (
        <PlaybookCell
          value={row.playbookId}
          playbooks={playbooks}
          label={t`剧本：${where(row)}`}
          onPick={(playbookId) => act({ type: 'trade.annotate', id: row.closeId, playbookId })}
        />
      ),
    },
  ]
}
