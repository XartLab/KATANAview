// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { formatPrice, formatQty } from '@katanaview/ledger'
import { formatDateTime } from '../../time/format'
import type { DataColumn } from '../kit/DataTable'
import { AccountBadge } from './AccountBadge'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import { DASH, SIDE_NAMES, feeText, instrumentCode, type TradeTableRow } from './ledger-view'

// 交易表的列。ATAS X 8.0.15 Tables › Trades，2026-10-11 实测（#232）：Account、Instrument、Direction（Buy 绿 / Sell 红）、Volume、
// Price、Time（默认按时间倒序，表头箭头）。右键菜单底部灰字显示 Id 与 Exec id（见 ledger-view 的 tradeInfo）。
// 手续费、备注是我们多加的两列，默认不显示。

export const tradeColumnSpecs: ColumnSpec[] = [
  { id: 'account', label: msg`账户`, width: 130, fixed: true },
  { id: 'instrument', label: msg`品种`, width: 150 },
  { id: 'side', label: msg`方向`, width: 80 },
  { id: 'qty', label: msg`数量`, width: 110, align: 'right' },
  { id: 'price', label: msg`价格`, width: 110, align: 'right' },
  { id: 'time', label: msg`时间`, width: 160 },
  { id: 'fees', label: msg`手续费`, width: 120, align: 'right', visible: false },
  { id: 'note', label: msg`备注`, width: 180, visible: false },
]

export const tradeFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: 'time:desc', maxLength: 40 },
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
  { id: 'instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
  { id: 'side', text: (row) => i18n._(SIDE_NAMES[row.side]), tone: (row) => (row.side === 'buy' ? 'up' : 'down') },
  { id: 'qty', kind: 'number', text: (row) => formatQty(row.qty, row.places.qty), sort: (row) => row.qty },
  { id: 'price', kind: 'number', text: (row) => formatPrice(row.price, row.places.price), sort: (row) => row.price },
  { id: 'time', kind: 'time', text: (row) => formatDateTime(row.time), sort: (row) => row.time },
  { id: 'fees', text: (row) => feeText(row.fees) },
  { id: 'note', text: (row) => row.note || DASH, title: (row) => row.note || undefined },
]
