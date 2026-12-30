// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { formatAvgPrice } from '@katanaview/ledger'
import { remainingText, SliceRemaining } from './SliceRemaining'
import { formatDateTime } from '../../time/format'
import type { DataColumn } from '../kit/table/DataTable'
import { AccountBadge } from './AccountBadge'
import { ownerSort, ownerText } from './attribution'
import { OrderStateCell } from './OrderStateCell'
import { CancelOrderButton } from './CancelOrderButton'
import { TraceOrderButton } from './TraceOrderButton'
import { triggerName } from '../kit/alerts/trigger-names'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  ORDER_STATE_NAMES,
  orderKindText,
  instrumentCode,
  orderPriceText,
  orderQtyText,
  type OrderTableRow,
} from './ledger-view'

// 订单表的列。ATAS X 8.0.15 Tables › Orders，2026-10-11 实测（#232）：State（图标 + Done / Canceled，已结束的行整行变灰）、Account、
// Instrument、Direction（Buy Limit）、Time、Price（"3262.8 / 0" 限价 / 触发价）、Volume、Comment、Action（Cancel 链接）。
// 策略列（#1697 的来源列改成按谁下的）：策略单写实例名，其余写手动、助手、外部；QMT 客户端或 QMT 内策略下的单记成外部，备注是对方的策略名。
// 撤单经执行客户端发给网关（决策记录 0006、#407），账户不能下单时灰着。发出后没收到交易所回话的委托状态写「待核实」。

export const plainOrderColumnSpecs: ColumnSpec[] = [
  { id: 'state', priority: 2, label: msg`状态`, width: 100, fixed: true },
  { id: 'strategy', label: msg`策略`, width: 130 },
  { id: 'account', label: msg`账户`, width: 130 },
  { id: 'instrument', priority: 1, keepVisible: true, label: msg`品种`, width: 150 },
  { id: 'direction', priority: 4, keepVisible: true, label: msg`方向`, width: 110 },
  { id: 'time', label: msg`时间`, width: 160 },
  { id: 'price', label: msg`价格（限价 / 触发价）`, width: 170, align: 'right' },
  { id: 'trigger', label: msg`触发价类型`, width: 100, visible: false },
  { id: 'avgPrice', label: msg`成交均价`, width: 120, align: 'right' },
  { id: 'qty', priority: 5, label: msg`数量`, width: 110, align: 'right' },
  { id: 'remaining', label: msg`剩余时间`, width: 100, align: 'right', visible: false },
  { id: 'comment', label: msg`备注`, width: 160 },
  { id: 'action', priority: 3, keepVisible: true, label: msg`操作`, width: 196 },
]

// 有算法委托时把进度和操作放在前面。订单面板仍优先采用用户保存的列布局。

export const orderFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: 'time:desc', maxLength: 40 },
  { key: 'strategy', label: msg`策略`, tab: 'view', type: 'text', default: '', maxLength: 120 },
]

const stateText = (row: OrderTableRow) =>
  row.unverified ? t`待核实` : row.stalled ? t`行情断了` : i18n._(ORDER_STATE_NAMES[row.state])

const commentText = (row: OrderTableRow) =>
  row.comment && !(row.owner.kind === 'strategy' && row.owner.name === row.comment) ? row.comment : DASH

