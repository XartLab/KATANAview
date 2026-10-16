import type { Money } from '../../ledger/types'
import type { DataColumn } from '../kit/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  formatAmount,
  formatAvgPrice,
  formatMoneyAmount,
  formatNumber,
  formatPrice,
  sign,
} from '../ledger-tables/ledger-view'
import { CloseButton } from './CloseButton'
import { ProtectButton } from './ProtectButton'
import { BOOK_VIEWS, DEFAULT_VIEW, SIM_TAG_HINT, sortValue, type BookRow } from './position-book'

// 仓位簿的列（#333）。固定顺序：代码 · 名称 · 持仓 / 可卖 · 在途 · 均价 · 现价 · 浮盈 · 市值 · 权重（PositionBook 卡；readability §9：切视角列不变）。
// 之后是已平盈亏、手续费（ATAS X 8.0.15 Positions 的列，2026-10-11 实测 #232；默认收起）、置灰的入口 SL/TP、SL/TP 设置（#349 第 3 个 PR 接上）
// 和行尾的平仓钮（#349 第 1 个 PR；ATAS 是 Close 链接，我们照 TradingView 画成 ✕，见 CloseButton.tsx）。
// 「名称」：品种目录没有中文名，写交易所名；账户短码在子行里，悬停是账户全名。

export const positionColumnSpecs: ColumnSpec[] = [
  { id: 'instrument', label: '代码 · 名称', width: 230, fixed: true },
  { id: 'size', label: '持仓 / 可卖', width: 120, align: 'right' },
  { id: 'inflight', label: '在途', width: 80, align: 'right' },
  { id: 'avgPrice', label: '均价', width: 150, align: 'right' },
  { id: 'last', label: '现价', width: 110, align: 'right' },
  { id: 'openPnl', label: '浮盈', width: 190, align: 'right' },
  { id: 'mv', label: '市值', width: 170, align: 'right' },
  { id: 'weight', label: '权重', width: 150 },
  { id: 'closedPnl', label: '已平盈亏', width: 120, align: 'right', visible: false },
  { id: 'fees', label: '手续费', width: 100, align: 'right', visible: false },
  { id: 'sltp', label: 'SL/TP', width: 80 },
  { id: 'sltpSettings', label: 'SL/TP 设置', width: 100 },
  { id: 'close', label: '操作', width: 64 },
]

export const positionFields: FieldSpec[] = [
  { key: 'sort', label: '排序', tab: 'view', type: 'text', default: '', maxLength: 40 },
  { key: 'view', label: '视角', tab: 'view', type: 'enum', default: DEFAULT_VIEW, options: BOOK_VIEWS },
  {
    key: 'oneTap',
    label: '一键交易',
    tab: 'trading',
    type: 'bool',
    default: false,
    tip: '关着（默认）：平仓、反手、全平先弹确认。打开：点了就发，不再确认。照 TradingView 图表设置 › Trading 的 One-tap trading（2026-10-17 实测，默认关）。',
  },
]

const NO_ORDER = '下单还没接：要经过唯一的 Execution Gateway 与全局交易锁（决策记录 0006）'
const ESTIMATE = '用实时价算出来的，不是对账后的数；对账（账户服务）接上以后才有确定值'
const disabledLink = (label: string) => (
  <button type="button" className="kc-dt-link" disabled title={NO_ORDER} onClick={(event) => event.stopPropagation()}>
    {label}
  </button>
)

// ---- 文字：屏幕上的字，复制与导出的也是它 ----

const signed = (value: string): string => (value.startsWith('-') ? '' : '+') + formatNumber(value)

/** 一串金额：只有一个币种时不带币种（页脚写明），表里不止一个币种时每个数都带。 */
export function moneyText(list: readonly Money[] | null, showCurrency: boolean, exact = false): string {
  if (list === null) return DASH
  if (list.length === 0) return '0'
  const write = exact
    ? (money: Money) => formatAmount(money.amount)
    : (money: Money) => formatMoneyAmount(money.amount, money.currency)
  return list.map((money) => write(money) + (showCurrency ? ` ${money.currency}` : '')).join('；')
}

