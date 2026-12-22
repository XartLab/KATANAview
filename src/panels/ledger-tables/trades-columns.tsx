// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { formatPrice, formatQty } from '@katanaview/ledger'
import { formatDate, formatDateTime } from '../../time/format'
import { zoneOffsetLabel } from '../../time/zone'
import type { DataColumn } from '../kit/table/DataTable'
import { AccountBadge } from './AccountBadge'
import { ownerSort, ownerText } from './attribution'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import { DASH, SIDE_NAMES, feeText, instrumentCode, type TradeTableRow } from './ledger-view'

// 交易表的列。ATAS X 8.0.15 Tables › Trades，2026-10-11 实测（#232）：Account、Instrument、Direction（Buy 绿 / Sell 红）、Volume、
// Price、Time（默认按时间倒序，表头箭头）。右键菜单底部灰字显示 Id 与 Exec id（见 ledger-view 的 tradeInfo）。
// 策略（这笔成交的委托是哪个策略实例下的）是我们加的，默认显示；手续费、备注也是我们多加的，默认不显示。

export const tradeColumnSpecs: ColumnSpec[] = [
  { id: 'account', label: msg`账户`, width: 130, fixed: true },
  { id: 'strategy', label: msg`策略`, width: 130 },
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
  {
    id: 'side',
    // 公司行为的送转（#2984）不是买卖：写「送转」，不上涨跌色，悬停是整句
    text: (row) => (row.corp ? t`送转` : i18n._(SIDE_NAMES[row.side])),
    title: (row) => row.corp ?? undefined,
    tone: (row) => (row.corp ? 'muted' : row.side === 'buy' ? 'up' : 'down'),
  },
  { id: 'qty', kind: 'number', text: (row) => formatQty(row.qty, row.places.qty), sort: (row) => row.qty },
  {
    id: 'price',
    kind: 'number',
    text: (row) => (row.corp ? DASH : formatPrice(row.price, row.places.price)),
    sort: (row) => row.price,
  },
  {
    id: 'time',
    kind: 'time',
    // 送转那一笔（#2984）是交易所的除权日零点：写交易所时区的那一天加「除权日」（按显示时区写会落到前一天；带秒与偏移放不下 160px 的列），
    // 悬停是交易所时区的完整时刻与偏移
    text: (row) => (row.corpZone ? t`${formatDate(row.time, row.corpZone)} 除权日` : formatDateTime(row.time)),
    title: (row) =>
      row.corpZone ? `${formatDateTime(row.time, row.corpZone)} ${zoneOffsetLabel(row.corpZone, row.time)}` : undefined,
    sort: (row) => row.time,
  },
  { id: 'fees', text: (row) => feeText(row.fees) },
  { id: 'note', text: (row) => row.note || DASH, title: (row) => row.note || undefined },
]
