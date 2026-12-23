// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveHost, PrimitiveScope } from '@katanaview/chart'

// 交易 K 线弹层（#2852）图上的两层，只走图表包的可画层（packages/chart/docs/architecture/boundaries.md「往图上加东西只走可画层」）：
// - 底层（K 线下面）：持有区间整段底色（进场那根到出场那根，整格高；赚了淡涨色、亏了淡跌色，跟「红涨绿跌」设置走），
//   A 股 T+1 买入当天不能卖的那几根在区间顶上压一道细条、写「T+1」。
// - 成交价线：进场价、出场价两条，只画在持有区间里（不横贯整张图，免得跟区间外的 K 线混），价格轴上各一个标签。
//   也放在底层（底色之上、K 线与序列标记之下）：放在 K 线上面那层时，持有只有一两根的交易里虚线正好横穿箭头旁的「买 / 卖」字
//   （重接 #2853 第 1 轮截图看到的），压在下面字就清楚，K 线也不被线切开。
// - 买卖标记（signs，K 线上面那层）：买在最低价下方、卖在最高价上方，离字横向盖到的柱子至少一个字高（placeSigns）；
//   自动缩放时上下各留出放标记的地方，字不落进成交量那一块。成交价线不穿过 K 线：碰到成交价的那几根格子里不画（#3028 评审）。
// 被约束挡下的卖出仍用图表包的序列标记（setSeriesMarkers），不在这里画。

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
  /** 买卖标记（进场、出场各一个，没平的只有进场）；位置由 placeSigns 排。 */
  signs: readonly TradeSign[]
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

/** 买卖标记：箭头加一个字（买 / 卖，涨停日、跌停日另加几个字）。 */
export type TradeSign = {
  id: string
  /** 图上这段 K 线里的序号。 */
  index: number
  /** below：画在 K 线下方、箭头朝上（多单的买）；above：上方、箭头朝下。 */
  side: 'below' | 'above'
  text: string
  tone: 'up' | 'down'
}

/** 箭头的高与宽（CSS 像素），同图表包序列标记的 8px。 */
export const SIGN_ARROW = 8
/** 箭头与字之间（CSS 像素）。 */
const SIGN_TEXT_GAP = 2

export type SignBox = { left: number; right: number; top: number; bottom: number; arrowY: number; textY: number }

export type SignGeometry = {
  bars: readonly { high: number; low: number }[]
  /** 第 i 根的中线（CSS 像素）。 */
  x(index: number): number
  y(price: number): number
  barSpacing: number
  /** 字号（CSS 像素）：标记离柱子至少一个字高。 */
  font: number
}

/**
 * 买卖标记摆在哪（CSS 像素）。#3028 评审：原来用图表包的序列标记，箭头离自己那根的低点（高点）4px、字居中在那一根上，
 * 字比柱距宽（字约 11px、柱距 8px），就压到左右两根上（r3 截图 10-22「买」被旁边那根挡了一半，「卖」贴着 10-23 的实体）。
 * 现在：买（below）在字横向盖到的所有柱子的最低价下方、卖（above）在最高价上方，离那些柱子至少一个字高（geo.font）；
 * 箭头在近柱子一侧、字在外侧。同一边的两个标记横向相交时往外再排一层，同一根上又买又卖的一上一下，不会相交。
 * 返回每个标记的外框（箭头连字）、箭头中心与字中心的 y。
 */
export function placeSigns(signs: readonly (TradeSign & { width: number })[], geo: SignGeometry): SignBox[] {
  const placed: (SignBox & { side: TradeSign['side'] })[] = []
  return signs.map((sign) => {
    const cx = geo.x(sign.index)
    const half = Math.max(sign.width, SIGN_ARROW) / 2
    const down = sign.side === 'below' ? 1 : -1
    // 字横向盖到的柱子：中线离标记中线不到「半个字宽 + 半个柱距」的那几根
    const reach = Math.ceil((half + geo.barSpacing / 2) / geo.barSpacing)
    let edge = down > 0 ? -Infinity : Infinity
    for (let j = Math.max(0, sign.index - reach); j <= Math.min(geo.bars.length - 1, sign.index + reach); j += 1) {
      if (Math.abs(geo.x(j) - cx) >= half + geo.barSpacing / 2) continue
      const bar = geo.bars[j]!
      const y = geo.y(down > 0 ? bar.low : bar.high)
      edge = down > 0 ? Math.max(edge, y) : Math.min(edge, y)
    }
    const extent = SIGN_ARROW + SIGN_TEXT_GAP + geo.font
    let near = edge + down * geo.font
    // 同一边已经摆了、横向相交的：排到它外面
    for (const other of placed) {
      if (other.side !== sign.side || other.right <= cx - half || other.left >= cx + half) continue
      near = down > 0 ? Math.max(near, other.bottom + 2) : Math.min(near, other.top - 2)
    }
    const arrowY = near + (down * SIGN_ARROW) / 2
    const textY = near + down * (SIGN_ARROW + SIGN_TEXT_GAP + geo.font / 2)
    const far = near + down * extent
    const box = {
      left: cx - half,
      right: cx + half,
      top: Math.min(near, far),
      bottom: Math.max(near, far),
      arrowY,
      textY,
    }
    placed.push({ ...box, side: sign.side })
    return box
  })
}

export type TradeKlineLayers = {
  band: ChartPrimitive
  lines: ChartPrimitive
  signs: ChartPrimitive
  set(next: TradeKlineMarks, colors: TradeKlineColors): void
}