/** 持仓 / 可卖：两数相等只写一个；非品种的分组行写持仓数。 */
export function sizeText(row: BookRow): string {
  if (row.qty === null) return `${row.holdings} 持仓`
  if (row.avail === null || row.avail === row.qty) return formatNumber(row.qty)
  return `${formatNumber(row.qty)} / ${formatNumber(row.avail)}`
}

/** 在途：净数量（买正卖负）；没有写空，不写 0。 */
export const inflightText = (row: BookRow): string =>
  row.inflight === null || row.inflight === '0' ? '' : signed(row.inflight)

export const weightText = (row: BookRow): string => (row.weight === null ? DASH : `${(row.weight * 100).toFixed(1)}%`)

export function nameText(row: BookRow): string {
  return [row.lead, row.main, row.note, row.count, row.sim === 'mixed' ? '含模拟' : row.sim]
    .filter((part) => part)
    .join(' ')
}

const pnlTone = (list: readonly Money[] | null) => (list?.[0] ? sign(list[0].amount) : undefined)

const estimate = (row: BookRow) =>
  row.estimated ? (
    <span className="kc-pb-tag is-est" title={ESTIMATE}>
      估算
    </span>
  ) : null
const missing = (row: BookRow) =>
  row.missing > 0 ? (
    <span className="kc-pb-tag is-est" title={`${row.missing} 个仓位没有行情，没算进这一格`}>
      缺 {row.missing}
    </span>
  ) : null

const ownLeaf = (row: BookRow) => row.kind === 'leaf' && row.holdings > 0

