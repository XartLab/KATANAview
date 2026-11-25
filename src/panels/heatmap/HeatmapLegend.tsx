// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { heatGradient, legendAmount, sampleRadii } from './heatmap-legend'
import { MIN_BUBBLE_RADIUS, type HeatmapLegend as LegendReadings } from './heatmap-view'

// 热力图的图例：盖在画布左下角的一层 DOM（不画进画布，文字可选、读屏读得到）。三段，各说清画面上的一种东西：
// 历史挂单流动性（背景色）、当前盘口深度（右侧红绿横条）、主动成交气泡。数字都来自画法本身（画家回报的 status.legend），
// 色条是当前色板，色板、截断百分位、气泡大小的设置变了，它跟着变。点标题收成一行。
// 3D 共用这套映射：色条一样，另有一行说高度是什么。

type Props = {
  palette: string
  /** 设置里的截断百分位（Cut-off Lower / Upper %）。 */
  lowerCutoff: number
  upperCutoff: number
  /** 各层开着没有：关着的那一层图例里也不写。 */
  heatmap: boolean
  depth: boolean
  bubbles: boolean
  /** 气泡大小按什么算（设置里的「大小按」）。 */
  bubbleCalc: 'volume' | 'delta'
  mode: '2d' | '3d'
  legend: LegendReadings | null
  /** 量的单位（基础币）；不知道是 null，只写数。 */
  unit: string | null
  folded: boolean
  onFold: () => void
  onHide: () => void
}

export function HeatmapLegend(props: Props) {
  useLingui()
  const { unit, folded, mode } = props
  const three = mode === '3d'
  // 3D 不画盘口条（当前盘口是地形最右边的一道墙，颜色与高度跟别处一样）。
  const showDepth = props.depth && !three
  if (!props.heatmap && !showDepth && !props.bubbles) return null
  return (
    <div className="kc-heatmap-legend" role="group" aria-label={t`热力图图例`} data-folded={folded} data-mode={mode}>
      <div className="kc-heatmap-legend-head">
        <button
          type="button"
          className="kc-heatmap-legend-title"
          aria-expanded={!folded}
          onClick={props.onFold}
          title={
            folded ? t({ message: '展开图例', context: 'tooltip' }) : t({ message: '收起图例', context: 'tooltip' })
          }
        >
          {folded ? <ChevronRight aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          <span>{t`图例`}</span>
        </button>
        <button type="button" className="kc-heatmap-legend-close" aria-label={t`隐藏图例`} onClick={props.onHide}>
          <X aria-hidden="true" />
        </button>
      </div>
      {!folded && (
        <>
          {props.heatmap && <HeatSection {...props} unit={unit} />}
          {showDepth && (
            <section className="kc-heatmap-legend-block" aria-label={t`当前盘口深度`}>
              <h4>{t`当前盘口深度`}</h4>
              <div className="kc-heatmap-legend-keys">
                <span className="kc-heatmap-legend-key" data-tone="bid">
                  <i aria-hidden="true" />
                  {t`买挂单`}
                </span>
                <span className="kc-heatmap-legend-key" data-tone="ask">
                  <i aria-hidden="true" />
                  {t`卖挂单`}
                </span>
              </div>
              <p>{t`右侧横条是此刻各价位的挂单量，条长按可见价位里最大的一档归一。`}</p>
            </section>
          )}
          {props.bubbles && <BubbleSection {...props} unit={unit} />}
        </>
      )}
    </div>
  )
}

function HeatSection({ palette, lowerCutoff, upperCutoff, legend, unit, mode }: Props) {
  const heat = legend?.heat ?? null
  const lower = lowerCutoff
  const upper = upperCutoff
  return (
    <section className="kc-heatmap-legend-block" aria-label={t`挂单流动性（历史）`}>
      <h4>{t`挂单流动性（历史）`}</h4>
      <div className="kc-heatmap-legend-bar" style={{ background: heatGradient(palette) }} aria-hidden="true" />
      <div className="kc-heatmap-legend-scale">
        <span>{legendAmount(heat?.lower, null)}</span>
        <span>{legendAmount(heat?.upper, unit)}</span>
      </div>
      <p>{t`每格是该价位那一刻的挂单量。按可见格子的第 ${lower}–${upper} 百分位归一：低于左端不画，高于右端取最热色。`}</p>
      {mode === '3d' && <p>{t`3D 的高度是同一个量，跟色条同刻度、按平方抬起，低于左端的贴地。`}</p>}
    </section>
  )
}

function BubbleSection({ bubbleCalc, legend, unit }: Props) {
  const bubbles = legend?.bubbles ?? null
  const radii = bubbles ? sampleRadii(bubbles) : null
  const median = legendAmount(bubbles?.median.amount, unit)
  const large = legendAmount(bubbles?.large.amount, unit)
  const minimum = legendAmount(bubbles?.minimum, unit)
  const radius = MIN_BUBBLE_RADIUS
  return (
    <section className="kc-heatmap-legend-block" aria-label={t`主动成交气泡`}>
      <h4>{t`主动成交气泡`}</h4>
      <div className="kc-heatmap-legend-keys">
        <span className="kc-heatmap-legend-key" data-tone="buy">
          <i aria-hidden="true" />
          {t`主动买`}
        </span>
        <span className="kc-heatmap-legend-key" data-tone="sell">
          <i aria-hidden="true" />
          {t`主动卖`}
        </span>
      </div>
      <div className="kc-heatmap-legend-samples">
        {bubbles && radii ? (
          <>
            <span className="kc-heatmap-legend-sample">
              <i aria-hidden="true" style={{ width: radii.median * 2, height: radii.median * 2 }} />
              {t`中位 ${median}`}
            </span>
            <span className="kc-heatmap-legend-sample">
              <i aria-hidden="true" style={{ width: radii.large * 2, height: radii.large * 2 }} />
              {t`最大 ${large}`}
            </span>
          </>
        ) : (
          <span>{t`可见区没有气泡`}</span>
        )}
      </div>
      <p>
        {bubbleCalc === 'delta'
          ? t`大小是聚合窗内的买卖差（Delta），面积跟量成正比；`
          : t`大小是聚合窗内的成交量，面积跟量成正比；`}
        {bubbles ? t`半径不到 ${radius} 像素（约小于 ${minimum}）的不画。` : t`半径不到 ${radius} 像素的不画。`}
      </p>
    </section>
  )
}
