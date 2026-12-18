// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { formatDateTime } from '../../time/format'
import type { DataColumn } from '../kit/DataTable'
import { AccountBadge } from './AccountBadge'
import { CancelOrderButton } from './CancelOrderButton'
import { TraceOrderButton } from './TraceOrderButton'
import { triggerName } from '../kit/trigger-names'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import {
  DASH,
  ORDER_STATE_NAMES,
  ORDER_TYPE_NAMES,
  SIDE_NAMES,
  instrumentCode,
  orderPriceText,
  orderQtyText,
  type OrderTableRow,
} from './ledger-view'

// 订单表的列。ATAS X 8.0.15 Tables › Orders，2026-10-11 实测（#232）：State（图标 + Done / Canceled，已结束的行整行变灰）、Account、
// Instrument、Direction（Buy Limit）、Time、Price（"3262.8 / 0" 限价 / 触发价）、Volume、Comment、Action（Cancel 链接）。
// 来源列（#1697）：QMT 客户端或 QMT 内策略下的单没有我们的委托备注，对账时记成外部单，这里写「外部下单」，备注是对方的策略名。
// 撤单经执行客户端发给网关（决策记录 0006、#407），账户不能下单时灰着。发出后没收到交易所回话的委托状态写「待核实」。

export const orderColumnSpecs: ColumnSpec[] = [
  { id: 'state', label: msg`状态`, width: 100, fixed: true },
  { id: 'account', label: msg`账户`, width: 130 },
  { id: 'instrument', label: msg`品种`, width: 150 },
  { id: 'direction', label: msg`方向`, width: 110 },
  { id: 'time', label: msg`时间`, width: 160 },
  { id: 'price', label: msg`价格（限价 / 触发价）`, width: 170, align: 'right' },
  { id: 'trigger', label: msg`触发价类型`, width: 100, visible: false },
  { id: 'qty', label: msg`数量`, width: 110, align: 'right' },
  { id: 'comment', label: msg`备注`, width: 160 },
  { id: 'source', label: msg`来源`, width: 110 },
  { id: 'action', label: msg`操作`, width: 120 },
]

export const orderFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: 'time:desc', maxLength: 40 },
]

export const orderColumns: DataColumn<OrderTableRow>[] = [
  {
    id: 'state',
    text: (row) => (row.unverified ? t`待核实` : i18n._(ORDER_STATE_NAMES[row.state])),
    title: (row) =>
      row.unverified
        ? t({
            message: '发出后没收到交易所回话，不会自动重发；重连后自动核对',
            context: 'tooltip',
          })
        : undefined,
    render: (row) => (
      <>
        <span className={`kc-dt-dot is-${row.unverified ? 'unverified' : row.state}`} aria-hidden="true" />
        {row.unverified ? t`待核实` : i18n._(ORDER_STATE_NAMES[row.state])}
      </>
    ),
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
    text: (row) => `${i18n._(SIDE_NAMES[row.side])}${i18n._(ORDER_TYPE_NAMES[row.type])}`,
    tone: (row) => (row.ended ? undefined : row.side === 'buy' ? 'up' : 'down'),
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
  { id: 'qty', kind: 'number', text: (row) => orderQtyText(row), sort: (row) => row.qty },
  { id: 'comment', text: (row) => row.comment || DASH, title: (row) => row.comment || undefined },
  {
    id: 'source',
    text: (row) => (row.by === 'external' ? t`外部下单` : DASH),
    // 按这一列排序时外部单先按来源、再按策略名（备注里放着对方的策略名）聚在一起。
    sort: (row) => (row.by === 'external' ? `0 ${row.comment}` : '1'),
    title: (row) =>
      row.by === 'external'
        ? t({ message: '不是 KATANA 下的：交易所账户里别处下的单（备注是对方的策略名）', context: 'tooltip' })
        : undefined,
  },
  {
    id: 'action',
    text: (row) => (row.ended ? '' : t`撤单`),
    render: (row) => (
      <>
        <TraceOrderButton row={row} />
        {row.ended ? null : <CancelOrderButton row={row} />}
      </>
    ),
  },
]
