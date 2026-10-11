import type { DataColumn } from '../kit/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  formatAmount,
  formatMoneyList,
  formatNumber,
  instrumentCode,
  sign,
  sizeText,
  type PositionTableRow,
} from '../ledger-tables/ledger-view'

// 仓位表的列。ATAS X 8.0.15 Tables › Positions，2026-10-11 实测（#232）：Account、Instrument、Size（"LONG 3" 绿色）、Avg. Price、
// PnL（绿底）、Closed PnL、Commission、SL/TP（Disabled）、Settings SL/TP（"10T / 10T" 链接）、Action（Close 链接）。
// 我们的差别：SL/TP 与平仓只做置灰的入口，不接下单（决策记录 0006：下单只经唯一的 Execution Gateway 与全局交易锁）。

export const positionColumnSpecs: ColumnSpec[] = [
  { id: 'account', label: '账户', width: 130, fixed: true },
  { id: 'instrument', label: '品种', width: 150 },
  { id: 'size', label: '方向与数量', width: 110, align: 'right' },
  { id: 'avgPrice', label: '均价', width: 110, align: 'right' },
  { id: 'openPnl', label: '浮动盈亏', width: 130, align: 'right' },
  { id: 'closedPnl', label: '已平盈亏', width: 130, align: 'right' },
  { id: 'fees', label: '手续费', width: 110, align: 'right' },
  { id: 'sltp', label: 'SL/TP', width: 80 },
  { id: 'sltpSettings', label: 'SL/TP 设置', width: 100 },
  { id: 'close', label: '操作', width: 70 },
]

export const positionFields: FieldSpec[] = [
  { key: 'sort', label: '排序', tab: 'view', type: 'text', default: '', maxLength: 40 },
]

const NO_ORDER = '下单还没接：要经过唯一的 Execution Gateway 与全局交易锁（决策记录 0006）'
const disabledLink = (label: string) => (
  <button type="button" className="kc-dt-link" disabled title={NO_ORDER} onClick={(event) => event.stopPropagation()}>
    {label}
  </button>
)

const money = (row: PositionTableRow['openPnl']) => (row ? `${formatAmount(row.amount)} ${row.currency}` : DASH)

export const positionColumns: DataColumn<PositionTableRow>[] = [
  { id: 'account', text: (row) => row.account },
  { id: 'instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
  {
    id: 'size',
    kind: 'number',
    text: (row) => sizeText(row.qty),
    sort: (row) => row.qty,
    tone: (row) => sign(row.qty),
  },
  {
    id: 'avgPrice',
    kind: 'number',
    text: (row) => (row.avgPrice === null ? DASH : formatNumber(row.avgPrice)),
    sort: (row) => row.avgPrice ?? undefined,
  },
  {
    id: 'openPnl',
    kind: 'number',
    text: (row) => money(row.openPnl),
    sort: (row) => row.openPnl?.amount,
    // 正数绿底、负数红底（ATAS 的 PnL 整格上色）
    fill: (row) => (row.openPnl ? sign(row.openPnl.amount) : undefined),
    title: (row) => (row.openPnl ? undefined : '没有行情，浮动盈亏算不了：连上数据源，行情到了才有'),
  },
  {
    id: 'closedPnl',
    kind: 'number',
    text: (row) => (row.closedPnl.length ? formatMoneyList(row.closedPnl) : '0'),
    sort: (row) => row.closedPnl[0]?.amount ?? '0',
    tone: (row) => (row.closedPnl[0] ? sign(row.closedPnl[0].amount) : undefined),
  },
  {
    id: 'fees',
    kind: 'number',
    text: (row) => (row.fees.length ? formatMoneyList(row.fees) : '0'),
    sort: (row) => row.fees[0]?.amount ?? '0',
  },
  { id: 'sltp', text: () => DASH, title: () => NO_ORDER, tone: () => 'muted' },
  { id: 'sltpSettings', text: () => '设置', render: () => disabledLink('设置'), title: () => NO_ORDER },
  { id: 'close', text: () => '平仓', render: () => disabledLink('平仓'), title: () => NO_ORDER },
]
