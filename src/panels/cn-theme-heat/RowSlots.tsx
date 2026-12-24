// SPDX-License-Identifier: AGPL-3.0-only
import type { ThemeTrend } from '@katanaview/market/cn-theme-trend'
import { useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { verdictTone } from './cn-theme-heat-model'

// 行首记号与行尾 5 日迷你走势（#3145）。KatanaUI 的 ThemeHeatMatrix（锁定提交 0a7c496）没有行首 / 行尾插槽，
// 这里不改件，把两样东西用 portal 挂进件画的每一行（.k-theme-heat-row[data-theme]）：行是 CSS grid，
// cn-theme-heat.css 给行加一列在最前（记号，order: -1）、一列在最后（走势，order: 99），件以后在行里插格子也不会把它们挤到中间。
// 行跟着件按 key 搬家（换序），portal 的内容随行一起走，位移过渡（use-row-flip.ts）也就一起动。该搬回 KatanaUI：件加 lead / trail 插槽，见 PR 正文。

/** 走势画布：72 × 18（评审：30px 宽看不出形状，要 64–80px），四边留 3 让末点的圆（半径 3）不被切。 */
const W = 72
const H = 18
const PAD = 3

/** 迷你走势：只数按这一行自己的最大值缩放（看走向；大小看格子的浓淡），没取到的天断开，末点按判定着色。 */
export function Sparkline({ trend }: { trend: ThemeTrend }) {
  const max = Math.max(1, ...trend.cells.map((cell) => cell ?? 0))
  const n = trend.cells.length
  const x = (i: number) => PAD + (i * (W - PAD * 2)) / Math.max(1, n - 1)
  const y = (v: number) => H - PAD - (v / max) * (H - PAD * 2)
  // 取到的天依次连起来：相邻两天是实线，中间隔着没取到的天是虚线（那一天没有点，不当 0）。只取到一天画一个小点。
  const present = trend.cells.flatMap((cell, i) => (cell === null ? [] : [{ i, v: cell }]))
  const links = present.slice(1).map((to, k) => ({ from: present[k]!, to }))
  const last = trend.cells[n - 1] ?? null
  return (
    <svg className="kc-cth-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      {links.map(({ from, to }) => (
        <line
          key={from.i}
          className={to.i - from.i > 1 ? 'kc-cth-spark-gap' : undefined}
          x1={x(from.i)}
          y1={y(from.v)}
          x2={x(to.i)}
          y2={y(to.v)}
        />
      ))}
      {present.length === 1 && (
        <circle className="kc-cth-spark-lone" cx={x(present[0]!.i)} cy={y(present[0]!.v)} r={1} />
      )}
      {last !== null && (
        <circle className="kc-cth-spark-end" data-tone={verdictTone(trend.verdict)} cx={x(n - 1)} cy={y(last)} r={3} />
      )}
    </svg>
  )
}

/** 行首记号：升温 ▲、退潮 ▼、新晋「新」、持平一条短横、判不了空着。读屏名写在行尾的走势上（整句），这里不重复。 */
export function VerdictMark({ trend }: { trend: ThemeTrend }) {
  const { t } = useLingui()
  const glyph = { rising: '▲', fading: '▼', new: t`新`, flat: '–', unknown: '' }[trend.verdict]
  return (
    <span
      className="kc-cth-mark"
      data-verdict={trend.verdict}
      data-tone={verdictTone(trend.verdict)}
      aria-hidden="true"
    >
      {glyph}
    </span>
  )
}

/** 件画出来的行（题材名 → 行元素）与表头行；每次渲染后对一遍，没变不触发重渲染。 */
export function useMatrixRows(plot: HTMLElement | null) {
  const [rows, setRows] = useState<{ head: HTMLElement | null; byTheme: ReadonlyMap<string, HTMLElement> }>({
    head: null,
    byTheme: new Map(),
  })
  // 不写依赖：件每次重画都可能换掉行元素（加行、删行），每次渲染后都对一遍；没变时 setRows 返回原对象，不再渲染，不会连环更新。
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- 见上
  useLayoutEffect(() => {
    const byTheme = new Map(
      [...(plot?.querySelectorAll<HTMLElement>('.k-theme-heat-row[data-theme]') ?? [])].map(
        (row) => [row.dataset.theme ?? '', row] as const,
      ),
    )
    const head = plot?.querySelector<HTMLElement>('.k-theme-heat-row.is-head') ?? null
    // oxlint-disable-next-line react/set-state-in-effect -- 行元素是件画的 DOM（外部系统），只能在它提交之后读
    setRows((prev) =>
      prev.head === head &&
      prev.byTheme.size === byTheme.size &&
      [...byTheme].every(([key, row]) => prev.byTheme.get(key) === row)
        ? prev
        : { head, byTheme },
    )
  })
  return rows
}

/** 把记号与走势挂进每一行，表头挂一格「5 日」与一格空的记号位。 */
export function RowSlots({
  plot,
  trends,
  sparkLabel,
}: {
  plot: HTMLElement | null
  trends: readonly ThemeTrend[]
  sparkLabel: (trend: ThemeTrend) => string
}) {
  const { t } = useLingui()
  const { head, byTheme } = useMatrixRows(plot)
  return (
    <>
      {head &&
        createPortal(
          <>
            <span className="kc-cth-mark-head" aria-hidden="true" />
            <span className="kc-cth-trail-head" role="columnheader">
              {t`5 日`}
            </span>
          </>,
          head,
          'head',
        )}
      {trends.map((trend) => {
        const row = byTheme.get(trend.theme)
        if (!row) return null
        return createPortal(
          <>
            <VerdictMark trend={trend} />
            <span className="kc-cth-trail" role="gridcell" aria-label={sparkLabel(trend)}>
              <Sparkline trend={trend} />
              <span className="kc-cth-trail-count" data-tone={verdictTone(trend.verdict)} aria-hidden="true">
                {trend.today ?? ''}
              </span>
            </span>
          </>,
          row,
          trend.theme,
        )
      })}
    </>
  )
}
