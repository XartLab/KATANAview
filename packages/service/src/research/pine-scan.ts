// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { isSea } from 'node:sea'
import { frameMs, parseFrame } from '@katanaview/market/frames'
import {
  loadPine,
  type PineEngine,
  type PineMarkerPoint,
  type PineResult,
  type PineStrategy,
  type PineVisual,
} from '@katanaview/pine-wasm'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import type { ScanBar, ScanMember } from './market-data.ts'
import { packBars } from './script-runner.ts'

// Pine 脚本批量扫描执行器（#3987 第 6 项）：在服务里用同一份 @katanaview/pine-wasm 跑每个品种的 K 线，
// 按图上可见的 plot / plotshape / plotchar 顺序提取最后两根的输出（与 src/analysis/pine/translate.ts 口径一致）；
// 若 Pine 策略未画任何 plot / marker（例如 TradingView 内置策略），输出净持仓 Position 与期末权益 Equity 两列供筛选与排序。

const DAY_MS = 86_400_000
const MAX_SCAN_OUTPUTS = 16
const DEFAULT_MARKER_COLOR = '#787b86'
const POSITION_COLOR = '#00b8d4'
const EQUITY_COLOR = '#00c853'

export type PineScanOutputMeta = { title: string; color: string }

export type PineScanJob = {
  source: string
  inputs?: Readonly<Record<string, number | boolean | string>>
  interval: string
}

type PineScanOutcome =
  | { ok: true; outputs: PineScanOutputMeta[]; values: (number | null)[]; previous: (number | null)[] }
  | { ok: false; error: string }

const bundled = isSea() || (typeof __filename === 'string' && __filename.endsWith('.cjs'))
const assets = bundled ? join(isSea() ? dirname(process.execPath) : __dirname, 'pine') : null

let cachedEngine: Promise<PineEngine> | undefined

export function loadPineEngine(): Promise<PineEngine> {
  cachedEngine ??= readFile(
    assets ? join(assets, 'pine.wasm') : createRequire(import.meta.url).resolve('@katanaview/pine-wasm/pine.wasm'),
  ).then((bytes) => loadPine(bytes))
  return cachedEngine
}

const isTransparent = (color: string | null | undefined): boolean =>
  color === null || color === undefined || /^#[0-9a-f]{6}00$/i.test(color)

const finiteOrNull = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

function intervalMsOf(interval: string): number {
  const fixed = frameMs(interval)
  if (fixed !== null) return fixed
  const parsed = parseFrame(interval)
  if (parsed && parsed.unit === 'MN') return parsed.n * 30 * DAY_MS
  return DAY_MS
}

function tickOf(member: ScanMember): number {
  const parsed = parseRef(member.symbol)
  const instrument = parsed ? toInstrument(parsed, member.name ?? '') : null
  return instrument?.tickSize ?? 0.01
}

function positionAt(strategy: PineStrategy, bar: number): number | null {
  if (bar < 0) return null
  let qty = 0
  for (const trade of strategy.trades) {
    if (trade.entry_bar <= bar && (trade.exit_bar === null || trade.exit_bar > bar))
      qty += trade.long ? trade.quantity : -trade.quantity
  }
  return qty
}

function equityAt(strategy: PineStrategy, bar: number): number | null {
  if (bar < 0) return null
  for (let i = Math.min(bar, strategy.equity.length - 1); i >= 0; i--) {
    const value = finiteOrNull(strategy.equity[i])
    if (value !== null) return value
  }
  return strategy.initial_capital
}

function formatPineError(result: Extract<PineResult, { ok: false }>): string {
  if (result.diagnostics && result.diagnostics.length > 0)
    return result.diagnostics.map((item) => `L${item.range.start.line}: ${item.message}`).join('; ')
  return result.error ?? 'Pine execution failed'
}

export function extractPineScanOutputs(
  visual: PineVisual,
  bars: readonly ScanBar[],
): { outputs: PineScanOutputMeta[]; values: (number | null)[]; previous: (number | null)[] } {
  const last = bars.length - 1
  const prev = last - 1
  const outputs: PineScanOutputMeta[] = []
  const values: (number | null)[] = []
  const previous: (number | null)[] = []

  visual.plots.forEach((plot, index) => {
    if (outputs.length >= MAX_SCAN_OUTPUTS) return
    if (!plot.shown || isTransparent(plot.color)) return
    const at = (bar: number): number | null => {
      const src = bar - plot.offset
      if (src < 0 || src >= plot.values.length) return null
      const color = plot.colors[src]
      if (color !== null && color !== undefined && isTransparent(color)) return null
      return finiteOrNull(plot.values[src])
    }
    outputs.push({ title: plot.title ?? `Plot ${index + 1}`, color: plot.color })
    values.push(at(last))
    previous.push(at(prev))
  })

  visual.markers.forEach((marker, index) => {
    if (outputs.length >= MAX_SCAN_OUTPUTS) return
    if (!marker.shown) return
    let color = DEFAULT_MARKER_COLOR
    for (const point of marker.points) {
      if (point.color && !isTransparent(point.color)) {
        color = point.color
        break
      }
    }
    const at = (bar: number): number | null => {
      if (bar < 0 || bar >= bars.length) return null
      let hit: PineMarkerPoint | null = null
      for (const point of marker.points) {
        if (point.bar === bar && !(isTransparent(point.color ?? DEFAULT_MARKER_COLOR) && !point.text)) hit = point
      }
      if (!hit) return null
      return hit.price !== null && Number.isFinite(hit.price) ? hit.price : (bars[bar]?.close ?? 1)
    }
    outputs.push({ title: marker.title ?? `Marker ${index + 1}`, color })
    values.push(at(last))
    previous.push(at(prev))
  })

  if (outputs.length === 0 && visual.strategy !== null) {
    outputs.push({ title: 'Position', color: POSITION_COLOR }, { title: 'Equity', color: EQUITY_COLOR })
    values.push(positionAt(visual.strategy, last), equityAt(visual.strategy, last))
    previous.push(positionAt(visual.strategy, prev), equityAt(visual.strategy, prev))
  }

  return { outputs, values, previous }
}

export function runPineScan(
  engine: PineEngine,
  job: PineScanJob,
  member: ScanMember,
  bars: readonly ScanBar[],
): PineScanOutcome {
  let result: PineResult
  try {
    result = engine.run({
      source: job.source,
      bars: packBars(bars),
      intervalMs: intervalMsOf(job.interval),
      ticker: member.symbol,
      tick: tickOf(member),
      ...(job.inputs ? { inputs: job.inputs } : {}),
      logs: false,
    })
  } catch (error) {
    cachedEngine = undefined
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (!result.ok) return { ok: false, error: formatPineError(result) }
  return { ok: true, ...extractPineScanOutputs(result, bars) }
}
