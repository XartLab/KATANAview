// SPDX-License-Identifier: AGPL-3.0-only
import { Stale } from '../ledger-tables/Stale'
import { i18n } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import {
  dec,
  formatAmount,
  formatAvgPrice,
  formatMoneyAmount,
  formatPrice,
  formatQty,
  formatSignedPercent,
  signedQty,
  type Money,
} from '@katanaview/ledger'
import { confirmAboveField } from '../kit/order/confirm-rule'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import { DASH, sign } from '../ledger-tables/ledger-view'
import { LiquidationDistance } from '../ledger-tables/LiquidationDistance'
import {
  distanceHint,
  distanceText,
  leverageText,
  liquidationHint,
  liquidationText,
  marginText,
  ratioHint,
  ratioText,
  riskWord,
  type PositionRisk,
} from '../ledger-tables/position-risk'
import { PnlFillsButton } from './PnlFillsButton'
import { CloseButton } from './CloseButton'
import { contractsHint } from '../ledger-tables/contract-lot'
import {
  BOOK_VIEWS,
  DEFAULT_VIEW,
  SIM_TAG_HINT,
  SIM_TAG_NAME,
  openPnlPercent,
  sellableNow,
  sortValue,
  type BookRow,
} from '../ledger-tables/position-book'

// 仓位簿的列（#333）。固定顺序：代码 · 名称 · 持仓 / 可卖 · 在途 · 均价 · 现价 · 浮盈 · 市值 · 权重（PositionBook 卡；readability §9：切视角列不变）。
// 浮盈后面是浮盈 %（#1732 F4，默认收起）和止盈、止损两列（#1732 F2，只读：读持仓上还在场上的保护单；TradingView 的 Take profit / Stop loss、ATAS 的 SL/TP，默认显示）。强平价、强平距离跟在现价后、保证金与保证金率跟在浮盈后（OKX 永续持仓栏：标记价 → 强平价 → 浮盈 → 保证金 → 保证金率），数与文字取自 ledger-tables/position-risk.ts。之后是已平盈亏、手续费（ATAS X 8.0.15 Positions 的列，2026-10-11 实测 #232；默认收起）和行尾的平仓钮（#349 第 1 个 PR；ATAS 是 Close 链接，
// 我们照 TradingView 画成 ✕，见 CloseButton.tsx）。叶行的 ✕ 左边是 ✎（保护仓位，#1732 F3）。
// 「名称」：品种目录没有中文名，写交易所名；账户短码在子行里，悬停是账户全名。

export const positionColumnSpecs: ColumnSpec[] = [
  { id: 'instrument', priority: 1, label: msg`代码 · 名称`, width: 184, fixed: true },
  { id: 'size', priority: 2, label: msg`仓位 / 可卖`, width: 112, align: 'right' },
  { id: 'inflight', priority: 4, label: msg`在途`, width: 80, align: 'right' },
  { id: 'avgPrice', label: msg`均价`, width: 128, align: 'right' },
  { id: 'last', label: msg`现价`, width: 110, align: 'right' },
  { id: 'liquidation', label: msg`强平价`, width: 120, align: 'right' },
  { id: 'liqDistance', label: msg`强平距离`, width: 230, align: 'right' },
  { id: 'openPnl', priority: 5, label: msg`浮盈`, width: 138, align: 'right' },
  { id: 'openPnlPct', label: msg`浮盈 %`, width: 100, align: 'right', visible: false },
  { id: 'margin', label: msg`保证金 / 杠杆`, width: 180, align: 'right' },
  { id: 'marginRatio', label: msg`保证金率`, width: 96, align: 'right' },
  { id: 'takeProfit', label: msg({ message: '止盈', context: '仓位簿列' }), width: 110, align: 'right' },
  { id: 'stopLoss', label: msg({ message: '止损', context: '仓位簿列' }), width: 110, align: 'right' },
  { id: 'mv', label: msg`市值`, width: 170, align: 'right' },
  { id: 'weight', label: msg`权重`, width: 150 },
  { id: 'closedPnl', label: msg`已平盈亏`, width: 120, align: 'right', visible: false },
  { id: 'fees', label: msg`手续费`, width: 100, align: 'right', visible: false },
  { id: 'close', priority: 3, keepVisible: true, stickyEnd: true, label: msg`操作`, width: 92 },
]

