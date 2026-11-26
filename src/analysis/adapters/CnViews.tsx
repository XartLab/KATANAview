// SPDX-License-Identifier: AGPL-3.0-only
import {
  LimitUpTimeline,
  MarketPulse,
  SentimentGauge,
  ThemeCards,
  type MarketPulseProps,
  type SentimentStats,
  type ThemeCardData,
  type TimelineItem,
} from '@katana-ui/react/cn'
import type { DistributionTone } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'
import type { BadgeTone } from '../table-rows'
import { cnLabelsFor } from './cn-labels'

// A 股件的画法（#2194）：KatanaUI 的 A 股件包（MarketPulse、ThemeCards、LimitUpTimeline、SentimentGauge）。目录的 schema 与取数在 cn-catalog.tsx，
// 这里只管把取到的值交给件、把文案按界面语言传进去，并给题材卡成员与涨停时间线的小卡加悬停小卡（件自己没有，见 HoverLayer）。

const TONE: Record<BadgeTone, DistributionTone> = { neutral: 'muted', up: 'up', down: 'down', warn: 'accent' }

export type PulseBucket = { label: string; count: number | null; tone: BadgeTone }

/** 市场全景条：五个大数、小字读数与涨跌分布柱（件里没有的档写「—」不画柱）。 */
export function PulseView({
  counts,
  readings,
  buckets,
  basis,
  reason,
}: {
  counts: MarketPulseProps['counts']
  readings: MarketPulseProps['readings']
  buckets?: readonly PulseBucket[]
  basis?: ReactNode
  /** 分布取不到的原因。 */
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).pulse
  const counted = buckets?.some((bucket) => bucket.count !== null && bucket.count > 0) ?? false
  return (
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
                label: bucket.label,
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
}

/** 情绪温度：分数、口径一句话（调用方写，如「规则评分 · 未历史校准」）与今昨对比（给了才画）。 */
export function SentimentView({
  score,
  reason,
  basis,
  today,
  yesterday,
}: {
  score: number | null
  reason?: string
  basis?: ReactNode
  today?: SentimentStats
  yesterday?: SentimentStats
}) {
  const { i18n } = useLingui()
  return (
    <SentimentGauge
      score={score}
      reason={reason}
      basis={basis}
      today={today}
      yesterday={yesterday}
      labels={cnLabelsFor(i18n.locale).sentiment}
    />
  )
}

/** 悬停小卡的内容：标题一行，下面一列「名字 → 值」。 */
export type HoverInfo = { title: string; lines: readonly (readonly [label: string, value: string])[] }

/**
 * 悬停小卡（#2194，学 OpenBB Workspace 的 hoverCard 渲染（#2194 的补充评论引它的 widgets.json 文档，2026-11-21 读），只学「悬停一格出一张小卡」的做法，没抄代码）：
 * 钉住的 KatanaUI 的题材卡成员行与涨停时间线的个股小卡都没有悬停能力，也不开口子，所以在适配层做最小的一份：
 * 指针停在带 data-code 的小卡（题材卡成员行 theme-member、时间线个股卡 timeline-card）上 400ms，或键盘焦点进了它，就在它下面出一张小卡。
 * 小卡是补充，主要信息在页面里另有一份；不放要操作的东西（触屏没有悬停）。升到带悬停的 KatanaUI 件后删掉这一层。
 * 400ms 是照 KatanaUI 悬停卡「别急着弹」的思路取的短一点的值（它默认 700ms，radix-ui 1.8.1 的默认值，2026-11-26 读 primitives/hover-card.tsx 的注释），没有实测。
 */
const HOVER_DELAY_MS = 400
const SELECTOR = '[data-slot="theme-member"][data-code], [data-slot="timeline-card"][data-code]'

export function HoverLayer({
  cards,
  children,
}: {
  /** 代码 → 小卡内容；没有的代码不出小卡。 */
  cards: ReadonlyMap<string, HoverInfo>
  children: ReactNode
}) {
  const [open, setOpen] = useState<{ code: string; left: number; top: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => clear, [])
  const show = (target: EventTarget | null) => {
    const element = (target as Element | null)?.closest?.(SELECTOR) as HTMLElement | null
    const code = element?.dataset.code
    clear()
    if (!element || !code || !cards.has(code)) return
    timer.current = setTimeout(() => {
      const box = element.getBoundingClientRect()
      setOpen({ code, left: box.left, top: box.bottom + 4 })
    }, HOVER_DELAY_MS)
  }
  const hide = () => {
    clear()
    setOpen(null)
  }
  const info = open ? cards.get(open.code) : undefined
  return (
    <div
      className="kc-an-hover-root"
      onPointerOver={(event) => show(event.target)}
      onPointerOut={hide}
      onFocus={(event) => show(event.target)}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          hide()
        }
      }}
    >
      {children}
      {open && info
        ? createPortal(
            <div
              className="kc-an-hovercard"
              role="tooltip"
              style={{ left: Math.max(8, Math.min(open.left, window.innerWidth - 288)), top: open.top }}
            >
              <b className="kc-an-hovercard-title">{info.title}</b>
              <dl>
                {info.lines.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

/** 题材卡：每张卡一个题材（名称、涨停家数、最高板、催化、成员）；点成员联动到这只票。 */
export function ThemeCardsView({
  themes,
  cards,
  onSelect,
  reason,
}: {
  themes: readonly ThemeCardData[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).themeCard
  if (themes.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.noMembers}</p>
  return (
    <HoverLayer cards={cards}>
      <ThemeCards
        themes={themes}
        labels={labels}
        onSelectMember={onSelect ? (member) => onSelect(member.code) : undefined}
      />
    </HoverLayer>
  )
}

/** 涨停时间线：按封板分钟聚合的蛇形时刻轴；点个股小卡联动到这只票。 */
export function TimelineView({
  items,
  cards,
  onSelect,
  reason,
}: {
  items: readonly TimelineItem[]
  cards: ReadonlyMap<string, HoverInfo>
  onSelect?: (code: string) => void
  reason?: string | Problem | null
}) {
  const { i18n } = useLingui()
  const labels = cnLabelsFor(i18n.locale).timeline
  if (items.length === 0)
    return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : labels.empty}</p>
  return (
    <HoverLayer cards={cards}>
      <LimitUpTimeline items={items} labels={labels} onSelect={onSelect ? (item) => onSelect(item.code) : undefined} />
    </HoverLayer>
  )
}
