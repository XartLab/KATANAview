// SPDX-License-Identifier: AGPL-3.0-only
// 可画层（照 lightweight-charts 的 series / pane primitive，只参考设计不抄代码）：往图上加东西的唯一入口。
// 内置的极值标注、最高最低、动量箭头、脉冲，以后的绘图工具、委托 / 持仓线、告警线、订单流叠加都走这里，引擎里不再硬写。
//
// 叠放层：bottom 在 K 线下面（网格之上）；normal 在 K 线、指标与现价线之上；top 画在上层画布，跟十字线一起重画，
// 适合跟着鼠标或一直在动的东西。坐标：画布已平移到所在窗格左上角并裁剪在窗格内，单位是设备像素；
// scope.x / y 给的是 CSS 像素，画的时候乘 dpr。

import type { Bar, ChartOptions, MarkInfo } from '../model/types'

export type PrimitiveLayer = 'bottom' | 'normal' | 'top'

export type PrimitiveScope = {
  ctx: CanvasRenderingContext2D
  dpr: number
  /** 窗格宽高（CSS 像素）。 */
  width: number
  height: number
  /** 图上的 K 线（平均 K 时是换算后的），以及可见的整根序号范围。 */
  bars: readonly Bar[]
  visible: { from: number; to: number }
  barSpacing: number
  options: ChartOptions
  precision: number
  /** 动画时钟（毫秒，单调递增）。 */
  now: number
  /** 逻辑序号 → x、价格 → y（CSS 像素，窗格内），以及反过来。 */
  x(logical: number): number
  y(price: number): number
  logicalAt(x: number): number
  priceAt(y: number): number
  /** 第 index 根影线中线所在的设备像素坐标：要跟 K 线对齐的点、线用它。 */
  column(index: number): number
  /** 这格价格轴的数字格式。 */
  format(value: number): string
  /**
   * 主图上叠加的指标（均线、布林带的上中下轨、VWAP 等线、阶梯、圆点）在第 index 根的价格值，隐藏的指标和空值（NaN、null）不算；
   * 副图里的指标不在内（这一格不是主图时是空）。绘图的磁吸「吸附到指标」用它。
   */
  overlayValues(index: number): number[]
  /** 宿主的图例盖在这一格上的矩形（窗格内的 CSS 像素，左上角与右下角）；没有盖到这一格是 null。标注别压在它上面。 */
  legend: { left: number; top: number; right: number; bottom: number } | null
  /**
   * 引擎自己的按钮（导航按钮组、回到最新）此刻盖在这一格上的矩形（窗格内的 CSS 像素）；没有盖到这一格的不在里面。
   * 它们是 DOM、在画布上面：悬停牌这类临时的东西别压在下面（primitives/hover-tip.ts）。
   */
  covers: readonly { left: number; top: number; right: number; bottom: number }[]
  /** 本帧同层先画的文字占用的区域，窗格内 CSS 像素。 */
  labels?: { left: number; top: number; right: number; bottom: number }[]
  /**
   * 主图上指标的形状标注（StudyMarks.shapes）这一帧摆在哪：外框是窗格内的 CSS 像素。只有主图这一格有值，别的格是空数组；
   * 命中测试与悬停提示（primitives/study-mark-hits.ts）用它，指标自己的画法仍在 render/study-marks.ts。
   */
  studyShapes(): readonly StudyShapeBox[]
}

/** 一个形状标注的外框与它带的悬停说明（见 MarkShape.id、tooltip、value）。 */
export type StudyShapeBox = {
  /** 标注的编号：`${指标 id}:${标注 id}`；指标没给标注 id 的不进来。 */
  id: string
  index: number
  box: { left: number; top: number; right: number; bottom: number }
  tooltip?: string
  value?: number
}