export const todayPositionSpecs: ColumnSpec[] = [
  ...positionColumnSpecs.slice(0, 2),
  { id: 'stopDistance', label: msg`离止损`, width: 90, align: 'right' },
  { id: 'liqDistance', label: msg`离强平`, width: 90, align: 'right' },
  ...positionColumnSpecs.slice(2).filter((c) => c.id !== 'liqDistance'),
]

/** 已成交和挂单并存时必须能同时核对均价、实际数量和在途差额。手动隐藏列仍由用户布局决定。 */
export function positionSpecsFor(
  rows: readonly Pick<BookRow, 'holdings' | 'inflight' | 'stopLoss' | 'takeProfit'>[],
  today: boolean,
) {
  const required = new Set(['size'])
  for (const row of rows) {
    if (row.holdings > 0) required.add('avgPrice')
    if (row.inflight != null && row.inflight !== '0') required.add('inflight')
    if (row.stopLoss != null) required.add('stopLoss')
    if (row.takeProfit != null) required.add('takeProfit')
  }
  return (today ? todayPositionSpecs : positionColumnSpecs).map((c) =>
    required.has(c.id) ? { ...c, keepVisible: true } : c,
  )
}

export const positionFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: '', maxLength: 40 },
  { key: 'view', label: msg`视角`, tab: 'view', type: 'enum', default: DEFAULT_VIEW, options: BOOK_VIEWS },
  // 头部的合计：看哪一组账户（空的是自己挑：第一组有持仓的），横条按合约还是按币分
  { key: 'scope', label: msg`看哪一组账户`, tab: 'view', type: 'text', default: '', maxLength: 10 },
  {
    key: 'splitBy',
    label: msg`横条怎么分`,
    tab: 'view',
    type: 'enum',
    default: 'base',
    options: [
      ['instrument', msg`按合约`],
      ['base', msg`按币`],
    ],
  },
  confirmAboveField('trading'),
]

const ESTIMATE = msg({
  message: '用实时价算出来的，不是对账后的数；对账（账户服务）接上以后才有确定值',
  context: 'tooltip',
})

// ---- 文字：屏幕上的字，复制与导出的也是它 ----

/** 一串金额：只有一个币种时不带币种（页脚写明），表里不止一个币种时每个数都带。 */
export function moneyText(list: readonly Money[] | null, showCurrency: boolean, exact = false): string {
  if (list === null) return DASH
  if (list.length === 0) return '0'
  const write = exact
    ? (money: Money) => formatAmount(money.amount)
    : (money: Money) => formatMoneyAmount(money.amount, money.currency)
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 复制与导出的数据分隔符，不随界面语言变
  return list.map((money) => write(money) + (showCurrency ? ` ${money.currency}` : '')).join('；')
}

/** 多空：持仓数量的符号；0（只有在途的行）不分方向。 */
const sideOf = (qty: string): 'long' | 'short' | null => {
  const value = dec(qty)
  return value.isZero() ? null : value.gt(0) ? 'long' : 'short'
}

/** 可卖比持仓少（T+1 锁住、挂单占用）：格里写两个数。可卖由台账包 sellableBreakdown 算，下单校验读同一个函数。 */
const sellableShort = (row: BookRow): string | null => {
  const sellable = sellableNow(row)
  return row.qty === null || sellable === null || dec(sellable).eq(dec(row.qty).abs()) ? null : sellable
}

/**
 * 持仓 / 可卖：方向加数量，「多 3」「空 3」（ATAS Positions 的 Size 写 LONG 3，2026-10-17 实测 #349；TradingView 另有 Side 列，我们并进一格）。
 * 两数相等只写一个，可卖不同时「多 3 / 2」；非品种的分组行写持仓数。
 */
