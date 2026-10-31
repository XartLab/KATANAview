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
import type { DataColumn, Tone } from '../kit/DataTable'
import type { ColumnSpec } from '../kit/types'
import { orderColumnSpecs, orderColumns } from './orders-columns'
import { tradeColumnSpecs, tradeColumns } from './trades-columns'
import { instrumentCode } from './ledger-view'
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

// 「交易」页的列配置在这里（和另三张表的一起，整个面板的文案还没搬进 Lingui，搬时一起搬）；列的取值在 trips-columns.tsx。
export const TRIPS_SORT = 'trips-open:desc'

export const tripsColumnSpecs: ColumnSpec[] = [
  { id: 'trips-account', label: '账户', width: 110, fixed: true },
  { id: 'trips-instrument', label: '品种', width: 120 },
  { id: 'trips-direction', label: '方向', width: 60 },
  { id: 'trips-open', label: '进场时间', width: 160 },
  { id: 'trips-entry', label: '进场均价', width: 100, align: 'right' },
  { id: 'trips-close', label: '出场时间', width: 160 },
  { id: 'trips-exit', label: '出场均价', width: 100, align: 'right' },
  { id: 'trips-hold', label: '持仓时长', width: 110, align: 'right' },
  { id: 'trips-net', label: '净盈亏', width: 120, align: 'right' },
  { id: 'trips-mfe', label: '最大浮盈', width: 130, align: 'right' },
  { id: 'trips-mae', label: '最大浮亏', width: 130, align: 'right' },
  { id: 'trips-fees', label: '手续费', width: 110, align: 'right' },
  { id: 'trips-status', label: '状态', width: 110 },
  { id: 'trips-reviewed', label: '复盘', width: 70 },
  { id: 'trips-playbook', label: '剧本', width: 130 },
  { id: 'trips-mistakes', label: '错误类型', width: 160 },
]

export const JOURNAL_SORT = 'journal-open:desc'
export const ORDERS_SORT = 'orders-time:desc'
export const EXECUTIONS_SORT = 'executions-time:desc'
/** 单笔页里这一笔的成交：从开仓到平仓按时间顺着看。 */
export const TRIP_FILLS_SORT = 'executions-time:asc'

export const journalColumnSpecs: ColumnSpec[] = [
  { id: 'journal-account', label: '账户', width: 110, fixed: true },
  { id: 'journal-instrument', label: '品种', width: 120 },
  { id: 'journal-open', label: '开仓时间', width: 160 },
  { id: 'journal-openPrice', label: '开仓价', width: 100, align: 'right' },
  { id: 'journal-qty', label: '方向 / 数量', width: 110, align: 'right' },
  { id: 'journal-close', label: '平仓时间', width: 160 },
  { id: 'journal-closePrice', label: '平仓价', width: 100, align: 'right' },
  { id: 'journal-ticks', label: '盈亏（跳）', width: 100, align: 'right' },
  { id: 'journal-pnl', label: '盈亏', width: 130, align: 'right' },
  { id: 'journal-fees', label: '佣金', width: 110, align: 'right' },
  { id: 'journal-net', label: '净盈亏', width: 110, align: 'right' },
  { id: 'journal-note', label: '备注', width: 200 },
  { id: 'journal-playbook', label: '剧本', width: 150 },
]

/** 盈亏的颜色类 → 数据表的字色。 */
const toneOf = (value: string | null): Tone | undefined => {
  const cls = pnlClass(value)
  return cls === 'is-up' ? 'up' : cls === 'is-down' ? 'down' : undefined
}
const netOf = (row: JournalRow): string | null => resultOf(row)?.net.toFixed() ?? null

export const flagTitle = (row: JournalRow): string | undefined =>
  row.flags.includes('missingOpen')
    ? '缺开仓数据：平仓的数量比仓位多，多出来的这一段没有对应的开仓记录，不算盈亏，也不进统计。补上缺的开仓成交就会配上。'
    : row.flags.includes('averaged')
      ? '均价法：开仓价是仓位均价，开仓时间是这一轮第一次开仓的时间。'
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
    `${instrumentCode(row.instrument)} ${formatDateTimeOrDash(row.closeTime, zone)} 平仓`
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
      text: (row) => `${row.direction === 'long' ? '多' : '空'} ${formatQty(row.qty, places(row.instrument).qty)}`,
      sort: (row) => row.qty,
      tone: (row) => (row.direction === 'long' ? 'up' : 'down'),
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
      text: (row) => formatPrice(row.closePrice, places(row.instrument).price),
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
      title: () => '毛盈亏，没扣佣金',
    },
    {
      id: 'journal-fees',
      text: (row) =>
        row.fees.length ? row.fees.map((f) => `${formatAmount(f.amount)} ${f.currency}`).join('，') : '—',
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
      title: () => '盈亏减同币种佣金，统计用的就是它',
    },
    {
      id: 'journal-note',
      text: (row) => row.note,
      render: (row) => (
        <NoteCell
          value={row.note}
          label={`备注：${where(row)}`}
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
          label={`剧本：${where(row)}`}
          onPick={(playbookId) => act({ type: 'trade.annotate', id: row.closeId, playbookId })}
        />
      ),
    },
  ]
}
