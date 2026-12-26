// SPDX-License-Identifier: AGPL-3.0-only
import { MarketPulse, readCnValue, type MarketPulseProps } from '@katana-ui/react/cn'
import type { DistributionTone } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import type { Problem } from '../../i18n/problem'
import { StaleNote } from '../../ui/StaleNote'
import type { Stale } from '../format'
import { ReasonText } from '../../ui/ReasonText'
import type { BadgeTone } from '../table-rows'
import { binLabel } from './bin-label'
import { cnLabelsFor } from './cn-labels'
import { PulseLack, type PulseLackReadings } from './PulseLack'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（MarketPulse）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

const TONE: Record<BadgeTone, DistributionTone> = { neutral: 'muted', up: 'up', down: 'down', warn: 'accent' }

export type PulseBucket = { label: string; count: number | null; tone: BadgeTone }

/** 只要数，不要原因。 */
const plain = (readings: MarketPulseProps['readings']): PulseLackReadings =>
  Object.fromEntries(Object.entries(readings ?? {}).map(([key, value]) => [key, readCnValue(value).value]))

/** 市场全景条：五个大数、小字读数与涨跌分布柱（件里没有的档写「—」不画柱）。 */
export function PulseView({
  counts,
  readings,
  buckets,
  basis,
  asOf,
  reason,
  stale,
  dense = false,
  sealRate,
}: {
  counts: MarketPulseProps['counts']
  readings: MarketPulseProps['readings']
  buckets?: readonly PulseBucket[]
  basis?: ReactNode
  /** 数据时间（「数据时间 2026-09-30 15:00:00」）：写在全景条下面一行，格子再窄也看得见；读数里的「+n」收起来的地方不放它。 */
  asOf?: string
  /** 分布取不到的原因。 */
  reason?: string | Problem | null
  /** 有数取自停住的表（决策记录 0037）：件照最后一次的数画，下面写停在什么时候、为什么。 */
  stale?: Stale
  /** 整屏看板的报头：涨跌家数取不到时让位给取得到的数（PulseLack.tsx）。 */
  dense?: boolean
  /** 封板率（小数），只在上面那种情形写。 */
  sealRate?: number | null
}) {
  const { i18n } = useLingui()
  if (dense && reason && Object.values(counts).every((count) => readCnValue(count).value === null))
    return <PulseLack reason={reason} readings={{ ...plain(readings), sealRate }} />
  const labels = cnLabelsFor(i18n.locale).pulse
  const counted = buckets?.some((bucket) => bucket.count !== null && bucket.count > 0) ?? false
  const pulse = (
    <MarketPulse
      counts={counts}
      readings={readings}
      basis={basis}
      labels={labels}
      distribution={
        buckets
          ? {
              bins: (counted ? buckets : []).map((bucket, i) => ({
                key: `${i}`,
                label: binLabel(bucket.label),
                count: bucket.count,
                tone: TONE[bucket.tone],
              })),
              totals: labels.distributionTotals,
              empty: reason ? <ReasonText reason={reason} /> : '—',
            }
          : undefined
      }
    />
  )
  if (!asOf && !stale) return pulse
  return (
    <>
      {pulse}
      {stale && <StaleNote className="is-inline kc-an-pulse-stale" at={stale.at} reason={stale.reason} />}
      {asOf && <small className="kc-an-pulse-asof">{asOf}</small>}
    </>
  )
}