export function sizeText(row: BookRow): string {
  if (row.qty === null) return t`${plural(row.holdings, { other: '# 仓位' })}`
  const side = sideOf(row.qty)
  const held = formatQty(dec(row.qty).abs().toFixed(), row.qtyPlaces)
  const sellable = sellableShort(row)
  const amount = sellable === null ? held : `${held} / ${formatQty(sellable, row.qtyPlaces)}`
  const size = row.lot ? `${amount} ${row.lot.unit}` : amount
  if (side === null) return size
  const name = side === 'long' ? t`多` : t`空`
  return `${name} ${size}`
}

const positive = (value: string | null): value is string => value !== null && dec(value).gt(0)

/** 可卖少于持仓的原因：今天买入被 T+1 锁住的、挂着的卖单占用的，分开写数；TSP 只写「可卖不足」。 */
export function sellableNote(row: BookRow): string | undefined {
  const sellable = sellableShort(row)
  if (sellable === null) return undefined
  const places = row.qtyPlaces
  const locked = formatQty(row.t1Locked ?? '0', places)
  const reserved = formatQty(row.reserved ?? '0', places)
  const parts = [
    positive(row.t1Locked) ? t`今日买入 T+1 锁定 ${locked}` : null,
    positive(row.reserved) ? t`挂单占用 ${reserved}` : null,
  ].filter((part) => part !== null)
  const held = formatQty(dec(row.qty!).abs().toFixed(), places)
  const free = formatQty(sellable, places)
  const head = t`仓位 ${held}，可卖 ${free}`
  if (parts.length === 0) return head
  const detail = parts.join(t`；`)
  return t`${head}：${detail}`
}

/** 仓位格的字色：多头买色、空头卖色（只上文字，不上行底色）；分组行加不出方向时不上色。 */
export const sizeTone = (row: BookRow): 'buy' | 'sell' | undefined => {
  const side = row.qty === null ? null : sideOf(row.qty)
  return side === null ? undefined : side === 'long' ? 'buy' : 'sell'
}

/** 在途：净数量（买正卖负）；没有写空，不写 0。 */
export const inflightText = (row: BookRow): string =>
  row.inflight === null || row.inflight === '0' ? '' : signedQty(row.inflight, row.qtyPlaces)

/** 止盈 / 止损价：价格位数照品种；持仓上没设写「—」；分组行里几条腿的价合计不了，也写「—」；没有持仓（只有在途）的行留空。 */
export const exitPriceText = (row: BookRow, leg: 'takeProfit' | 'stopLoss'): string =>
  row.holdings === 0 ? '' : row[leg] === null ? DASH : formatPrice(row[leg], row.pricePlaces)

/** 浮盈 %：（现价 − 开仓均价）÷ 开仓均价，空头符号相反；算不出写「—」，没有持仓（只有在途）的行留空。 */
export function pnlPercentText(row: BookRow): string {
  if (row.holdings === 0) return ''
  const percent = openPnlPercent(row)
  return percent === null ? DASH : formatSignedPercent(percent)
}

export const weightText = (row: BookRow): string => (row.weight === null ? DASH : `${(row.weight * 100).toFixed(1)}%`)

/** 账户牌的字：单一来源写它的牌（实盘 / 模拟 / 回放）；分组里混了几种写「含模拟」或「含实盘」。 */
export function badgeText(sim: NonNullable<BookRow['sim']>): string {
  return sim === 'mixed' ? t`含模拟` : sim === 'mixedLive' ? t`含实盘` : i18n._(SIM_TAG_NAME[sim])
}

export function nameText(row: BookRow): string {
  return [
    row.lead,
    row.main,
    row.note,
    row.count,
    row.sim ? badgeText(row.sim) : '',
    row.stale ? t`数据可能过期` : '',
    row.mismatch ? t`与交易所不符` : '',
  ]
    .filter((part) => part)
    .join(' ')
}

