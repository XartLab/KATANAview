// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { useThemeRevision } from '../../styles/appearance'
import type { Row } from '../tables'
import { canvasDots } from '../vega/plot-dots'
import { openPlot, type PlotHandle } from '../vega/plot'
import { plotConfig, readTokens } from '../vega/plot-theme'
import { createTooltip } from '../vega/plot-tooltip'
import type { Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

// 图形语法视图（决策记录 0039）：一份 Vega-Lite 规格画在 canvas 上，数据来自平台函数（tables，规格里 data.name → 行）。
// - 数据没到：占位；取不到：照原样写原因，不画空图（决策记录 0005）；换参数时新数据还没到，先留着旧图，不闪。
// - 主题：颜色读 CSS 变量，换主题（useThemeRevision）重建图。
// - 数据与参数变了只往同一个 View 里推变更，不重建；规格变了才重建。
// - 宽度跟面板（ResizeObserver）。
// 这个文件连同 vega 一起按需加载（katana-catalog 里 lazy），不进首屏。

export type PlotState =
  | { kind: 'pending' }
  | { kind: 'unavailable'; reason: string | Problem }
  | { kind: 'ready'; tables: Readonly<Record<string, readonly Row[]>> }

const sameTables = (a: PlotState | null, b: PlotState) => {
  if (a?.kind !== 'ready' || b.kind !== 'ready') return false
  const names = Object.keys(b.tables)
  return names.length === Object.keys(a.tables).length && names.every((name) => a.tables[name] === b.tables[name])
}

export function PlotView({
  spec,
  state,
  params,
  label,
}: {
  spec: Record<string, unknown>
  state: PlotState
  params: Readonly<Record<string, unknown>>
  label: string
}) {
  const { t } = useLingui()
  // 换参数时数据会先变回「没到」：留着最近一次有数据的状态，新数据到了再换。
  const [kept, setKept] = useState<PlotState | null>(null)
  if (state.kind === 'ready' && !sameTables(kept, state)) setKept(state)
  const shown = state.kind === 'pending' && kept ? kept : state

  if (shown.kind !== 'ready')
    return (
      <figure className="kc-an-chart">
        <span className="kc-an-chart-empty kc-an-plot-empty" role="img" aria-label={label}>
          {shown.kind === 'unavailable' ? <ReasonText reason={shown.reason} /> : '—'}
        </span>
      </figure>
    )
  return <PlotCanvas spec={spec} tables={shown.tables} params={params} label={label || t`图表`} />
}

function PlotCanvas({
  spec,
  tables,
  params,
  label,
}: {
  spec: Record<string, unknown>
  tables: Readonly<Record<string, readonly Row[]>>
  params: Readonly<Record<string, unknown>>
  label: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const plot = useRef<PlotHandle | null>(null)
  const applied = useRef<{ tables: unknown; params: string; plot: PlotHandle | null }>({
    tables: null,
    params: '',
    plot: null,
  })
  const [error, setError] = useState<string | null>(null)
  const theme = useThemeRevision()
  const specJson = JSON.stringify(spec)
  // 规格或主题变了才重建；effect 里读最新的规格对象，不放进依赖。
  const latestSpec = useRef(spec)
  useEffect(() => {
    latestSpec.current = spec
  })

  useEffect(() => {
    const element = host.current
    if (!element) return
    let handle: PlotHandle
    const tooltip = createTooltip(element)
    try {
      const { read, font, mono } = readTokens(element)
      handle = openPlot({
        spec: JSON.parse(specJson) as Record<string, unknown>,
        config: plotConfig(read, font, mono),
        dots: canvasDots({ up: read('--div-pos-200'), down: read('--div-neg-200'), neutral: read('--seq-300') }),
        renderer: 'canvas',
        container: element,
        width: Math.max(160, Math.floor(element.clientWidth)),
        tooltip: tooltip.handler,
      })
    } catch (failure) {
      // 校验挡不住的编译期错误（字段写错、类型不合）：写出原因，不留空白。
      // oxlint-disable-next-line react/set-state-in-effect -- 建图是 effect 里的外部系统调用，失败只能在这里记下
      setError(failure instanceof Error ? failure.message : String(failure))
      return
    }
    setError(null)
    plot.current = handle
    applied.current = { tables: null, params: '', plot: handle }
    const resize = new ResizeObserver(() => {
      if (handle.fluid) void handle.setWidth(Math.max(160, Math.floor(element.clientWidth))).catch(() => {})
    })
    resize.observe(element)
    return () => {
      resize.disconnect()
      handle.finalize()
      tooltip.dispose()
      plot.current = null
    }
  }, [specJson, theme])

  // 每次提交后看数据与参数有没有变（对象引用比、参数按 JSON 比），变了才推进 View。
  useEffect(() => {
    const handle = plot.current
    if (!handle) return
    const json = JSON.stringify(params)
    const last = applied.current
    if (last.plot === handle && last.tables === tables && last.params === json) return
    applied.current = { tables, params: json, plot: handle }
    void handle
      .setParams(params)
      .then(() => handle.setData(tables))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
  })

  return (
    <figure className="kc-an-chart">
      <div ref={host} className="kc-an-plot" role="img" aria-label={label} />
      {error && <span className="kc-an-chart-empty kc-an-plot-error">{error}</span>}
    </figure>
  )
}
