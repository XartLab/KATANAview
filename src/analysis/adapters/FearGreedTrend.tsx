// SPDX-License-Identifier: AGPL-3.0-only
import { FEAR_GREED_BANDS, FEAR_GREED_FULL_SAMPLE, type FearGreedDay } from '@katanaview/market/cn-fear-greed'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

// 恐贪读数的逐日走势（#2679）：一天一个点，从早到晚；背后是五档底带（恐慌偏跌色、贪婪偏涨色，跟全局的涨跌配色走）；档名不写在图里（会压住线的末端），图例在上面的五档条。
// 没读数的日子断开，不连过去；校准样本不足的日子画虚线（读数能算，但历史不够一年，别当成跟别的日子一样可比）。
// 十字线跟指针或方向键走，旁边一张小卡写那天的读数与各成分的分位；点一下（或回车）翻到那一天。
// 按像素画（ResizeObserver 量宽），字不会被拉伸。应搬去 KatanaUI（「带档位底带与十字线的读数走势」），PR 正文列着。

/** 最小高（像素），对得上 analysis.css 的 .kc-an-fg-trend。 */
const MIN_HEIGHT = 168
/** 上下留白与右侧刻度宽（像素）：刻度字是 caption 字号（11px），三位数约 18px，加 6px 间隔。 */
const PAD_TOP = 6
const PAD_BOTTOM = 18
const AXIS = 24
/** 小卡宽（像素），对得上 analysis.css 的 .kc-an-fg-tip。 */
const TIP_WIDTH = 248

/** 量容器的宽高：宽格里走势占右边一整列，高跟着格子走（CSS 给最小高）。 */
function useSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: Math.round(entry?.contentRect.width ?? 0),
        height: Math.round(entry?.contentRect.height ?? 0),
      }),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

/** 连续有读数的一段一条线；样本是否充足变了也断开另起一段（虚实分开画）。 */
function segments(series: readonly FearGreedDay[], x: (at: number) => number, y: (score: number) => number) {
  const out: { points: string; thin: boolean }[] = []
  let run: string[] = []
  let thin = false
  const flush = () => {
    if (run.length > 0) out.push({ points: run.join(' '), thin })
    run = []
  }
  series.forEach((day, at) => {
    if (day.score === null) return flush()
    const isThin = (day.sample ?? 0) < FEAR_GREED_FULL_SAMPLE
    const point = `${x(at).toFixed(1)},${y(day.score).toFixed(1)}`
    if (run.length > 0 && isThin !== thin) {
      // 接缝处两段共用一个点，线不断。
      const last = run.at(-1)!
      flush()
      run = [last]
    }
    thin = isThin
    run.push(point)
  })
  flush()
  return out
}