// 分组行底下有几份仓位时，强平价、保证金各算各的合计不了；强平距离写最近的那份
const riskOne = (row: BookRow) => (row.holdings === 1 ? row.risk : null)
const riskCell = (row: BookRow, write: (risk: PositionRisk) => string, several: string = DASH): string =>
  row.holdings === 0 ? '' : row.risk && row.holdings === 1 ? write(row.risk) : several
const riskTitle = (row: BookRow, write: (risk: PositionRisk) => string): string | undefined =>
  row.holdings === 0
    ? undefined
    : row.risk && row.holdings === 1
      ? write(row.risk)
      : t({ message: '几个仓位的强平价和保证金合计不了：展开看每个仓位的', context: 'tooltip' })

const pnlTone = (list: readonly Money[] | null) => (list?.[0] ? sign(list[0].amount) : undefined)

const estimate = (row: BookRow) =>
  row.estimated ? (
    <span className="kc-pb-tag" title={i18n._(ESTIMATE)}>
      {t`估算`}
    </span>
  ) : null
const missing = (row: BookRow) =>
  row.missing > 0 ? (
    <span
      className="kc-pb-tag is-warn"
      title={t({
        message: `${plural(row.missing, { other: '# 个仓位没有行情，没算进这一格' })}`,
        context: 'tooltip',
      })}
    >
      {t`缺 ${row.missing}`}
    </span>
  ) : null

