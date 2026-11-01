// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { Led } from '../../ui/Led'
import type { DataColumn } from '../kit/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  NO_BROKER_DATA,
  SOURCE_NAMES,
  accountCell,
  ledLabelText,
  sign,
  type AccountRow,
} from '../ledger-tables/ledger-view'

// 账户表的列。ATAS X 8.0.15 Tables › Accounts，2026-10-11 实测（#232）：状态灯、Account、Currency、Balance、Available、Balance power、
// Blocked margin、Leverage、Closed PnL、Open PnL、Commission；Open PnL 正数绿底。
// 可用、购买力、占用保证金、杠杆台账算不出（要券商的账户快照），手工和导入的账户写「—」，不猜（决策记录 0005）。

export const accountColumnSpecs: ColumnSpec[] = [
  { id: 'status', label: '状态', width: 48, fixed: true },
  { id: 'account', label: '账户', width: 170, fixed: true },
  { id: 'currency', label: '币种', width: 70 },
  { id: 'balance', label: '余额', width: 120, align: 'right' },
  { id: 'available', label: '可用', width: 110, align: 'right' },
  { id: 'power', label: '购买力', width: 110, align: 'right' },
  { id: 'margin', label: '占用保证金', width: 110, align: 'right' },
  { id: 'leverage', label: '杠杆', width: 80, align: 'right' },
  { id: 'closedPnl', label: '已平盈亏', width: 120, align: 'right' },
  { id: 'openPnl', label: '浮动盈亏', width: 120, align: 'right' },
  { id: 'fees', label: '手续费', width: 110, align: 'right' },
]

export const accountFields: FieldSpec[] = [
  // 下面两项在工具条和表头上改，不进设置窗（view 不在 tabs 里），跟着面板存。
  { key: 'privacy', label: '隐私模式', tab: 'view', type: 'bool', default: false },
  { key: 'sort', label: '排序', tab: 'view', type: 'text', default: '', maxLength: 40 },
]

const unknown = (id: string): DataColumn<AccountRow> => ({
  id,
  kind: 'number',
  text: () => DASH,
  sort: () => undefined,
  title: () => i18n._(NO_BROKER_DATA),
})

const amount = (id: 'balance' | 'closedPnl' | 'fees', value: (row: AccountRow) => string): DataColumn<AccountRow> => ({
  id,
  kind: 'number',
  text: (row) => accountCell(row, id),
  sort: value,
  tone: id === 'closedPnl' ? (row) => (row.privacy ? undefined : sign(row.closedPnl)) : undefined,
  title: (row) => row.otherCurrencies || undefined,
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
    text: (row) => row.name,
    render: (row) => (
      <>
        <span className="kc-dt-name">{row.name}</span>
        <small className="kc-dt-tag">{i18n._(SOURCE_NAMES[row.source])}</small>
      </>
    ),
    title: (row) => `${row.name} · ${ledLabelText(row)}`,
  },
  { id: 'currency', text: (row) => row.currency },
  amount('balance', (row) => row.balance),
  unknown('available'),
  unknown('power'),
  unknown('margin'),
  unknown('leverage'),
  amount('closedPnl', (row) => row.closedPnl),
  {
    id: 'openPnl',
    kind: 'number',
    text: (row) => accountCell(row, 'openPnl'),
    sort: (row) => row.openPnl ?? undefined,
    // 正数绿底、负数红底（ATAS 的 Open PnL 整格上色）；隐私模式下不露出正负
    fill: (row) => (row.privacy || row.openPnl === null ? undefined : sign(row.openPnl)),
    title: (row) =>
      row.openPnl === null
        ? `有 ${row.missingPrices} 个仓位没有行情，浮动盈亏算不了：连上数据源，行情到了才有`
        : row.otherCurrencies || undefined,
  },
  amount('fees', (row) => row.fees),
]