export function FearGreedTrend({
  series,
  onPick,
  tip,
}: {
  series: readonly FearGreedDay[]
  onPick?: (date: string) => void
  /** 小卡的内容：那一天的读数与成分（由调用方写，跟拆解同一套字）。 */
  tip: (day: FearGreedDay) => ReactNode
}) {
  const { t } = useLingui()
  const [ref, { width, height: measured }] = useSize()
  const height = Math.max(MIN_HEIGHT, measured)
  const [hover, setHover] = useState<number | null>(null)
  const count = series.length
  const plotW = Math.max(0, width - AXIS)
  const x = (at: number) => (count <= 1 ? plotW / 2 : (at / (count - 1)) * plotW)
  const y = (score: number) => PAD_TOP + (1 - score / 100) * (height - PAD_TOP - PAD_BOTTOM)
  const indexAt = (clientX: number, element: Element) => {
    const left = element.getBoundingClientRect().left
    if (count === 0 || plotW === 0) return null
    return Math.max(0, Math.min(count - 1, Math.round(((clientX - left) / plotW) * (count - 1))))
  }
  const move = (event: PointerEvent<SVGSVGElement>) => setHover(indexAt(event.clientX, event.currentTarget))
  const pick = (at: number | null) => {
    if (at === null || !onPick) return
    const day = series[at]
    if (day) onPick(day.date)
  }
  const key = (event: KeyboardEvent<SVGSVGElement>) => {
    const from = hover ?? count - 1
    if (event.key === 'ArrowLeft') setHover(Math.max(0, from - 1))
    else if (event.key === 'ArrowRight') setHover(Math.min(count - 1, from + 1))
    else if (event.key === 'Home') setHover(0)
    else if (event.key === 'End') setHover(count - 1)
    else if (event.key === 'Enter' || event.key === ' ') pick(from)
    else if (event.key === 'Escape') setHover(null)
    else return
    event.preventDefault()
  }

  const edges = [0, ...FEAR_GREED_BANDS, 100]
  // 走势开头一长段没有读数（存档还没攒到）时，在空白处写从哪天起有读数，不让人以为是图没画出来。
  const firstAt = series.findIndex((day) => day.score !== null)
  const leadGap = firstAt > count * 0.15 ? firstAt : 0
  // 中间缺读数的几段（不插值、线照样断开）：画淡虚线框、底部写「缺 n 日」，让人看出是缺数不是图坏了（#2683 评审）。
  const gaps: { from: number; to: number }[] = []
  for (let at = Math.max(firstAt, 0) + 1; firstAt >= 0 && at < count; at++) {
    if (series[at]!.score !== null) continue
    const from = at
    while (at + 1 < count && series[at + 1]!.score === null) at++
    gaps.push({ from, to: at })
  }
  const step = count > 1 ? plotW / (count - 1) : plotW
  // 「缺 n 日」写在框的正下方；靠近两边时贴着框外侧写，不被图边裁掉（字约 40px 宽）。
  const gapLabel = (left: number, right: number) => {
    const middle = (left + right) / 2
    if (middle > plotW - 24) return { x: left - 4, textAnchor: 'end' as const }
    if (middle < 24) return { x: right + 4, textAnchor: 'start' as const }
    return { x: middle, textAnchor: 'middle' as const }
  }
  const hovered = hover === null ? undefined : series[hover]
  const last = series.at(-1)
  const ticks = count > 0 ? [0, Math.floor((count - 1) / 2), count - 1] : []
  const tipLeft = hover === null ? 0 : x(hover) + 12 + TIP_WIDTH > plotW ? x(hover) - 12 - TIP_WIDTH : x(hover) + 12
  return (
    <div className="kc-an-fg-trend" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          data-hover={hover === null ? undefined : 'true'}
          role="img"
          tabIndex={0}
          aria-label={t`恐贪读数逐日走势，${count} 个交易日；方向键移动，回车翻到那一天`}
          onPointerMove={move}
          onPointerLeave={() => setHover(null)}
          onClick={(event) => pick(indexAt(event.clientX, event.currentTarget))}
          onKeyDown={key}
          onBlur={() => setHover(null)}
        >
          {edges.slice(0, -1).map((low, band) => (
            <rect
              key={low}
              data-band={band}
              className="kc-an-fg-band"
              x={0}
              y={y(edges[band + 1]!)}
              width={plotW}
              height={y(low) - y(edges[band + 1]!)}
            />
          ))}
          {FEAR_GREED_BANDS.map((edge) => (
            <g key={edge} className={edge === 20 || edge === 80 ? 'kc-an-fg-grid is-edge' : 'kc-an-fg-grid'}>
              <line x1={0} x2={plotW} y1={y(edge)} y2={y(edge)} />
              <text x={plotW + 4} y={y(edge) + 4}>
                {edge}
              </text>
            </g>
          ))}
          {leadGap > 0 && (
            <text className="kc-an-fg-lead" x={x(leadGap) / 2} y={y(50) - 8} textAnchor="middle">
              {t`${series[leadGap]!.date.slice(5)} 以前没有读数`}
            </text>
          )}
          <line className="kc-an-fg-mid" x1={0} x2={plotW} y1={y(50)} y2={y(50)} />
          {gaps.map(({ from, to }) => {
            const left = Math.max(0, x(from) - step / 2)
            const right = Math.min(plotW, x(to) + step / 2)
            const days = to - from + 1
            return (
              <g key={from} className="kc-an-fg-gap">
                <rect x={left} y={PAD_TOP} width={Math.max(4, right - left)} height={height - PAD_TOP - PAD_BOTTOM} />
                <text {...gapLabel(left, right)} y={height - PAD_BOTTOM - 4}>
                  {t`缺 ${days} 日`}
                </text>
              </g>
            )
          })}
          {segments(series, x, y).map((segment) => (
            <polyline
              key={segment.points}
              className={segment.thin ? 'kc-an-fg-line is-thin' : 'kc-an-fg-line'}
              points={segment.points}
            />
          ))}
          {ticks.map((at, index) => (
            <text
              key={at}
              className="kc-an-fg-x"
              x={x(at)}
              y={height - 4}
              textAnchor={index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}
            >
              {series[at]!.date.slice(5)}
            </text>
          ))}
          {last?.score !== null && last !== undefined && (
            // 今天这一点：外面一圈描边加读数，前一天缺数时它不会像一个画坏的孤点。
            <g className="kc-an-fg-today" data-band={last.band}>
              <circle className="kc-an-fg-ring" cx={x(count - 1)} cy={y(last.score)} r={6.5} />
              <circle className="kc-an-fg-dot" cx={x(count - 1)} cy={y(last.score)} r={3.5} />
              <text x={x(count - 1) - 10} y={y(last.score) + 4} textAnchor="end">
                {Math.round(last.score)}
              </text>
            </g>
          )}
          {hovered && hover !== null && (
            <g className="kc-an-fg-cross">
              <line x1={x(hover)} x2={x(hover)} y1={PAD_TOP} y2={height - PAD_BOTTOM} />
              {hovered.score !== null && <circle data-band={hovered.band} cx={x(hover)} cy={y(hovered.score)} r={4} />}
            </g>
          )}
        </svg>
      )}
      {hovered && hover !== null && (
        <div className="kc-an-fg-tip" style={{ left: tipLeft }} role="status">
          {tip(hovered)}
        </div>
      )}
    </div>
  )
}
