// SPDX-License-Identifier: AGPL-3.0-only
import { MarketPulse, type MarketPulseProps } from '@katana-ui/react/cn'
import type { DistributionTone } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import { cnAmountText } from '../format'
import type { BadgeTone } from '../table-rows'
import { binLabel } from './bin-label'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（MarketPulse）。目录的 schema 与取数在 cn-catalog.tsx，这里只管把取到的值交给件、把文案按界面语言传进去。

const TONE: Record<BadgeTone, DistributionTone> = { neutral: 'muted', up: 'up', down: 'down', warn: 'accent' }

export type PulseBucket = { label: string; count: number | null; tone: BadgeTone }

/**
 * 两市成交额与预测成交两个读数改写成自适应的亿 / 万亿（#2739 评审：同屏「11,000.00亿」与预测成交卡的「1.10万亿」单位不一致）。
 * KatanaUI 的 MarketPulse 自己用 formatCnAmount 写读数，最大只到亿、也不收格式参数（format.ts 的 cnAmountText 注释），改不到件里，
 * 所以在这里渲染后改那两格的文字节点（只改 nodeValue，React 下次更新同一个节点时照常覆盖、这里再改回）；件内部重渲染由 MutationObserver 接住。
 * 只碰这两个键；收进「+n」浮层里的副本不改（浮层在件外的门户里）。KatanaUI 的金额补上万亿档后删掉这一层（应搬到 KatanaUI）。
 */
const ADAPTIVE_KEYS = ['turnover', 'turnoverForecast'] as const

const amountOf = (value: unknown): number | null => {
  const raw = typeof value === 'object' && value !== null ? (value as { value?: unknown }).value : value
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function useAdaptiveAmounts(readings: MarketPulseProps['readings']) {
  const root = useRef<HTMLSpanElement>(null)
  const turnover = amountOf(readings?.turnover)
  const forecast = amountOf(readings?.turnoverForecast)
  useLayoutEffect(() => {
    // 哨兵挂在全景条旁边（不包一层：board.css 用子选择器找 .k-pulse），找的范围是它的父元素。
    const node = root.current?.parentElement
    if (!node) return
    const values: Record<(typeof ADAPTIVE_KEYS)[number], number | null> = { turnover, turnoverForecast: forecast }
    const patch = () => {
      for (const key of ADAPTIVE_KEYS) {
        const amount = values[key]
        const text = node.querySelector(`[data-slot="pulse-reading"][data-key="${key}"] > b`)?.firstChild
        if (amount === null || !text || text.nodeType !== Node.TEXT_NODE) continue
        const want = cnAmountText(amount)
        if (text.nodeValue !== want) text.nodeValue = want
      }
    }
    patch()
    const observer = new MutationObserver(patch)
    observer.observe(node, { subtree: true, characterData: true, childList: true })
    return () => observer.disconnect()
  }, [turnover, forecast])
  return root
}

/** 市场全景条：五个大数、小字读数与涨跌分布柱（件里没有的档写「—」不画柱）。 */
export function PulseView({
  counts,
  readings,
  buckets,
  basis,
  asOf,
  reason,
}: {
  counts: MarketPulseProps['counts']
  readings: MarketPulseProps['readings']
  buckets?: readonly PulseBucket[]
  basis?: ReactNode
  /** 数据时间（「数据时间 2026-09-30 15:00:00」）：写在全景条下面一行，格子再窄也看得见；读数里的「+n」收起来的地方不放它。 */
  asOf?: string
  /** 分布取不到的原因。 */
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).pulse
  const root = useAdaptiveAmounts(readings)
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
  return (
    <>
      <span ref={root} hidden />
      {pulse}
      {asOf && <small className="kc-an-pulse-asof">{asOf}</small>}
    </>
  )
}
