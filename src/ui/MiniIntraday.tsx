// SPDX-License-Identifier: AGPL-3.0-only

// 迷你分时线：一条价格折线加一条虚的基准线（昨收），按父级的宽高铺满，线色按涨跌（沿用 KatanaUI 迷你图 .k-spark 的涨绿跌红，跟涨跌配色走）。
// 跟 KatanaUI 的 Sparkline 不同的两点：横轴是固定的一天（线只画到现在，右边留白），纵轴围绕基准对称；这两件事由调用方算好（折线点、基准的纵坐标），
// 这里只画。应搬去 KatanaUI（跟 Sparkline 并排，加 baseline 与固定横轴），搬之前先放在应用适配层（#2236，AGENTS.md「组件库已搬出」）。
export function MiniIntraday({
  line,
  baseline,
  tone,
  width,
  height,
  label,
}: {
  /** SVG polyline 的 points（viewBox 单位）；空串是没有线（只画基准）。 */
  line: string
  /** 基准线的纵坐标（viewBox 单位）。 */
  baseline: number
  tone: 'up' | 'down' | 'flat'
  /** viewBox 的宽高；svg 按父级拉伸。 */
  width: number
  height: number
  /** 读屏名（整句，调用方按界面语言写）。 */
  label: string
}) {
  return (
    <svg
      className={`k-spark kc-mini-intraday is-${tone}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <line className="kc-mini-intraday-base" x1={0} x2={width} y1={baseline} y2={baseline} />
      {line !== '' && <polyline points={line} />}
    </svg>
  )
}
