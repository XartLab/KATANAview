// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import type { PathPoint } from '../bull-history-model'

// 历史牛股的走势小图（#2990）：一只票的前复权收盘，启动到见顶那一段铺一条淡底、线换成涨色加粗，启动点画空心圈、见顶点画实心圈，
// 涨停的日子在线上打一个涨色小点；存档缺日（段号变了）处断开，不连线。没有坐标轴：两头的日期与价写在图下与圈旁。
// 颜色只用 token（涨色 --pnl-up 跟全局的红涨绿跌 / 绿涨红跌走）；宽度量容器（ResizeObserver），高固定 120px，所以圈与字不随宽窄变形。
// KatanaUI 的 Sparkline 只有一个注解点（annotation），画不了区间底色与多处打点，所以先放在应用里（PR 写进「应搬到 KatanaUI 的件」）。

/** 没量到宽度时（服务端渲染）的宽；高固定。依据：详情栏 280px 减内距约 270，取整 280；高 120 在 1600×900 的「选股分析」格里放得下图与下面的读数（2026-12-22 截图核对）。 */
const DEFAULT_W = 280
const H = 120
const PAD = { left: 6, right: 6, top: 18, bottom: 18 }

export type BullPathChartProps = {
  points: readonly PathPoint[]
  /** 启动、见顶在 points 里的下标。 */
  start: number
  top: number
  /** 读屏名：谁、从哪天到哪天、涨了多少。 */
  label: string
  /** 圈旁的两个字（启、顶）。 */
  startText: string
  topText: string
}

export function BullPathChart({ points, start, top, label, startText, topText }: BullPathChartProps) {
  const box = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState<number | null>(null)
  useEffect(() => {
    const element = box.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setMeasured(Math.round(entry?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const W = measured && measured > 40 ? measured : DEFAULT_W
  if (points.length < 2) return null
  const closes = points.map((point) => point.close)
  const low = Math.min(...closes)
  const high = Math.max(...closes)
  const span = high - low || high || 1
  const x = (index: number) => PAD.left + (index / (points.length - 1)) * (W - PAD.left - PAD.right)
  const y = (value: number) => PAD.top + (1 - (value - low) / span) * (H - PAD.top - PAD.bottom)
  // 按段拆成几条折线：段号变了就另起一条。
  const lines: { from: number; to: number }[] = []
  points.forEach((point, index) => {
    const last = lines.at(-1)
    if (last && points[last.to]!.segment === point.segment) last.to = index
    else lines.push({ from: index, to: index })
  })
  const path = (from: number, to: number) =>
    points
      .slice(from, to + 1)
      .map((point, k) => `${k === 0 ? 'M' : 'L'}${x(from + k).toFixed(1)},${y(point.close).toFixed(1)}`)
      .join(' ')
  const runFrom = x(start)
  const runTo = x(top)
  const startY = y(points[start]!.close)
  const topY = y(points[top]!.close)
  // 圈旁的字放在圈的上方；启动点在低处、见顶在高处，字分别靠下、靠上，不出画布。
  const startLabelY = Math.min(H - 4, startY + 14)
  const topLabelY = Math.max(10, topY - 7)
  return (
    <div className="kc-bull-chart-fit" ref={box}>
      <svg
        className="kc-bull-chart"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        data-testid="bull-chart"
      >
        <rect className="kc-bull-chart-band" x={runFrom} y={0} width={Math.max(1, runTo - runFrom)} height={H} />
        {lines.map((line) => (
          <path key={`base-${line.from}`} className="kc-bull-chart-line" d={path(line.from, line.to)} />
        ))}
        <path className="kc-bull-chart-run" d={path(start, top)} />
        {points.map((point, index) =>
          point.limitUp ? (
            <circle
              key={`up-${point.date}`}
              className="kc-bull-chart-limit"
              data-limit-up={point.date}
              cx={x(index)}
              cy={y(point.close)}
              r={2.2}
            />
          ) : null,
        )}
        <circle className="kc-bull-chart-start" data-marker="start" cx={runFrom} cy={startY} r={3.6} />
        <circle className="kc-bull-chart-top" data-marker="top" cx={runTo} cy={topY} r={3.6} />
        <text className="kc-bull-chart-tag" x={runFrom} y={startLabelY} textAnchor="middle">
          {startText}
        </text>
        <text className="kc-bull-chart-tag is-top" x={runTo} y={topLabelY} textAnchor="middle">
          {topText}
        </text>
      </svg>
    </div>
  )
}