/** 这一帧买卖标记的排布（成交价线与标记两层都用：线要让开标记）。 */
function layoutSigns(scope: PrimitiveScope, signs: readonly TradeSign[]) {
  const { ctx, dpr } = scope
  // 字号照图表的字体（如 11px Inter），同 T+1 细条的写法
  const font = Number(/(\d+(?:\.\d+)?)px/.exec(scope.options.font)?.[1] ?? 11)
  ctx.font = `${font * dpr}px ${scope.options.font.replace(/^.*?px\s*/, '')}`
  const measured = signs.map((sign) => ({ ...sign, width: ctx.measureText(sign.text).width / dpr }))
  const boxes = placeSigns(measured, {
    bars: scope.bars,
    x: (index) => scope.x(index),
    y: (price) => scope.y(price),
    barSpacing: scope.barSpacing,
    font,
  })
  return { font, measured, boxes }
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
      const half = (scope.barSpacing * dpr) / 2
      const { boxes } = layoutSigns(scope, marks.signs)
      const segment = (price: number, color: string) => {
        const y = Math.round(scope.y(price) * dpr) + 0.5
        ctx.strokeStyle = color
        ctx.globalAlpha = LINE_ALPHA
        ctx.lineWidth = Math.max(1, Math.round(dpr))
        ctx.setLineDash([4 * dpr, 3 * dpr])
        ctx.beginPath()
        // 不穿过 K 线（#3028 评审）：高低点包住成交价的那几根，整格不画；成交价在价格轴的标签上
        for (let index = marks!.entry; index <= marks!.exit; index += 1) {
          const bar = scope.bars[index]
          if (bar && bar.low <= price && price <= bar.high) continue
          const mid = scope.column(index)
          // 也不穿过买卖标记：线的高度落在标记外框里、横向又相交的那一格不画
          const at = scope.x(index)
          const css = scope.y(price)
          const span = scope.barSpacing / 2
          if (
            boxes.some(
              (box) => box.left < at + span && box.right > at - span && css >= box.top - 2 && css <= box.bottom + 2,
            )
          )
            continue
          ctx.moveTo(Math.max(left, Math.round(mid - half)), y)
          ctx.lineTo(Math.min(right, Math.round(mid + half)), y)
        }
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
  // 上一帧量到的价格区上下各要多少像素放标记、绘图区多高：自动缩放据此把价格范围往外撑（第一帧不撑，画完再请一帧）
  let room: { height: number; below: number; above: number } | null = null
  let shownBars: readonly { high: number; low: number }[] = []
  const barsInView = (from: number, to: number) =>
    shownBars.slice(Math.max(0, Math.floor(from)), Math.max(0, Math.ceil(to) + 1))
  const signs: ChartPrimitive = {
    layer: 'normal',
    attached: attach,
    detached: () => hosts.clear(),
    draw(scope) {
      if (!marks || !colors || marks.signs.length === 0) return
      const { ctx, dpr } = scope
      shownBars = scope.bars
      const { font, measured, boxes } = layoutSigns(scope, marks.signs)
      const need = SIGN_ARROW + 2 + font * 2 + 4
      const next = {
        height: scope.height,
        below: marks.signs.some((sign) => sign.side === 'below') ? need : 0,
        above: marks.signs.some((sign) => sign.side === 'above') ? need : 0,
      }
      if (!room || room.height !== next.height || room.below !== next.below || room.above !== next.above) {
        room = next
        for (const host of hosts) host.requestUpdate()
      }
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      measured.forEach((sign, at) => {
        const box = boxes[at]!
        const color = sign.tone === 'up' ? colors!.up : colors!.down
        const x = scope.x(sign.index) * dpr
        const y = box.arrowY * dpr
        const r = (SIGN_ARROW / 2) * dpr
        const tip = sign.side === 'below' ? -1 : 1
        ctx.fillStyle = color
        ctx.beginPath()
        // 箭头：尖朝柱子（买在下方尖朝上），三角连一根短柱，同图表包序列标记的样子
        ctx.moveTo(x, y + tip * r)
        ctx.lineTo(x + r, y)
        ctx.lineTo(x + r / 2, y)
        ctx.lineTo(x + r / 2, y - tip * r)
        ctx.lineTo(x - r / 2, y - tip * r)
        ctx.lineTo(x - r / 2, y)
        ctx.lineTo(x - r, y)
        ctx.closePath()
        ctx.fill()
        ctx.fillText(sign.text, x, box.textY * dpr)
      })
    },
    autoscale(from, to) {
      if (!marks || !room || marks.signs.length === 0) return null
      let low = Infinity
      let high = -Infinity
      for (const bar of barsInView(from, to)) {
        low = Math.min(low, bar.low)
        high = Math.max(high, bar.high)
      }
      if (!Number.isFinite(low) || high <= low) return null
      // 价格区高 height 像素里，上下各让出 room 像素放标记：按比例把范围撑开（价格轴自己的上下留白另算，这里只会多留）
      const usable = Math.max(room.height - room.below - room.above, room.height / 2)
      const perPixel = (high - low) / usable
      return { low: low - room.below * perPixel, high: high + room.above * perPixel }
    },
  }
  return {
    band,
    lines,
    signs,
    set(next, nextColors) {
      marks = next
      colors = nextColors
      for (const host of hosts) host.requestUpdate()
    },
  }
}