/** 价格轴标签：跟现价、指标标签一起让位；title 写在价格前面、往左伸进图里（如「最高」「委托」）。color 省略时按底色取对比色。 */
export type PrimitiveAxisLabel = {
  price: number
  text: string
  background: string
  color?: string
  title?: string
  /** 标题段伸进绘图区时回告它的矩形（窗格内 CSS 像素），让挤在一起的提醒线等也能直接从标题块点击或拖动。 */
  onPlaced?: (box: { left: number; right: number; top: number; bottom: number } | null) => void
}

/**
 * 拖动（照 TradingView 委托线、告警线的拖动改价）：在命中的地方按下再挪，引擎不再平移图表，而是把指针的位置交给它。
 * x、y 是窗格内的 CSS 像素。挪过才算拖动：松手时没挪过算单击，不调 end。Esc 或指针被打断调 cancel。
 */
export type PrimitiveDrag = { move(x: number, y: number): void; end(): void; cancel(): void }

/** 命中测试的结果：id 会出现在单击 / 双击事件的 hovered 里；cursor 是悬停时的鼠标样式；给了 drag 就能拖。 */
export type PrimitiveHit = {
  id: string
  cursor?: string
  drag?: PrimitiveDrag
  /** 同层重叠时，穿过按钮的线让给按钮。其他命中保留原先的叠放顺序。 */
  part?: 'line' | 'button'
}

const LAYERS = ['top', 'normal', 'bottom'] as const

/** 从上往下，层内从最后挂上的开始找。坐标相对当前窗格。 */
export function hitPrimitives(
  primitives: readonly ChartPrimitive[],
  pane: string,
  x: number,
  y: number,
): PrimitiveHit | null {
  for (const layer of LAYERS) {
    let line: PrimitiveHit | null = null
    for (let k = primitives.length - 1; k >= 0; k--) {
      const primitive = primitives[k]
      if (!primitive.hitTest || (primitive.layer ?? 'normal') !== layer || (primitive.pane ?? 'main') !== pane) continue
      const hit = primitive.hitTest(x, y)
      if (!hit) continue
      if (hit.part === 'line') line ??= hit
      else return hit.part === 'button' ? hit : (line ?? hit)
    }
    if (line) return line
  }
  return null
}

export type PrimitiveHost = {
  /** 状态变了，请引擎重画（下一帧）。 */
  requestUpdate(): void
}

export interface ChartPrimitive {
  /** 画在哪一格（窗格 id），默认主图；'all' 是每一格（时段分隔线这种贯穿整张图的）。 */
  readonly pane?: string
  /** 叠放层，默认 normal。 */
  readonly layer?: PrimitiveLayer
  draw?(scope: PrimitiveScope): void
  axisLabels?(scope: PrimitiveScope): readonly PrimitiveAxisLabel[]
  /** 标记在可见区间高、低价外需要的 CSS 像素，价格轴倒置时跟随价格方向。 */
  autoscaleMargins?(bars: readonly Bar[], from: number, to: number): { above: number; below: number } | null
  /** 自动缩放时要包进来的价格范围（第 from 到 to 根可见时）；不参与就返回 null。 */
  autoscale?(from: number, to: number): { low: number; high: number } | null
  /** 命中的东西的说明（悬停提示、右键挂告警用）：id 是 hitTest 给的；不认识这个 id 是 null。 */
  describeHit?(id: string): MarkInfo | null
  /** 命中测试，x、y 是窗格内的 CSS 像素。 */
  hitTest?(x: number, y: number): PrimitiveHit | null
  /** 画完一帧后问：还在动吗？在动引擎就续下一帧（top 层只重画上层画布）。 */
  animating?(now: number): boolean
  /** 鼠标悬停的命中变了（id 是 hitTest 给的；移开或离开图表是 null）。只在变的时候调；x、y 是窗格内的 CSS 像素，离开时没有。 */
  hoverChanged?(id: string | null): void
  /** 十字线此刻不穿过的地方（窗格内 CSS 像素），如悬停、拖着的委托药丸（照 TradingView：指针在委托上时十字线让开）。 */
  crosshairGaps?(): readonly { left: number; top: number; right: number; bottom: number }[]
  attached?(host: PrimitiveHost): void
  detached?(): void
}
