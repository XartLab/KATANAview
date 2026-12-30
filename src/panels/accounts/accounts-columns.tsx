// SPDX-License-Identifier: AGPL-3.0-only
import { Stale } from '../ledger-tables/Stale'
import { i18n } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { Led } from '../../ui/Led'
import { AccountBadge } from '../ledger-tables/AccountBadge'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  NO_BROKER_DATA,
  SOURCE_NAMES,
  accountCell,
  holdingsTitle,
  ledLabelText,
  sign,
  type AccountRow,
} from '../ledger-tables/ledger-view'

// 账户表的列。ATAS X 8.0.15 Tables › Accounts，2026-10-11 实测（#232）：状态灯、Account、Currency、Balance、Available、Balance power、
// Blocked margin、Leverage、Closed PnL、Open PnL、Commission；Open PnL 正数绿底。
// 可用、购买力、占用保证金、杠杆台账算不出（要券商的账户快照），手工和导入的账户写「—」，不猜（决策记录 0005）；
// 购买力、占用保证金、杠杆三列眼下对哪种账户都是「—」，默认收起，把宽度让给已平净盈亏。
// 交易所账户（#1660）：权益（折美元）、各币种余额、账户币种的可用来自交易所最近一次报来的账户状态（照 NautilusTrader 的 AccountState），
// 台账只存最新一份；断开后仍是断开前的，账户那格标「数据可能过期」。非交易所账户这三格写「—」。

export const accountColumnSpecs: ColumnSpec[] = [
  { id: 'status', priority: 2, label: msg`状态`, width: 48, fixed: true },
  { id: 'account', priority: 1, label: msg`账户`, width: 170, fixed: true },
  { id: 'currency', label: msg`币种`, width: 70 },
  { id: 'balance', label: msg`余额`, width: 120, align: 'right' },
  { id: 'equity', priority: 3, label: msg`权益（USD）`, width: 130, align: 'right' },
  { id: 'holdings', label: msg`各币种余额`, width: 220 },
  { id: 'available', priority: 4, label: msg`可用`, width: 110, align: 'right' },
  { id: 'power', label: msg`购买力`, width: 110, align: 'right', visible: false },
  { id: 'margin', label: msg`占用保证金`, width: 110, align: 'right', visible: false },
  { id: 'leverage', label: msg`杠杆`, width: 80, align: 'right', visible: false },
  { id: 'closedPnl', label: msg`已平盈亏`, width: 120, align: 'right' },
  { id: 'openPnl', priority: 5, label: msg`浮动盈亏`, width: 120, align: 'right' },
  { id: 'fees', label: msg`手续费`, width: 110, align: 'right' },
  { id: 'netPnl', label: msg`已平净盈亏`, width: 120, align: 'right' },
]

export const accountFields: FieldSpec[] = [
  // 从面板内改，不进设置窗（view 不在 tabs 里）。账户 ID 和页签独立保存，切账户不重置页签。
  { key: 'account', label: msg`账户`, tab: 'view', type: 'text', default: '', maxLength: 80, noHistory: true },
  { key: 'orderHistory', label: msg`全部订单`, tab: 'view', type: 'bool', default: false },
  { key: 'orderSort', label: msg`订单排序`, tab: 'view', type: 'text', default: 'time:desc', maxLength: 40 },
  { key: 'accountList', label: msg`账户表`, tab: 'view', type: 'bool', default: false },
  // 开着时看全部账户的仓位簿，挑了某个账户就关
  { key: 'allAccounts', label: msg`全部账户`, tab: 'view', type: 'bool', default: false },
  { key: 'equityExpanded', label: msg`展开账户权益`, tab: 'view', type: 'bool', default: false },
  {
    key: 'accountTab',
    label: msg`账户明细`,
    tab: 'view',
    type: 'enum',
    default: 'positions',
    options: [
      ['positions', msg`仓位`],
      ['orders', msg`订单`],
      ['fills', msg`成交`],
      ['journal', msg`交易日志`],
      ['assets', msg`资产`],
      ['risk', msg`风险管理`],
    ],
  },
  { key: 'privacy', label: msg`隐私模式`, tab: 'view', type: 'bool', default: false },
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: '', maxLength: 40 },
]

