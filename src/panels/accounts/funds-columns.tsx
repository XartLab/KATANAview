// SPDX-License-Identifier: AGPL-3.0-only
import { formatMoneyAmount, type Dec } from '@katanaview/ledger'
import { msg, t } from '@lingui/core/macro'
import { providerName } from '../../connections/connect/connection'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec } from '../kit/types'
import type { AccountFunds, FundsRow, Headroom, LocalVenue } from '../ledger-tables/funds'

// 资金表的列。Talos 的 Balances 是交易所、折合、可用折合三列；多出来的原币数量、占比、保证金余量写在它们旁边。

/** 画表用的行：合计用的币、有没有点开、数字停在几点的字都由调用方填好，列是模块级常量。 */
export type FundsTableRow = FundsRow & { currency: string; expanded: boolean; stoppedText: string | null }

export const fundsColumnSpecs: ColumnSpec[] = [
  { id: 'place', label: msg`交易所 · 账户 · 币种`, width: 220, fixed: true },
  { id: 'value', label: msg`折合`, width: 170, align: 'right' },
  { id: 'available', label: msg`可用折合`, width: 170, align: 'right' },
  { id: 'share', label: msg`占比`, width: 130, align: 'right' },
  { id: 'headroom', label: msg`保证金余量`, width: 120, align: 'right' },
  { id: 'nativeEquity', label: msg`原币权益`, width: 160, align: 'right' },
  { id: 'nativeAvailable', label: msg`原币可用`, width: 160, align: 'right' },
]

export const placeName = (venue: string): string => {
  const local: Record<LocalVenue, string> = { paper: t`本机模拟盘`, replay: t`本机回放`, manual: t`手工记账` }
  return local[venue as LocalVenue] ?? providerName(venue)
}

export const whyText = (why: NonNullable<FundsRow['why']>): string =>
  ({
    reading: t`还在读`,
    noPrice: t`有仓位没有行情`,
    noFunds: t`没记过资金`,
    notReported: t`还没报过权益`,
  })[why]

export const headroomText = (headroom: Headroom): string => {
  switch (headroom.state) {
    case 'ratio':
      return `${(headroom.value * 100).toFixed(1)}%`
    case 'reached':
      return t`已到强平线`
    case 'idle':
      return t`没有合约仓位`
    case 'cash':
      return t`不用保证金`
    case 'unknown':
      return t`没报`
  }
}

/** 导出里最后一列：这一行的数字为什么不全、停在哪。 */
export const lineNote = (row: AccountFunds, stopped: string | null): string =>
  [
    row.equity.why && whyText(row.equity.why),
    stopped,
    row.equity.amount && row.value === null ? t`没有汇率，没折合` : null,
    row.headroom.state === 'unknown'
      ? t`没报保证金率`
      : ['ratio', 'reached'].includes(row.headroom.state)
        ? null
        : headroomText(row.headroom),
  ]
    .filter((part) => part)
    .join(t`；`)

const nameOf = (row: FundsTableRow): string =>
  row.kind === 'total' ? t`合计` : row.kind === 'venue' ? placeName(row.name) : row.name

const money = (value: Dec | null, currency: string): string =>
  value === null ? '—' : `${formatMoneyAmount(value.toFixed(), currency).replace('-', '−')} ${currency}`
const native = (value: Dec | null, currency: string): string =>
  value === null ? '—' : `${formatMoneyAmount(value.toFixed(), currency).replace('-', '−')} ${currency}`
const minus = (value: Dec | null | undefined) => (value?.lt(0) ? ('down' as const) : undefined)

const amount = (id: 'value' | 'available'): DataColumn<FundsTableRow> => ({
  id,
  kind: 'number',
  text: (row) => (id === 'value' && row.why ? whyText(row.why) : money(row[id], row.currency)),
  tone: (row) => minus(row[id]),
  title: (row) => {
    const gap = id === 'available' && row.availableGap.length > 0 && row.available !== null
    return [gap ? t`不含 ${row.availableGap.join(t`、`)}：没报可用，或没有汇率` : null, row.stoppedText]
      .filter((part) => part)
      .join(t`；`)
  },
  csv: (row) => row[id]?.toFixed() ?? '',
})

export const fundsColumns: DataColumn<FundsTableRow>[] = [
  {
    id: 'place',
    text: nameOf,
    title: (row) => row.stoppedText ?? undefined,
    render: (row) => (
      <>
        {Array.from({ length: row.level }, (_, index) => (
          <span key={index} className="kc-pb-indent" aria-hidden="true" />
        ))}
        <span className="kc-pb-caret" aria-hidden="true">
          {row.kind === 'total' || row.children === 0 ? '' : row.expanded ? '▾' : '▸'}
        </span>
        <span className="kc-dt-name">{nameOf(row)}</span>
        {row.stoppedAt !== null && <span className="kc-pb-tag is-warn">{t`停住`}</span>}
      </>
    ),
  },
  amount('value'),
  amount('available'),
  {
    id: 'share',
    kind: 'number',
    text: (row) => (row.share === null ? '—' : `${(row.share * 100).toFixed(1)}%`),
    render: (row) =>
      row.share === null ? (
        '—'
      ) : (
        <span className="kc-fd-share">
          <i style={{ width: `${Math.max(0, Math.min(1, row.share)) * 100}%` }} aria-hidden="true" />
          {`${(row.share * 100).toFixed(1)}%`}
        </span>
      ),
  },
  {
    id: 'headroom',
    kind: 'number',
    text: (row) => (row.headroom ? headroomText(row.headroom) : ''),
    tone: (row) => (row.headroom?.state === 'reached' ? 'down' : undefined),
    title: (row) =>
      row.headroom === null
        ? undefined
        : row.kind === 'account'
          ? t`押着的钱跌到维持保证金就强平；余量是离那条线还有多少，100% 是没占用`
          : t`取下面最紧的那个账户`,
  },
  {
    id: 'nativeEquity',
    kind: 'number',
    text: (row) =>
      row.native
        ? native(row.native.equity, row.native.currency)
        : row.kind === 'account' && row.children
          ? t`${row.children} 种`
          : '',
    tone: (row) => minus(row.native?.equity),
  },
  {
    id: 'nativeAvailable',
    kind: 'number',
    text: (row) => (row.native ? native(row.native.available, row.native.currency) : ''),
    tone: (row) => minus(row.native?.available),
  },
]
