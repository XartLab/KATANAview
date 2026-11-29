// SPDX-License-Identifier: AGPL-3.0-only
// 可画层（照 lightweight-charts 的 series / pane primitive，只参考设计不抄代码）：往图上加东西的唯一入口。
// 内置的极值标注、最高最低、动量箭头、脉冲，以后的绘图工具、委托 / 持仓线、告警线、订单流叠加都走这里，引擎里不再硬写。
//
// 叠放层：bottom 在 K 线下面（网格之上）；normal 在 K 线、指标与现价线之上；top 画在上层画布，跟十字线一起重画，
// 适合跟着鼠标或一直在动的东西。坐标：画布已平移到所在窗格左上角并裁剪在窗格内，单位是设备像素；
// scope.x / y 给的是 CSS 像素，画的时候乘 dpr。

import type { Bar, ChartOptions, MarkInfo, PointerKind } from '../model/types'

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
export type PrimitiveAxisLabel = { price: number; text: string; background: string; color?: string; title?: string }

/**
 * 拖动（照 TradingView 委托线、告警线的拖动改价）：在命中的地方按下再挪，引擎不再平移图表，而是把指针的位置交给它。
 * x、y 是窗格内的 CSS 像素。挪过才算拖动：松手时没挪过算单击，不调 end。Esc 或指针被打断调 cancel。
 */
export type PrimitiveDrag = {
  move(x: number, y: number): void
  /** 松手；x、y 是松手处（窗格内 CSS 像素，不夹进窗格：在价格轴、时间轴上松手可能落在窗格外）。 */
  end(x?: number, y?: number): void
  cancel(): void
  /** 被系统打断（pointercancel）：只放弃这一次按下；不给就当 cancel。 */
  interrupt?(): void
  /** 按下的当下调一次（x、y 同 hitTest）；放置的第一个点落在按下处靠它。 */
  press?(): void
  /**
   * 这个手势自己就是一次「按下到抬起」：松手一定调 end（没挪过也调），随后的单击事件不发。手指放置绘图点用它：
   * 后面的点落在抬起处，点一下也算。
   */
  releases?: boolean
  /** 第二根手指按下时取消它（调 cancel）；默认不取消，手势照旧由第一根手指带完。 */
  cancelOnSecondFinger?: boolean
}

/** 命中测试的结果：id 会出现在单击 / 双击事件的 hovered 里；cursor 是悬停时的鼠标样式；给了 drag 就能拖。 */
export type PrimitiveHit = { id: string; cursor?: string; drag?: PrimitiveDrag }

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
  /** 自动缩放时要包进来的价格范围（第 from 到 to 根可见时）；不参与就返回 null。 */
  autoscale?(from: number, to: number): { low: number; high: number } | null
  /** 命中的东西的说明（悬停提示、右键挂告警用）：id 是 hitTest 给的；不认识这个 id 是 null。 */
  describeHit?(id: string): MarkInfo | null
  /** 命中测试，x、y 是窗格内的 CSS 像素；pointer 是这次指针的种类（默认鼠标）：手指与笔的命中范围比鼠标宽。 */
  hitTest?(x: number, y: number, pointer?: PointerKind): PrimitiveHit | null
  /** 画完一帧后问：还在动吗？在动引擎就续下一帧（top 层只重画上层画布）。 */
  animating?(now: number): boolean
  /** 鼠标悬停的命中变了（id 是 hitTest 给的；移开或离开图表是 null）。只在变的时候调；x、y 是窗格内的 CSS 像素，离开时没有。 */
  hoverChanged?(id: string | null): void
  attached?(host: PrimitiveHost): void
  detached?(): void
}
