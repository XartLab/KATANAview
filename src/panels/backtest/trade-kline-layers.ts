// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveHost, PrimitiveScope } from '@katanaview/chart'

// 交易 K 线弹层（#2852）图上的两层，只走图表包的可画层（packages/chart/docs/architecture/boundaries.md「往图上加东西只走可画层」）：
// - 底层（K 线下面）：持有区间整段底色（进场那根到出场那根，整格高；赚了淡涨色、亏了淡跌色，跟「红涨绿跌」设置走），
//   A 股 T+1 买入当天不能卖的那几根在区间顶上压一道细条、写「T+1」。
// - 成交价线：进场价、出场价两条，只画在持有区间里（不横贯整张图，免得跟区间外的 K 线混），价格轴上各一个标签。
//   也放在底层（底色之上、K 线与序列标记之下）：放在 K 线上面那层时，持有只有一两根的交易里虚线正好横穿箭头旁的「买 / 卖」字
//   （重接 #2853 第 1 轮截图看到的），压在下面字就清楚，K 线也不被线切开。
// 买卖箭头与被约束挡下的卖出用图表包的序列标记（setSeriesMarkers），不在这里画。

export type TradeKlineMarks = {
  /** 序号都是图上这段 K 线（弹层那一窗）里的。 */
  entry: number
  exit: number
  entryPrice: number
  /** 没平的是 null（只画进场价线，画到最后一根）。 */
  exitPrice: number | null
  profit: boolean
  t1: { from: number; to: number } | null
  texts: { t1: string; entry: string; exit: string }
}

export type TradeKlineColors = {
  up: string
  down: string
  /** 进场、出场两条线（多单进场是买：涨色；出场是卖：跌色）。 */
  entry: string
  exit: string
  muted: string
  background: string
}

/** 持有区间底色的不透明度：起步 0.10，三轮截图看过（PR 里记了），比 K 线的实体淡得多、又能一眼看出区间。 */
export const BAND_ALPHA = 0.1
/** 成交价虚线的不透明度：起步 0.6，重接 #2853 第 2 轮截图看过（满色时穿过「买 / 卖」字），待定。 */
const LINE_ALPHA = 0.6
/** T+1 细条的高度（CSS 像素）。 */
const T1_BAR = 3

/** 把 #rrggbb / rgb() / 任意 CSS 色压到 alpha：画布直接认 color-mix 的不多，这里用 globalAlpha。 */
function fillWithAlpha(ctx: CanvasRenderingContext2D, color: string, alpha: number, draw: () => void) {
  const previous = ctx.globalAlpha
  ctx.globalAlpha = alpha
  ctx.fillStyle = color
  draw()
  ctx.globalAlpha = previous
}

/** 第 index 根柱子左右两边（设备像素）。 */
const edges = (scope: PrimitiveScope, from: number, to: number) => {
  const half = (scope.barSpacing * scope.dpr) / 2
  return { left: Math.round(scope.column(from) - half), right: Math.round(scope.column(to) + half) }
}

export type TradeKlineLayers = {
  band: ChartPrimitive
  lines: ChartPrimitive
  set(next: TradeKlineMarks, colors: TradeKlineColors): void
}

export function tradeKlineLayers(): TradeKlineLayers {
  let marks: TradeKlineMarks | null = null
  let colors: TradeKlineColors | null = null
  const hosts = new Set<PrimitiveHost>()
  const attach = (host: PrimitiveHost) => hosts.add(host)
  const band: ChartPrimitive = {
    layer: 'bottom',
    attached: attach,
    detached: () => hosts.clear(),
    draw(scope) {
      if (!marks || !colors) return
      const { ctx, dpr, height } = scope
      const { left, right } = edges(scope, marks.entry, marks.exit)
      fillWithAlpha(ctx, marks.profit ? colors.up : colors.down, BAND_ALPHA, () =>
        ctx.fillRect(left, 0, Math.max(1, right - left), Math.ceil(height * dpr)),
      )
      if (!marks.t1) return
      const t1 = edges(scope, marks.t1.from, marks.t1.to)
      fillWithAlpha(ctx, colors.muted, 0.9, () =>
        ctx.fillRect(t1.left, 0, Math.max(1, t1.right - t1.left), Math.round(T1_BAR * dpr)),
      )
      // 字写在细条下面；放不下（窄于字宽）时写在细条右边，不压到别的根上就不写。
      ctx.font = `${10 * dpr}px ${scope.options.font.replace(/^.*?px\s*/, '')}`
      ctx.textBaseline = 'top'
      ctx.fillStyle = colors.muted
      const width = ctx.measureText(marks.texts.t1).width
      // 细条左边出了图（持有到回测结束的长单，进场那根在可见区左边）时字从图的左边起写，不截掉头一个字。
      const x = Math.max(t1.left, 0) + 2 * dpr
      const room = scope.width * dpr - x
      if (room > width + 2 * dpr) ctx.fillText(marks.texts.t1, x, (T1_BAR + 2) * dpr)
    },
  }
  const lines: ChartPrimitive = {
    layer: 'bottom',
    attached: attach,
    detached: () => hosts.clear(),
    draw(scope) {
      if (!marks || !colors) return
      const { ctx, dpr } = scope
      const { left, right } = edges(scope, marks.entry, marks.exit)
      const segment = (price: number, color: string) => {
        const y = Math.round(scope.y(price) * dpr) + 0.5
        ctx.strokeStyle = color
        // 线压淡一点（LINE_ALPHA）：持有只有一两根时箭头旁的「买 / 卖」字常正好落在成交价上，字没有描边，满色的虚线会从笔画缝里透出来。
        ctx.globalAlpha = LINE_ALPHA
        ctx.lineWidth = Math.max(1, Math.round(dpr))
        ctx.setLineDash([4 * dpr, 3 * dpr])
        ctx.beginPath()
        ctx.moveTo(left, y)
        ctx.lineTo(right, y)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }
      segment(marks.entryPrice, colors.entry)
      if (marks.exitPrice !== null) segment(marks.exitPrice, colors.exit)
    },
    axisLabels(scope): readonly PrimitiveAxisLabel[] {
      if (!marks || !colors) return []
      const labels: PrimitiveAxisLabel[] = [
        {
          price: marks.entryPrice,
          text: scope.format(marks.entryPrice),
          background: colors.entry,
          title: marks.texts.entry,
        },
      ]
      if (marks.exitPrice !== null)
        labels.push({
          price: marks.exitPrice,
          text: scope.format(marks.exitPrice),
          background: colors.exit,
          title: marks.texts.exit,
        })
      return labels
    },
  }
  return {
    band,
    lines,
    set(next, nextColors) {
      marks = next
      colors = nextColors
      for (const host of hosts) host.requestUpdate()
    },
  }
}
