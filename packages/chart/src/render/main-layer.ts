// SPDX-License-Identifier: AGPL-3.0-only
import { drawAddedSeries } from './added-series'
import { drawAxes, drawGrid, drawSecondaryAxis } from './axes'
import { backgroundFill, px, strokeRow, type Ctx } from './canvas'
import {
  barWidth,
  hasLine,
  isFlat,
  lastColor,
  panesOf,
  scoped,
  tickCandidates,
  visibleExtent,
  type Frame,
} from './frame'
import { labelBand, paintValueLabels, placeSecondaryLabels, placeValueLabels } from './price-labels'
import { drawPrimitives } from './primitive-layer'
import { drawSeries, drawVolume } from './series'
import { drawMarks, drawRects, edgeLabels } from './study-marks'
import { drawLinefills, drawPolylines } from './study-polylines'
import { drawStudyGridTables } from './study-tables'
import { drawProfiles } from './study-profiles'
import { drawStudy, drawStudyBackground } from './study-plots'
import { drawWatermark } from './watermark'

// 主层：背景、品种水印、网格、各窗格内容（底层可画层、成交量分布、成交量、主序列、加上的序列、指标、现价线、普通层可画层）、补历史淡入、
// 坐标轴、价格标签。
// 十字线和一直在动的东西在上层（overlay-layer.ts），十字线移动只重画上层。
// 有左价格轴（主价格轴放在左边，或副价格轴在左边）时，全部平移到绘图区左边画（x 相对绘图区），左价格轴那一列在负的一边。

export function drawMain(ctx: Ctx, frame: Frame) {
  const { layout, options, time } = frame
  const { dpr } = layout
  ctx.fillStyle = backgroundFill(ctx, frame)
  ctx.fillRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  drawWatermark(ctx, frame)
  if (frame.bars.length === 0) return
  const extent = visibleExtent(frame)
  const panes = panesOf(frame)
  const ticks =
    frame.ticks ??
    (() => {
      const raw = tickCandidates(frame)
      const faded = (list: readonly number[]) => list.map((price) => ({ price, alpha: 1 }))
      return {
        price: raw.price.map(faded),
        time: raw.time.map((tick) => ({ index: tick.index, label: tick.label, alpha: 1 })),
        secondary: faded(raw.secondary),
      }
    })()
  ctx.save()
  ctx.translate(px(layout.leftWidth, dpr), 0)
  // 指标的主图标注：不管指标在哪一格，都画在主图上。
  const marks = panes
    .flatMap((pane) => pane.studies)
    .filter((study) => study.visible && study.output.marks)
    .map((study) => study.output.marks!)
  panes.forEach((pane, index) => {
    if (pane.collapsed) return
    const view = scoped(frame, pane)
    const drawLastLine = () => {
      if (pane.main && options.lastPrice.line && hasLine(options.lastPrice.label))
        strokeRow(
          ctx,
          dpr,
          layout.paneWidth,
          view.price.yOf(view.bars[view.bars.length - 1].close),
          lastColor(view),
          1,
          options.lastPrice.lineStyle,
          options.limitBoard ? lastBarGap(view) : undefined,
        )
    }
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    drawGrid(ctx, view, ticks.price[index] ?? [], ticks.time, pane.main)
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    drawPrimitives(ctx, frame, pane, 'bottom')
    for (const study of pane.studies) if (study.visible) drawStudyBackground(ctx, view, study.output)
    if (pane.main) drawProfiles(ctx, view, marks, extent)
    if (pane.main) drawRects(ctx, view, marks, extent)
    // A 股一字板：现价线画在 K 线下面（最新一根正好落在现价上时，线不能盖住它）；别的市场照原来画在后面。
    if (options.limitBoard) drawLastLine()
    if (pane.main) {
      if (options.volume.visible && options.seriesType !== 'volumeBars') drawVolume(ctx, view, extent)
      drawSeries(ctx, view, extent, marks)
    }
    drawAddedSeries(
      ctx,
      view,
      (frame.series ?? []).filter((series) => (series.pane ?? 'main') === pane.id),
    )
    for (const study of pane.studies) if (study.visible) drawStudy(ctx, view, study.output)
    if (pane.main) drawLinefills(ctx, view, marks)
    if (pane.main) drawPolylines(ctx, view, marks)
    if (pane.main) drawMarks(ctx, view, marks, extent)
    drawStudyGridTables(ctx, view, pane.studies, pane.main)
    if (!options.limitBoard) drawLastLine()
    drawPrimitives(ctx, frame, pane, 'normal')
    ctx.restore()
  })
  if (frame.reveal && frame.reveal.alpha > 0) {
    const edge = Math.min(layout.paneWidth, time.xOf(frame.reveal.before - 0.5))
    if (edge > 0) {
      ctx.globalAlpha = frame.reveal.alpha
      ctx.fillStyle = backgroundFill(ctx, frame)
      ctx.fillRect(0, 0, px(edge, dpr), px(layout.paneHeight, dpr))
      ctx.globalAlpha = 1
    }
  }

  // 价格轴标签先摆位置：它占着的地方刻度文字让开，再把标签画在上面。
  const edges = edgeLabels(marks)
  const side = options.priceScale.side
  const labels = panes.map((pane) => placeValueLabels(ctx, scoped(frame, pane), pane, edges))
  drawAxes(
    ctx,
    frame,
    panes,
    ticks.price,
    ticks.time,
    labels.map((placed) => placed.map(labelBand)),
  )
  panes.forEach((pane, index) => {
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    paintValueLabels(ctx, scoped(frame, pane), labels[index], side)
    ctx.restore()
  })
  // 主图收成细条（别的格最大化了）时副价格轴只留底色与分隔线（底色与分隔线在 drawAxes 里画）。
  const mainOpen = !panes[0].collapsed
  if (frame.secondaryAxis)
    drawSecondaryAxis(
      ctx,
      frame,
      panes,
      mainOpen ? (ticks.secondary ?? []) : [],
      mainOpen ? placeSecondaryLabels(frame, panes[0]) : [],
    )
  ctx.restore()
}

/** 最后一根是一字板时，现价线在它左右各让开 3 个 CSS 像素（再窄的柱也让开 2 + 3）：线不压住横条，缩小了也看得出它在线上。 */
function lastBarGap(view: Frame): { from: number; to: number } | undefined {
  const index = view.bars.length - 1
  if (!isFlat(view.bars[index])) return undefined
  const half = Math.max(2, barWidth(view) / view.layout.dpr / 2) + 3
  const x = view.time.xOf(index)
  return { from: x - half, to: x + half }
}
