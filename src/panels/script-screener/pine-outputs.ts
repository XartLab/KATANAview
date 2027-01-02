// SPDX-License-Identifier: AGPL-3.0-only
import type { PineVisual } from '@katanaview/pine-wasm'
import { runPine } from '../../analysis/pine/client'
import { formatPineDiagnostic, localizePineError } from '../../analysis/pine/diagnostics'
import { pineSourceLimitError } from '../../analysis/pine/limits'
import { transparent } from '../../analysis/pine/translate'
import type { ScanOutputMeta } from '../../connections/sources/research'

// 浏览器端预览 Pine 脚本扫描输出列（#3987 第 6 项）：在用户选中 Pine 脚本后、点击「扫描」前，
// 用 3 根合成日线在 Pine Worker 里探一次输出列（顺序与服务端的 extractPineScanOutputs 一致），
// 这样界面立刻出现每个输出的条件过滤按钮和评分列选项；无 Worker 环境（如单测）安全回空数组。

const MAX_SCAN_OUTPUTS = 16
const DEFAULT_MARKER_COLOR = '#787b86'
const POSITION_COLOR = '#00b8d4'
const EQUITY_COLOR = '#00c853'
const DAY_MS = 86_400_000
const MAX_CACHE = 64

const PROBE_BARS = Float64Array.from(
  [
    [1_704_067_200_000, 10, 10.5, 9.8, 10.2, 1000],
    [1_704_153_600_000, 10.2, 10.8, 10.1, 10.6, 1200],
    [1_704_240_000_000, 10.6, 11.2, 10.5, 11.0, 1500],
  ].flat(),
)

type PineProbeResult = { ok: true; outputs: ScanOutputMeta[] } | { ok: false; error: string }

const cache = new Map<string, PineProbeResult>()

export function extractPineVisualOutputs(visual: PineVisual): ScanOutputMeta[] {
  const outputs: ScanOutputMeta[] = []
  visual.plots.forEach((plot, index) => {
    if (outputs.length >= MAX_SCAN_OUTPUTS) return
    if (!plot.shown || transparent(plot.color)) return
    outputs.push({ title: plot.title ?? `Plot ${index + 1}`, color: plot.color })
  })
  visual.markers.forEach((marker, index) => {
    if (outputs.length >= MAX_SCAN_OUTPUTS) return
    if (!marker.shown) return
    let color = DEFAULT_MARKER_COLOR
    for (const point of marker.points) {
      if (point.color && !transparent(point.color)) {
        color = point.color
        break
      }
    }
    outputs.push({ title: marker.title ?? `Marker ${index + 1}`, color })
  })
  if (outputs.length === 0 && visual.strategy !== null)
    outputs.push({ title: 'Position', color: POSITION_COLOR }, { title: 'Equity', color: EQUITY_COLOR })
  return outputs
}

export async function probePineOutputs(source: string): Promise<PineProbeResult> {
  const cached = cache.get(source)
  if (cached) return cached
  const limitError = pineSourceLimitError(source)
  if (limitError) return { ok: false, error: limitError }
  if (typeof Worker === 'undefined') return { ok: true, outputs: [] }
  let outcome: Awaited<ReturnType<typeof runPine>>
  try {
    outcome = await runPine({
      source,
      bars: PROBE_BARS.slice(),
      intervalMs: DAY_MS,
      ticker: '',
      tick: 0.01,
      logs: false,
      inputs: {},
    })
  } catch {
    return { ok: true, outputs: [] }
  }
  let probed: PineProbeResult
  if (!outcome.ok) {
    probed = { ok: false, error: localizePineError(outcome.error) ?? outcome.error }
  } else if (!outcome.result.ok) {
    const diagnostics = outcome.result.diagnostics
    const message =
      diagnostics && diagnostics.length > 0
        ? diagnostics.map((item) => formatPineDiagnostic(item)).join(' · ')
        : (localizePineError(outcome.result.error) ?? outcome.result.error ?? '')
    probed = { ok: false, error: message }
  } else {
    probed = { ok: true, outputs: extractPineVisualOutputs(outcome.result) }
  }
  if (cache.size >= MAX_CACHE) {
    const first = cache.keys().next().value
    if (first !== undefined) cache.delete(first)
  }
  cache.set(source, probed)
  return probed
}
