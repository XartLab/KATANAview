// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { drawCandles } from './candles'
import { withAlpha, type Ctx } from './canvas'
import { plainSeriesOptions, type Frame, type SeriesView } from './frame'
import { drawOhlcBars } from './series'

// 加上的序列（对比、叠加的品种，#143）：画在主图上、主序列之后，按加的先后。frame 是主图那一格的视角。
// 线、面积跨过没对上的那几根直接连过去（周期粗的序列对在周期细的主序列上时，每隔几根才有一个点）；蜡烛、美国线没对上的那根不画。
// 线宽、面积的渐变跟主序列的线、面积一样（见 series.ts）。

export function drawAddedSeries(ctx: Ctx, frame: Frame, series: readonly SeriesView[]) {
  for (const item of series) {
    if (item.points.length === 0) continue
    const view: Frame = { ...frame, price: item.price }
    switch (item.type) {
      case 'line':
        strokeLine(ctx, view, item)
        break
      case 'area':
        fillArea(ctx, view, item)
        strokeLine(ctx, view, item)
        break
      case 'candles':
        drawCandles(ctx, withBars(view, item), { ...frame.time.visibleRange(), volume: 0 }, false)
        break
      case 'bars':
        drawOhlcBars(ctx, withBars(view, item), frame.time.visibleRange())
        break
    }
  }
}

/** 蜡烛、美国线的画法按序号读 frame.bars，空着的那根不画：把这一帧的点摆进一个稀疏数组，涨跌色换成序列的。 */
function withBars(frame: Frame, item: SeriesView): Frame {
  const bars: Bar[] = []
  for (const { index, bar } of item.points) bars[index] = bar
  const { up, down } = item
  return {
    ...frame,
    bars,
    options: {
      ...plainSeriesOptions(frame.options),
      limitBoard: false, // 一字板规则只管主图那只 A 股；这里的柱有空缺，也可能是别的市场
      colors: {
        ...plainSeriesOptions(frame.options).colors,
        up,
        down,
        upBorder: up,
        downBorder: down,
        upWick: up,
        downWick: down,
      },
    },
  }
}

function trace(ctx: Ctx, frame: Frame, item: SeriesView) {
  const { dpr } = frame.layout
  item.points.forEach(({ index, bar }, at) => {
    const x = frame.time.xOf(index) * dpr
    const y = frame.price.yOf(bar.close) * dpr
    if (at === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
}

function strokeLine(ctx: Ctx, frame: Frame, item: SeriesView) {
  ctx.strokeStyle = item.color
  ctx.lineWidth = 2 * frame.layout.dpr
  ctx.lineJoin = 'round'
  ctx.beginPath()
  trace(ctx, frame, item)
  ctx.stroke()
}

function fillArea(ctx: Ctx, frame: Frame, item: SeriesView) {
  const { dpr, paneHeight } = frame.layout
  const gradient = ctx.createLinearGradient(0, 0, 0, paneHeight * dpr)
  gradient.addColorStop(0, withAlpha(item.color, 0.28))
  gradient.addColorStop(1, withAlpha(item.color, 0))
  ctx.fillStyle = gradient
  ctx.beginPath()
  trace(ctx, frame, item)
  ctx.lineTo(frame.time.xOf(item.points[item.points.length - 1].index) * dpr, paneHeight * dpr)
  ctx.lineTo(frame.time.xOf(item.points[0].index) * dpr, paneHeight * dpr)
  ctx.closePath()
  ctx.fill()
}