export const positionColumns: DataColumn<BookRow>[] = [
  {
    id: 'instrument',
    text: nameText,
    sort: (row) => sortValue(row, 'instrument'),
    title: (row) => (row.leadHint ? t`账户 ${row.leadHint}` : row.instrument ? `${row.instrument}` : undefined),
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
          <span
            className={`kc-pb-tag is-sim${row.sim === 'LIVE' || row.sim === 'mixedLive' ? ' is-live' : ''}`}
            title={
              row.sim === 'mixed'
                ? t({ message: '含模拟或回放账户', context: 'tooltip' })
                : row.sim === 'mixedLive'
                  ? t({ message: '含实盘账户', context: 'tooltip' })
                  : i18n._(SIM_TAG_HINT[row.sim])
            }
          >
            {badgeText(row.sim)}
          </span>
        )}
        {row.stale && (
          <span
            className="kc-pb-tag is-warn"
            title={t({
              message: '账户通道断开了，这里是断开前的记录；连上以后会和交易所对一次',
              context: 'tooltip',
            })}
          >
            {t`数据可能过期`}
          </span>
        )}
        {row.mismatch && (
          <span
            className="kc-pb-tag is-warn"
            title={t({
              message: '最近一次对账，交易所的持仓数量和台账由成交算出的不一样；不自动改，请到交易所核对',
              context: 'tooltip',
            })}
          >
            {t`与交易所不符`}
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
    tone: sizeTone,
    title: (row) =>
      [row.qty !== null && row.lot ? contractsHint(row.qty, row.lot) : undefined, sellableNote(row)]
        .filter((part) => part !== undefined)
        .join(' · ') || undefined,
    // 小标放在数前面：这一列右对齐，数字要跟没有小标的行对齐（不变量：数字等宽、右对齐）
    render: (row) => {
      const note = sellableShort(row) === null ? null : row
      return (
        <>
          {note && positive(note.t1Locked) && <span className="kc-pb-tag is-hold">T+1</span>}
          {note && positive(note.reserved) && (
            <span className="kc-pb-tag is-hold">{t({ message: '挂单', context: '仓位格：挂单占用可卖' })}</span>
          )}
          {sizeText(row)}
        </>
      )
    },
  },
  {
    id: 'inflight',
    kind: 'number',
    text: inflightText,
    sort: (row) => sortValue(row, 'inflight'),
    title: (row) =>
      inflightText(row)
        ? t({
            message: `${plural(row.flightOrders, { other: '# 张订单已被接受、还没成交' })}，净 ${inflightText(row)}。在途是计划，不并进仓位`,
            context: 'tooltip',
          })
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
    text: (row) =>
      row.qty === null || row.mixedLast ? '' : row.last === null ? DASH : formatPrice(row.last, row.pricePlaces),
    sort: (row) => sortValue(row, 'last'),
    title: (row) =>
      row.mixedLast
        ? t({ message: '这几个账户的现价不同（回放账户只用回放到的那一刻的价）：展开看每个账户的', context: 'tooltip' })
        : row.qty !== null && row.last === null
          ? t({ message: '没有行情：连上数据源，行情到了才有', context: 'tooltip' })
          : undefined,
  },
  {
    id: 'liquidation',
    kind: 'number',
    text: (row) => riskCell(row, liquidationText, t`展开看`),
    sort: (row) => sortValue(row, 'liquidation'),
    title: (row) => riskTitle(row, liquidationHint),
    render: (row) => <Stale at={row.risk?.stoppedAt ?? null}>{riskCell(row, liquidationText, t`展开看`)}</Stale>,
  },
  {
    id: 'liqDistance',
    kind: 'number',
    text: (row) =>
      row.risk ? [riskWord(row.risk.level), distanceText(row.risk)].filter((part) => part !== null).join(' ') : '',
    sort: (row) => sortValue(row, 'liqDistance'),
    title: (row) =>
      row.risk && row.holdings > 1
        ? t({ message: '底下几个仓位里离强平最近的那个', context: 'tooltip' })
        : row.risk
          ? distanceHint(row.risk)
          : undefined,
    render: (row) => (row.risk ? <LiquidationDistance risk={row.risk} /> : null),
  },
  {
    id: 'openPnl',
    kind: 'number',
    text: (row) => (row.holdings === 0 ? '' : moneyText(row.openPnl, row.showCurrency)),
    sort: (row) => sortValue(row, 'openPnl'),
    // 浮盈只上数字，不上行底色（PositionBook 卡）
    tone: (row) => pnlTone(row.openPnl),
    title: (row) =>
      row.holdings > 0 && row.openPnl === null
        ? t({ message: '没有行情，浮盈算不了：连上数据源，行情到了才有', context: 'tooltip' })
        : undefined,
    render: (row) =>
      row.holdings === 0 ? null : (
        <>
          {row.pnlShare !== undefined && (
            <span className="kc-pb-pnlbar" data-dir={row.pnlShare < 0 ? 'down' : 'up'} aria-hidden="true">
              <i style={{ width: `${Math.abs(row.pnlShare) * 50}%` }} />
            </span>
          )}
          <Stale at={row.stoppedAt}>
            <PnlFillsButton row={row}>{moneyText(row.openPnl, row.showCurrency)}</PnlFillsButton>
          </Stale>
          {row.openPnl && missing(row)}
          {row.openPnl && estimate(row)}
        </>
      ),
  },
  {
    id: 'openPnlPct',
    kind: 'number',
    text: pnlPercentText,
    sort: (row) => sortValue(row, 'openPnlPct'),
    tone: (row) => {
      const percent = openPnlPercent(row)
      return percent === null || percent.isZero() ? undefined : percent.gt(0) ? 'up' : 'down'
    },
    title: (row) =>
      row.holdings === 0
        ? undefined
        : openPnlPercent(row) === null
          ? row.qty !== null && row.last === null
            ? t({ message: '没有行情，浮盈 % 算不了：连上数据源，行情到了才有', context: 'tooltip' })
            : t({
                message: '这一行底下的仓位方向不一致或现价不同，浮盈 % 算不了：展开看每个仓位的',
                context: 'tooltip',
              })
          : t({
              message:
                '（现价 − 开仓均价）÷ 开仓均价，空头符号相反。只看价差，不乘杠杆，和图上持仓线选「百分比」是同一个数',
              context: 'tooltip',
            }),
  },
  {
    id: 'margin',
    kind: 'number',
    text: (row) => riskCell(row, (risk) => [marginText(risk), leverageText(risk)].filter(Boolean).join(' ')),
    sort: (row) => sortValue(row, 'margin'),
    title: (row) => riskTitle(row, liquidationHint),
    render: (row) => {
      const risk = riskOne(row)
      return risk === null ? (
        riskCell(row, marginText)
      ) : (
        <>
          {marginText(risk)}
          {leverageText(risk) && <span className="kc-pb-tag">{leverageText(risk)}</span>}
        </>
      )
    },
  },
  {
    id: 'marginRatio',
    kind: 'number',
    text: (row) => riskCell(row, ratioText),
    sort: (row) => sortValue(row, 'marginRatio'),
    title: (row) => riskTitle(row, ratioHint),
  },
  ...(['takeProfit', 'stopLoss'] as const).map((leg): DataColumn<BookRow> => ({
    id: leg,
    kind: 'number',
    text: (row) => exitPriceText(row, leg),
    sort: (row) => sortValue(row, leg),
    title: (row) =>
      row.holdings > 0 && row.kind === 'group'
        ? t({ message: '几个仓位的止盈止损价合计不了：展开看每个仓位的', context: 'tooltip' })
        : undefined,
  })),
  {
    id: 'mv',
    kind: 'number',
    text: (row) =>
      row.holdings === 0 ? '' : moneyText(row.mv, row.showCurrency) + (row.notional && row.mv ? t` 名义` : ''),
    sort: (row) => sortValue(row, 'mv'),
    render: (row) =>
      row.holdings === 0 ? null : (
        <>
          {moneyText(row.mv, row.showCurrency)}
          {row.notional && row.mv && (
            <span
              className="kc-pb-tag"
              title={t({ message: '期货、永续的市值是名义值，不进合计市值', context: 'tooltip' })}
            >
              {row.notional === 'all' ? t`名义` : t`含名义`}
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
      row.showCurrency
        ? t({ message: '占同币种合计的比例；没有汇率，不跨币种求和（决策记录 0005）', context: 'tooltip' })
        : t({ message: '占合计的比例（绝对值）', context: 'tooltip' }),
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
    render: (row) => <PnlFillsButton row={row}>{moneyText(row.closedPnl, row.showCurrency)}</PnlFillsButton>,
  },
  {
    id: 'fees',
    kind: 'number',
    // 手续费常常很小，按币种精度会写成 0.00，所以不取整
    text: (row) => moneyText(row.fees, row.showCurrency, true),
    sort: (row) => sortValue(row, 'fees'),
  },
  {
    id: 'close',
    // 复制与导出只写文字；按钮由 CloseButton 画（行尾的 ✕）
    text: (row) => (row.legs.length > 0 ? t`平仓` : ''),
    render: (row) => <CloseButton row={row} />,
  },
]

const distance = (value: number | undefined | null) => (value == null ? DASH : `${value.toFixed(2)} %`)
export const todayPositionColumns: DataColumn<BookRow>[] = [
  ...positionColumns
    .filter((c) => !['liqDistance', 'liquidation', 'margin', 'marginRatio'].includes(c.id))
    // 这一屏不能平仓，复制和导出也不写「平仓」
    .map((c) => (c.id === 'close' ? { ...c, text: () => '' } : c)),
  ...(['liquidation', 'margin', 'marginRatio'] as const).map((id): DataColumn<BookRow> => ({
    id,
    kind: 'number',
    sort: (row) => sortValue(row, id),
    text: (row) => {
      const risk = riskOne(row)
      if (!risk || risk.stoppedAt !== null) return DASH
      if (id === 'liquidation') return risk.liquidationPrice === null ? DASH : liquidationText(risk)
      if (id === 'marginRatio') return risk.ratio === null ? DASH : ratioText(risk)
      return risk.margin === null ? DASH : [marginText(risk), leverageText(risk)].filter(Boolean).join(' ')
    },
  })),
  { id: 'stopDistance', kind: 'number', text: (row) => distance(row.stopDistance), sort: (row) => row.stopDistance },
  {
    id: 'liqDistance',
    kind: 'number',
    text: (row) => distance(row.risk?.stoppedAt === null ? row.risk.percent : null),
    sort: (row) => sortValue(row, 'liqDistance'),
  },
]
