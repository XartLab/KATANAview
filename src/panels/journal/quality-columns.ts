// SPDX-License-Identifier: AGPL-3.0-only
import { formatPrice, formatQty } from '@katanaview/ledger'
import { msg, t } from '@lingui/core/macro'
import { formatDateTime } from '../../time/format'
import type { DisplayZone } from '../../time/zone'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec } from '../kit/types'
import { instrumentCode } from '../ledger-tables/ledger-view'
import { edgeBps, feeBps, takerShare, type QualityRow } from './quality-model'

export const QUALITY_SORT = 'quality-time:desc'

export const qualityColumnSpecs: ColumnSpec[] = [
  { id: 'quality-instrument', label: msg`品种`, width: 120, fixed: true },
  { id: 'quality-side', label: msg`方向`, width: 60 },
  { id: 'quality-qty', label: msg`数量`, width: 100, align: 'right' },
  { id: 'quality-price', label: msg`成交均价`, width: 110, align: 'right' },
  { id: 'quality-mid', label: msg`比中间价`, width: 100, align: 'right' },
  { id: 'quality-vwap', label: msg`比 VWAP`, width: 100, align: 'right' },
  { id: 'quality-fee', label: msg`实际费率`, width: 90, align: 'right' },
  { id: 'quality-taker', label: msg`吃单占比`, width: 90, align: 'right' },
  { id: 'quality-time', label: msg`时间`, width: 160 },
  { id: 'quality-account', label: msg`账户`, width: 130 },
]

const DASH = '—'
export const bpsText = (value: number | null | undefined) =>
  value == null ? DASH : Math.abs(value) < 0.05 ? '0.0 bp' : `${value > 0 ? '+' : ''}${value.toFixed(1)} bp`
export const rateText = (bps: number | null | undefined) => (bps == null ? DASH : `${(bps / 100).toFixed(3)}%`)
export const shareText = (value: number | null | undefined) => (value == null ? DASH : `${Math.round(value * 100)}%`)
export const edgeTone = (value: number | null | undefined) =>
  value == null || Math.abs(value) < 0.05 ? undefined : value > 0 ? 'up' : 'down'

const basisText = (row: QualityRow) =>
  row.basis === 'last' ? t`最新价` : row.basis === 'mark' ? t`标记价` : t`买一卖一的中间价`

/** vwap：undefined 是还在取，null 是取不到。 */
export const qualityColumns = (
  vwap: (row: QualityRow) => string | null | undefined,
  zone: DisplayZone,
): DataColumn<QualityRow>[] => {
  const edge = (
    id: string,
    bench: (row: QualityRow) => string | null | undefined,
    title: (row: QualityRow) => string,
  ): DataColumn<QualityRow> => ({
    id,
    kind: 'number',
    text: (row) => (bench(row) === undefined ? '…' : bpsText(edgeBps(row, bench(row)))),
    sort: (row) => edgeBps(row, bench(row)) ?? undefined,
    tone: (row) => edgeTone(edgeBps(row, bench(row))),
    title,
  })
  return [
    { id: 'quality-instrument', text: (row) => instrumentCode(row.instrument), title: (row) => row.instrument },
    { id: 'quality-side', text: (row) => (row.side === 'buy' ? t`买` : t`卖`), tone: (row) => row.side },
    { id: 'quality-qty', kind: 'number', text: (row) => formatQty(row.qty, row.places.qty), sort: (row) => row.qty },
    {
      id: 'quality-price',
      kind: 'number',
      text: (row) => formatPrice(row.price, row.places.price),
      sort: (row) => row.price,
    },
    edge(
      'quality-mid',
      (row) => row.mid,
      (row) =>
        row.mid
          ? t`下单那一刻的${basisText(row)} ${formatPrice(row.mid, row.places.price)}。正数是买得更低或卖得更高`
          : t`没记到下单那一刻的价，比不了`,
    ),
    edge('quality-vwap', vwap, (row) => {
      const price = vwap(row)
      return price
        ? t`成交前后 5 分钟的市场均价 ${formatPrice(price, row.places.price)}。正数是买得更低或卖得更高`
        : price === undefined
          ? t`正在取这一段的行情`
          : t`没有这一段的行情，比不了`
    }),
    {
      id: 'quality-fee',
      kind: 'number',
      text: (row) => rateText(feeBps(row)),
      sort: (row) => feeBps(row) ?? undefined,
      title: (row) => (row.fee === null ? t`没记手续费，或不是用计价币付的` : t`手续费 ${row.fee} ${row.quote ?? ''}`),
    },
    {
      id: 'quality-taker',
      kind: 'number',
      text: (row) => shareText(takerShare(row)),
      sort: (row) => takerShare(row) ?? undefined,
      title: (row) => (takerShare(row) === null ? t`来源没写是挂单还是吃单` : ''),
    },
    { id: 'quality-time', text: (row) => formatDateTime(row.time, zone), sort: (row) => row.time },
    { id: 'quality-account', text: (row) => row.account },
  ]
}
