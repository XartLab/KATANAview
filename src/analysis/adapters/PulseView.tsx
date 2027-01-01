// SPDX-License-Identifier: AGPL-3.0-only
import { useEmphasis } from '@katana-ui/react'
import { MarketPulse, readCnValue, type MarketPulseProps } from '@katana-ui/react/cn'
import type { DistributionTone } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { ArrowDownToLine, ArrowUpToLine, type LucideIcon, Unlink } from 'lucide-react'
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

/** 名字前加图标。件的文案类型只写了 string，画的时候是原样当节点放进去的（涨停、跌停、炸板三处都不拿它拼字符串）。 */
const marked = (Icon: LucideIcon, text: string) =>
  (
    <span className="kc-marked">
      <Icon size={13} aria-hidden="true" />
      {text}
    </span>
  ) as unknown as string

export type PulseBucket = { label: string; count: number | null; tone: BadgeTone }

/** 只要数，不要原因。 */
const plain = (readings: MarketPulseProps['readings']): PulseLackReadings =>
  Object.fromEntries(Object.entries(readings ?? {}).map(([key, value]) => [key, readCnValue(value).value]))

/** 市场全景条：五个大数、小字读数与涨跌分布柱（件里没有的档写「—」不画柱）。 */
/** 报头格里分布柱的柱区高（px，含柱顶家数）；非报头照件的默认 52。 */
const HERO_DIST_HEIGHT = 36

export function PulseView({
  counts,
  readings,
  buckets,
  basis,
  asOf,
  reason,
  lack,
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
  /** 分布没画出来时写在那里的话：还在读、没有数据，或同一条原因。 */
  lack?: string | Problem | null
  /** 有数取自停住的表（决策记录 0037）：件照最后一次的数画，下面写停在什么时候、为什么。 */
  stale?: Stale
  /** 整屏看板的报头：涨跌家数取不到时让位给取得到的数（PulseLack.tsx）。 */
  dense?: boolean
  /** 封板率（小数），只在上面那种情形写。 */
  sealRate?: number | null
}) {
  const { i18n, t } = useLingui()
  // 报头格（hero）只有三行网格高（约 90px）：分布柱用默认的 52px 高（连柱顶家数与错开的第二行共 68px，再加档名两行 26px）会被格子上下裁掉，
  // 最高那根柱顶的家数和柱下区间档名的第二行都看不全；改用 36px 高，加上档名 26px 一共 82px，格子里放得下（标题与合计在 board.css 里收起）。
  const hero = useEmphasis() === 'hero'
  if (dense && reason && Object.values(counts).every((count) => readCnValue(count).value === null))
    return <PulseLack reason={reason} readings={{ ...plain(readings), sealRate }} />
  const plainLabels = cnLabelsFor(i18n.locale).pulse
  const labels = {
    ...plainLabels,
    counts: {
      ...plainLabels.counts,
      limitUp: marked(ArrowUpToLine, plainLabels.counts.limitUp),
      limitDown: marked(ArrowDownToLine, plainLabels.counts.limitDown),
    },
    readings: { ...plainLabels.readings, broken: marked(Unlink, plainLabels.readings.broken) },
  }
  const counted = buckets?.some((bucket) => bucket.count !== null && bucket.count > 0) ?? false
  const pulse = (
    <MarketPulse
      counts={counts}
      readings={readings}
      basis={basis}
      labels={labels}
      distHeight={hero ? HERO_DIST_HEIGHT : undefined}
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
              empty: lack ? <ReasonText reason={lack} /> : t`没有数据`,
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
