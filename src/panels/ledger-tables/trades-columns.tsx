// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { formatPrice, formatQty } from '@katanaview/ledger'
import { formatDateTime } from '../../time/format'
import type { DataColumn } from '../kit/table/DataTable'
import { AccountBadge } from './AccountBadge'
import { ownerSort, ownerText } from './attribution'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  tradeSideText,
  feeItemsText,
  feeText,
  instrumentCode,
  pricingText,
  pricingTitle,
  type TradeTableRow,
} from './ledger-view'

// 交易表的列。ATAS X 8.0.15 Tables › Trades，2026-10-11 实测（#232）：Account、Instrument、Direction（Buy 绿 / Sell 红）、Volume、
// Price、Time（默认按时间倒序，表头箭头）。右键菜单底部灰字显示 Id 与 Exec id（见 ledger-view 的 tradeInfo）。
// 策略（这笔成交的委托是哪个策略实例下的）是我们加的，默认显示；手续费、备注也是我们多加的，默认不显示。
// 成交价依据（#3044，模拟盘）：按哪个价成交（开盘 / 收盘集合竞价、最新价、限价）与比例滑点，默认不显示（保持 ATAS 的默认 7 列；
// 账户面板的「成交」页默认显示）；悬停价格格看整句
// （滑点前的价、挪了多少、费用逐项），悬停手续费格看逐项。别的来源没有这一项，写「—」。

export const tradeColumnSpecs: ColumnSpec[] = [
  { id: 'account', label: msg`账户`, width: 130, fixed: true },
  { id: 'strategy', label: msg`策略`, width: 130 },
  { id: 'instrument', priority: 1, keepVisible: true, label: msg`品种`, width: 150 },
  { id: 'side', priority: 2, label: msg`方向`, width: 80 },
  { id: 'qty', priority: 4, label: msg`数量`, width: 110, align: 'right' },
  { id: 'price', priority: 5, label: msg`价格`, width: 110, align: 'right' },
  { id: 'pricing', label: msg`成交价依据`, width: 170, visible: false },
  { id: 'time', priority: 3, keepVisible: true, label: msg`时间`, width: 160 },
  { id: 'fees', label: msg`手续费`, width: 120, align: 'right', visible: false },
  { id: 'note', label: msg`备注`, width: 180, visible: false },
]

export const tradeFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: 'time:desc', maxLength: 40 },
  { key: 'strategy', label: msg`策略`, tab: 'view', type: 'text', default: '', maxLength: 120 },
]

export const tradeColumns: DataColumn<TradeTableRow>[] = [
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
  {
    id: 'strategy',
    text: (row) => ownerText(row.owner),
    sort: (row) => ownerSort(row.owner),
    tone: (row) => (row.owner.kind === 'strategy' ? undefined : 'muted'),
  },
  { id: 'instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
  { id: 'side', text: tradeSideText, tone: (row) => row.side },
  { id: 'qty', kind: 'number', text: (row) => formatQty(row.qty, row.places.qty), sort: (row) => row.qty },
  {
    id: 'price',
    kind: 'number',
    text: (row) => formatPrice(row.price, row.places.price),
    sort: (row) => row.price,
    title: (row) => pricingTitle(row),
  },
  {
    id: 'pricing',
    text: (row) => pricingText(row),
    title: (row) => pricingTitle(row),
    tone: (row) => (row.pricing ? undefined : 'muted'),
  },
  { id: 'time', kind: 'time', text: (row) => formatDateTime(row.time), sort: (row) => row.time },
  {
    id: 'fees',
    text: (row) => feeText(row.fees),
    title: (row) => (row.fees.length > 0 ? feeItemsText(row.fees) : undefined),
  },
  { id: 'note', text: (row) => row.note || DASH, title: (row) => row.note || undefined },
]