const unknown = (id: string): DataColumn<AccountRow> => ({
  id,
  kind: 'number',
  text: () => DASH,
  sort: () => undefined,
  title: () => i18n._(NO_BROKER_DATA),
})

const NO_VENUE_DATA = msg({
  message: '只有连上的交易所账户有这项数据：手工和导入的账户台账算不出，不猜',
  context: 'tooltip',
})

const balancesAge = (at: number, stale: boolean): string => {
  const time = new Date(at).toLocaleString()
  return stale ? t`更新于 ${time}；数据可能过期` : t`更新于 ${time}`
}

const venueCell = (id: 'equity' | 'holdings' | 'available'): DataColumn<AccountRow> => ({
  id,
  kind: id === 'holdings' ? 'text' : 'number',
  text: (row) => accountCell(row, id),
  sort: (row) => {
    const balances = row.venueBalances
    const raw = row.bit
      ? id === 'equity'
        ? row.bit.equityUsd
        : row.bit.available
      : id === 'equity'
        ? balances?.equityUsd
        : balances?.items.find((item) => item.ccy === row.currency)?.available
    return id === 'holdings' || raw === null || raw === undefined ? undefined : Number(raw)
  },
  title: (row) =>
    row.bit && id !== 'holdings'
      ? balancesAge(row.bit.at, row.stale)
      : row.venueBalances === null
        ? i18n._(NO_VENUE_DATA)
        : id === 'holdings'
          ? row.privacy
            ? undefined
            : holdingsTitle(row)
          : balancesAge(row.venueBalances.at, row.stale),
})

const amount = (
  id: 'balance' | 'closedPnl' | 'fees' | 'netPnl',
  value: (row: AccountRow) => string | null,
): DataColumn<AccountRow> => ({
  id,
  kind: 'number',
  text: (row) => accountCell(row, id),
  sort: (row) => value(row) ?? undefined,
  tone:
    id === 'closedPnl' || id === 'netPnl' ? (row) => (row.privacy ? undefined : sign(value(row) ?? '0')) : undefined,
  title: (row) => (row.privacy ? undefined : row.otherCurrencies || undefined),
})

export const accountColumns: DataColumn<AccountRow>[] = [
  {
    id: 'status',
    text: (row) => ledLabelText(row),
    sort: (row) => row.led,
    render: (row) => <Led bare state={row.led} label={ledLabelText(row)} />,
    title: (row) => ledLabelText(row),
  },
  {
    id: 'account',
    text: (row) => `${row.name} ${i18n._(SOURCE_NAMES[row.source])}${row.stale ? ` ${t`数据可能过期`}` : ''}`,
    render: (row) => (
      <>
        <span className="kc-dt-name">{row.name}</span>
        <AccountBadge source={row.source} stale={row.stale} always />
      </>
    ),
    title: (row) => `${row.name} · ${ledLabelText(row)}`,
  },
  { id: 'currency', text: (row) => row.currency },
  amount('balance', (row) => row.balance),
  venueCell('equity'),
  venueCell('holdings'),
  venueCell('available'),
  unknown('power'),
  unknown('margin'),
  unknown('leverage'),
  amount('closedPnl', (row) => row.closedPnl),
  {
    id: 'openPnl',
    kind: 'number',
    text: (row) => accountCell(row, 'openPnl'),
    sort: (row) => row.openPnl ?? undefined,
    render: (row) => <Stale at={row.stoppedAt}>{accountCell(row, 'openPnl')}</Stale>,
    // 正数绿底、负数红底（ATAS 的 Open PnL 整格上色）；隐私模式下不露出正负
    fill: (row) => (row.privacy || row.openPnl === null ? undefined : sign(row.openPnl)),
    title: (row) =>
      row.openPnl === null && row.missingPrices > 0
        ? t({
            message: `${plural(row.missingPrices, { other: '有 # 个仓位没有行情，浮动盈亏算不了：连上数据源，行情到了才有' })}`,
            context: 'tooltip',
          })
        : row.privacy
          ? undefined
          : row.otherCurrencies || undefined,
  },
  amount('fees', (row) => row.fees),
  amount('netPnl', (row) => row.netPnl),
]