export const positionColumns: DataColumn<BookRow>[] = [
  {
    id: 'instrument',
    text: nameText,
    sort: (row) => sortValue(row, 'instrument'),
    title: (row) => (row.leadHint ? `账户 ${row.leadHint}` : row.instrument ? `${row.instrument}` : undefined),
    render: (row) => (
      <>
        <span className="kc-pb-caret" aria-hidden="true">
          {row.level === 1 ? '' : row.expandable ? (row.expanded ? '▾' : '▸') : ''}
        </span>
        {row.level === 1 && <span className="kc-pb-indent" aria-hidden="true" />}
        {row.lead && <span className="kc-pb-acc">{row.lead}</span>}
        <span className="kc-dt-name">{row.main}</span>
        {row.note && <span className="kc-dt-tag">{row.note}</span>}
        {row.count && <span className="kc-pb-tag">{row.count}</span>}
        {row.sim && (
          <span className="kc-pb-tag is-sim" title={row.sim === 'mixed' ? '含模拟或回放账户' : SIM_TAG_HINT[row.sim]}>
            {row.sim === 'mixed' ? '含模拟' : row.sim}
          </span>
        )}
      </>
    ),
  },
  {
    id: 'size',
    kind: 'number',
    text: sizeText,
    sort: (row) => sortValue(row, 'size'),
    title: (row) => (row.qty !== null && row.avail !== null && row.avail !== row.qty ? '持仓 / 可卖' : undefined),
  },
  {
    id: 'inflight',
    kind: 'number',
    text: inflightText,
    sort: (row) => sortValue(row, 'inflight'),
    title: (row) =>
      inflightText(row)
        ? `${row.flightOrders} 张委托已被接受、还没成交，净 ${inflightText(row)}。在途是计划，不并进持仓`
        : undefined,
    render: (row) => (inflightText(row) ? <span className="kc-pb-flight">{inflightText(row)}</span> : null),
  },
  {
    id: 'avgPrice',
    kind: 'number',
    text: (row) =>
      row.qty === null ? '' : row.avgPrice === null ? DASH : formatAvgPrice(row.avgPrice, row.pricePlaces),
    sort: (row) => sortValue(row, 'avgPrice'),
  },
  {
    id: 'last',
    kind: 'number',
    text: (row) => (row.qty === null ? '' : row.last === null ? DASH : formatPrice(row.last, row.pricePlaces)),
    sort: (row) => sortValue(row, 'last'),
    title: (row) => (row.qty !== null && row.last === null ? '没有行情：连上数据源，行情到了才有' : undefined),
  },
  {
    id: 'openPnl',
    kind: 'number',
    text: (row) => (row.holdings === 0 ? '' : moneyText(row.openPnl, row.showCurrency)),
    sort: (row) => sortValue(row, 'openPnl'),
    // 浮盈只上数字，不上行底色（PositionBook 卡）
    tone: (row) => pnlTone(row.openPnl),
    title: (row) =>
      row.holdings > 0 && row.openPnl === null ? '没有行情，浮盈算不了：连上数据源，行情到了才有' : undefined,
    render: (row) =>
      row.holdings === 0 ? null : (
        <>
          {moneyText(row.openPnl, row.showCurrency)}
          {row.openPnl && missing(row)}
          {row.openPnl && estimate(row)}
        </>
      ),
  },
  {
    id: 'mv',
    kind: 'number',
    text: (row) =>
      row.holdings === 0 ? '' : moneyText(row.mv, row.showCurrency) + (row.notional && row.mv ? ' 名义' : ''),
    sort: (row) => sortValue(row, 'mv'),
    render: (row) =>
      row.holdings === 0 ? null : (
        <>
          {moneyText(row.mv, row.showCurrency)}
          {row.notional && row.mv && (
            <span className="kc-pb-tag" title="期货、永续的市值是名义值，不进合计市值">
              {row.notional === 'all' ? '名义' : '含名义'}
            </span>
          )}
          {row.mv && missing(row)}
        </>
      ),
  },
  {
    id: 'weight',
    kind: 'number',
    text: (row) => (row.holdings === 0 ? '' : weightText(row)),
    sort: (row) => sortValue(row, 'weight'),
    title: (row) =>
      row.showCurrency ? '占同币种合计的比例；没有汇率，不跨币种求和（决策记录 0005）' : '占合计的比例（绝对值）',
    render: (row) =>
      row.holdings === 0 ? null : (
        <>
          <span className={`kc-pb-meter${row.notional === 'all' ? ' is-notional' : ''}`} aria-hidden="true">
            <i style={{ width: `${Math.min(100, (row.weight ?? 0) * 100)}%` }} />
          </span>
          <span className="kc-pb-weight">{weightText(row)}</span>
        </>
      ),
  },
  {
    id: 'closedPnl',
    kind: 'number',
    text: (row) => moneyText(row.closedPnl, row.showCurrency),
    sort: (row) => sortValue(row, 'closedPnl'),
    tone: (row) => pnlTone(row.closedPnl),
  },
  {
    id: 'fees',
    kind: 'number',
    // 手续费常常很小，按币种精度会写成 0.00，所以不取整
    text: (row) => moneyText(row.fees, row.showCurrency, true),
    sort: (row) => sortValue(row, 'fees'),
  },
  {
    id: 'sltp',
    text: (row) => (ownLeaf(row) ? DASH : ''),
    title: (row) => (ownLeaf(row) ? NO_ORDER : undefined),
    tone: () => 'muted',
  },
  {
    id: 'sltpSettings',
    text: (row) => (ownLeaf(row) ? '设置' : ''),
    render: (row) => (ownLeaf(row) ? disabledLink('设置') : null),
    title: (row) => (ownLeaf(row) ? NO_ORDER : undefined),
  },
  {
    id: 'close',
    // 复制与导出只写文字；按钮由 CloseButton 画（行尾的 ✕）
    text: (row) => (row.legs.length > 0 ? '平仓' : ''),
    render: (row) => (
      <span className="kc-pb-actions">
        <ProtectButton row={row} />
        <CloseButton row={row} />
      </span>
    ),
  },
]
