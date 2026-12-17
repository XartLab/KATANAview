// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import { openScatterGpu, type ScatterGpuHandle } from '../gpu/scatter-gpu'
import type { ScatterPlan } from '../gpu/scatter-plan'
import type { Row } from '../tables'

// ChartGPU 的散点（#1900）：PlotView 在 WebGPU 可用、规格是单层散点时用它代替 Vega 的 canvas。
// - 主题：颜色读 CSS 变量，换主题（useThemeRevision）重建；数据变了只往同一张图里重灌，不重建。
// - 宽度跟面板（ChartGPU 自己观察容器）；卸载时 dispose。
// - 建图失败（设备丢失、着色器编译失败等）交给 onFail，由 PlotView 回落到 Vega。

export function ScatterGpuView({
  plan,
  rows,
  label,
  onFail,
}: {
  plan: ScatterPlan
  rows: readonly Row[]
  label: string
  onFail: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const handle = useRef<ScatterGpuHandle | null>(null)
  const theme = useThemeRevision()
  const planJson = JSON.stringify(plan)
  // 重建时读最新的计划与数据，不放进依赖。
  const latest = useRef({ plan, rows, onFail })
  useEffect(() => {
    latest.current = { plan, rows, onFail }
  })

  useEffect(() => {
    const element = host.current
    if (!element) return
    const life = { cancelled: false, opened: null as ScatterGpuHandle | null }
    const used = latest.current.rows
    openScatterGpu({ container: element, plan: latest.current.plan, rows: used }).then(
      (next) => {
        if (life.cancelled) return next.dispose()
        life.opened = handle.current = next
        // 建图期间数据又变了：补灌一次。
        if (latest.current.rows !== used) next.setRows(latest.current.rows)
      },
      () => {
        if (!life.cancelled) latest.current.onFail()
      },
    )
    return () => {
      life.cancelled = true
      life.opened?.dispose()
      handle.current = null
    }
  }, [planJson, theme])

  // 数据变了才重灌（对象引用比）。
  const pushed = useRef<readonly Row[] | null>(null)
  useEffect(() => {
    const current = handle.current
    if (!current) {
      pushed.current = rows
      return
    }
    if (pushed.current === rows) return
    pushed.current = rows
    current.setRows(rows)
  })

  return (
    <figure className="kc-an-chart">
      <div ref={host} className="kc-an-plot kc-an-plot-gpu" role="img" aria-label={label} />
    </figure>
  )
}
