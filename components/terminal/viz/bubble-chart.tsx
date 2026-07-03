'use client'

// 气泡图：三维散点（x/y/气泡大小），委托 ScatterPlot
// （移植自 OpenTerminalUI BubbleChart，保持同样的委托结构）

import { ScatterPlot } from './scatter-plot'

export function BubbleChart({
  data,
  x,
  y,
  size,
  xLabel,
  yLabel,
  sizeLabel,
}: {
  data: Array<Record<string, unknown>>
  x: string
  y: string
  size: string
  xLabel?: string
  yLabel?: string
  sizeLabel?: string
}) {
  return (
    <ScatterPlot data={data} x={x} y={y} z={size} xLabel={xLabel} yLabel={yLabel} zLabel={sizeLabel} />
  )
}
