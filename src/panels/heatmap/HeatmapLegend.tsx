// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { useLingui } from '@lingui/react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { heatGradient, legendAmount, legendBottom, sampleRadii } from './heatmap-legend'
import { MIN_BUBBLE_RADIUS, type HeatmapSource, type HeatmapLegend as LegendReadings } from './heatmap-view'

// 热力图的图例：盖在画布左下角的一层 DOM（不画进画布，文字可选、读屏读得到）。信息是主体，图例只占紧凑的三行（2D；3D 没有盘口条，两行）：
// 挂单流动性（背景色：色条 + 两端的量）、当前盘口深度（右侧红绿横条）、主动成交气泡（买卖色样 + 中位与最大两个圆样）。
// 解释性的话（归一口径、面积与量的关系、最小可画、3D 高度）都在各行的悬停提示里，不常驻。
// 数字都来自画法本身（画家回报的 status.legend），色条是当前色板，色板、截断百分位、气泡大小的设置变了，它跟着变。点标题收成一行。
// 放在成交量条与 CVD 条的上面（画着哪条就让开哪条）；3D 共用这套映射，色条一样。
// 数据源是成交量场（#2819）时：色条那一行是成交量，另一行说明 POC 与价值区的线，最后一行常驻写明「由 K 线估算，不是逐笔，不分主动买卖」。

type Props = {
  source: HeatmapSource
  palette: string
  /** 设置里的截断百分位（Cut-off Lower / Upper %）。 */
  lowerCutoff: number
  upperCutoff: number
  /** 各层开着没有：关着的那一层图例里也不写。 */
  heatmap: boolean
  depth: boolean
  bubbles: boolean
  /** 底部的成交量条、CVD 条开着没有（2D 的图例放在它们上面）。 */
  volume: boolean
  cvd: boolean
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
  const field = props.source === 'volumeField'
  if (!field && !props.heatmap && !showDepth && !props.bubbles) return null
  return (
    <div
      className="kc-heatmap-legend"
      role="group"
      aria-label={t`热力图图例`}
      data-folded={folded}
      data-mode={mode}
      style={three ? undefined : { bottom: legendBottom(props.volume, props.cvd) }}
    >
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
          {props.heatmap && <HeatRow {...props} unit={unit} />}
          {showDepth && (
            <div
              className="kc-heatmap-legend-row"
              role="group"
              aria-label={t`当前盘口深度`}
              title={t({
                message: '当前盘口深度：右侧横条是此刻各价位的挂单量，条长按可见价位里最大的一档归一。',
                context: 'tooltip',
              })}
            >
              <span className="kc-heatmap-legend-key" data-tone="bid">
                <i aria-hidden="true" />
                {t`买挂单`}
              </span>
              <span className="kc-heatmap-legend-key" data-tone="ask">
                <i aria-hidden="true" />
                {t`卖挂单`}
              </span>
            </div>
          )}
          {props.bubbles && <BubbleRow {...props} unit={unit} />}
          {field && (
            <div
              className="kc-heatmap-legend-row"
              role="group"
              aria-label={t`剖面`}
              title={t({
                message:
                  '滚动剖面：最近若干根（设置里的「剖面根数」）逐格相加。POC 是量最大的那一格；价值区从 POC 起往上下并入量大的格，直到占总量的「价值区比例」。线随每一根走，价格轴上标的是最新一根的。',
                context: 'tooltip',
              })}
            >
              <span className="kc-heatmap-legend-key" data-tone="poc">
                <i aria-hidden="true" />
                {t`POC`}
              </span>
              <span className="kc-heatmap-legend-key" data-tone="value">
                <i aria-hidden="true" />
                {t`价值区`}
              </span>
            </div>
          )}
          {field && <div className="kc-heatmap-legend-note">{t`由 K 线估算，不是逐笔，不分主动买卖`}</div>}
        </>
      )}
    </div>
  )
}

function HeatRow({ source, palette, lowerCutoff, upperCutoff, legend, unit, mode }: Props) {
  const heat = legend?.heat ?? null
  const lower = lowerCutoff
  const upper = upperCutoff
  const field = source === 'volumeField'
  const note = field
    ? t({
        message: `成交量场：每列是一根 K 线，它的成交量按实体与影线（影线按「影线权重」）摊到各价位格子上，由 K 线估算，不是逐笔、不分主动买卖。按可见格子的第 ${lower}–${upper} 百分位归一，低于左端不画，高于右端取最热色。`,
        context: 'tooltip',
      })
    : t({
        message: `挂单流动性（历史）：每格是该价位那一刻的挂单量。按可见格子的第 ${lower}–${upper} 百分位归一，低于左端不画，高于右端取最热色。`,
        context: 'tooltip',
      })
  const height = t({
    message: '3D 的高度是同一个量，跟色条同刻度、按平方抬起，低于左端的贴地。',
    context: 'tooltip',
  })
  return (
    <div
      className="kc-heatmap-legend-row"
      role="group"
      aria-label={field ? t`成交量场（估算）` : t`挂单流动性（历史）`}
      title={mode === '3d' ? `${note}\n${height}` : note}
    >
      <span>{field ? t`成交量` : t`挂单`}</span>
      <span>{legendAmount(heat?.lower, null)}</span>
      <div className="kc-heatmap-legend-bar" style={{ background: heatGradient(palette) }} aria-hidden="true" />
      <span>{legendAmount(heat?.upper, unit)}</span>
    </div>
  )
}

function BubbleRow({ bubbleCalc, legend, unit }: Props) {
  const bubbles = legend?.bubbles ?? null
  const radii = bubbles ? sampleRadii(bubbles) : null
  const minimum = legendAmount(bubbles?.minimum, unit)
  const radius = MIN_BUBBLE_RADIUS
  const calc =
    bubbleCalc === 'delta'
      ? t({ message: '成交气泡：大小是聚合窗内的买卖差（Delta），面积跟量成正比。', context: 'tooltip' })
      : t({ message: '成交气泡：大小是聚合窗内的成交量，面积跟量成正比。', context: 'tooltip' })
  const floor = bubbles
    ? t({ message: `半径不到 ${radius} 像素（约小于 ${minimum}）的不画。`, context: 'tooltip' })
    : t({ message: `半径不到 ${radius} 像素的不画。`, context: 'tooltip' })
  const samples = t({
    message: '右边两个圆：小的是画出来的气泡里的中位数，大的是最大的一个，按同一比例缩小。',
    context: 'tooltip',
  })
  return (
    <div
      className="kc-heatmap-legend-row"
      role="group"
      aria-label={t`主动成交气泡`}
      title={`${calc}${floor}\n${samples}`}
    >
      <span className="kc-heatmap-legend-key" data-tone="buy">
        <i aria-hidden="true" />
        {t`主动买`}
      </span>
      <span className="kc-heatmap-legend-key" data-tone="sell">
        <i aria-hidden="true" />
        {t`主动卖`}
      </span>
      {bubbles && radii ? (
        <>
          <span className="kc-heatmap-legend-sample">
            <i aria-hidden="true" style={{ width: radii.median * 2, height: radii.median * 2 }} />
            {legendAmount(bubbles.median.amount, null)}
          </span>
          <span className="kc-heatmap-legend-sample">
            <i aria-hidden="true" style={{ width: radii.large * 2, height: radii.large * 2 }} />
            {legendAmount(bubbles.large.amount, null)}
          </span>
        </>
      ) : (
        <span>{t`可见区没有气泡`}</span>
      )}
    </div>
  )
}