export const plainOrderColumns: DataColumn<OrderTableRow>[] = [
  {
    id: 'state',
    text: stateText,
    title: (row) =>
      row.unverified
        ? t({
            message: '发出后没收到交易所回话，不会自动重发；重连后自动核对',
            context: 'tooltip',
          })
        : row.stalled
          ? t`撮合行情断了，恢复后再撮合`
          : undefined,
    render: (row) => (
      <OrderStateCell state={row.unverified || row.stalled ? 'unverified' : row.state} label={stateText(row)} />
    ),
  },
  {
    id: 'strategy',
    text: (row) => ownerText(row.owner),
    sort: (row) => ownerSort(row.owner),
    tone: (row) => (row.owner.kind === 'strategy' ? undefined : 'muted'),
    title: (row) =>
      row.owner.kind === 'external'
        ? t({ message: '不是 KATANA 下的：交易所账户里别处下的单（备注是对方的策略名）', context: 'tooltip' })
        : undefined,
  },
  {
    id: 'account',
    text: (row) => row.account,
    render: (row) => (
      <>
        <span className="kc-dt-name">{row.account}</span>
        <AccountBadge source={row.accountSource} stale={row.stale} />
      </>
    ),
  },
  { id: 'instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
  {
    id: 'direction',
    text: orderKindText,
    tone: (row) => (row.ended ? undefined : row.side === 'buy' ? 'buy' : 'sell'),
  },
  { id: 'time', kind: 'time', text: (row) => formatDateTime(row.time), sort: (row) => row.time },
  {
    id: 'price',
    text: (row) => orderPriceText(row),
    title: () => t({ message: '限价 / 触发价；没有的一项写「—」', context: 'tooltip' }),
  },
  {
    id: 'trigger',
    text: (row) => (row.triggerPxType === null ? DASH : triggerName(row.triggerPxType)),
    title: () => t({ message: '止盈止损、止损单的触发价看哪种价；没有的写「—」', context: 'tooltip' }),
  },
  {
    id: 'avgPrice',
    kind: 'number',
    text: (row) => (row.avgPrice === null ? DASH : formatAvgPrice(row.avgPrice, row.places.price)),
    sort: (row) => row.avgPrice ?? undefined,
  },
  { id: 'qty', kind: 'number', text: (row) => orderQtyText(row), sort: (row) => row.qty },
  {
    id: 'remaining',
    text: (row) => remainingText(row),
    render: (row) => (!row.ended && row.slice?.endsAt !== undefined ? <SliceRemaining row={row} /> : DASH),
    sort: (row) => (row.ended ? undefined : row.slice?.endsAt),
  },
  {
    id: 'comment',
    // 引擎单的备注就是实例号，策略列已经写了，这里不重复
    text: (row) => (row.stalled ? t`撮合行情断了，恢复后再撮合` : commentText(row)),
    title: (row) => row.comment || undefined,
  },
  {
    id: 'action',
    text: (row) => (row.ended || row.sliceChild ? '' : row.slice ? t`停止` : t`撤单`),
    render: (row) => (
      <>
        <TraceOrderButton row={row} />
        {row.ended || row.sliceChild ? null : <CancelOrderButton row={row} />}
      </>
    ),
  },
]

// 交易日志保留原数量列。两个委托表复用数量列的排序、导出和用户配置，默认紧挨品种。
function besideInstrument<T extends { id: string }>(columns: T[], quantity: T): T[] {
  return columns
    .filter((column) => column.id !== 'qty')
    .flatMap((column) => (column.id === 'instrument' ? [column, quantity] : [column]))
}
export const orderColumnSpecs = besideInstrument(plainOrderColumnSpecs, {
  id: 'qty',
  priority: 5,
  keepVisible: true,
  label: msg`执行进度 · 已成 / 目标`,
  width: 438,
  align: 'right',
})

const priority = {
  state: 76,
  action: 196,
  instrument: 102,
  direction: 122,
  qty: 438,
  avgPrice: 96,
  remaining: 78,
}
export const sliceColumnSpecs: ColumnSpec[] = [
  ...Object.entries(priority).flatMap(([id, width]) =>
    orderColumnSpecs.filter((column) => column.id === id).map((column) => ({ ...column, width, visible: true })),
  ),
  ...orderColumnSpecs.filter((column) => !Object.hasOwn(priority, column.id)),
]

export const orderColumns = besideInstrument(
  plainOrderColumns,
  plainOrderColumns.find((column) => column.id === 'qty')!,
)
