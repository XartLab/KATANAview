// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, StudyDef, StudyOutput } from '@katanaview/chart'
import { runInWorker } from './client'
import { parseScript, type ScriptDefinition } from './definition'
import { BAR_FIELDS } from './protocol'

// 指标脚本 → 图表引擎的指标（决策记录 0036）。引擎的 compute 是同步的，脚本在 Worker 里算：
// compute 先交上一次算好的（同一段 K 线就是最终结果），K 线变了就往 Worker 发一次，算完通知订阅方（图表面板）让图重算，
// 重算时这里就有了。同一时刻每个脚本最多一个在算，算的时候又变了只记最新的一段，算完再发。
// 这一份定义按脚本文本缓存：图层、图例、读数拿到的是同一个对象。

type Entry = {
  definition: ScriptDefinition
  /** 已算好的那段 K 线的指纹与结果。 */
  key: string
  output: StudyOutput | null
  firstTime: number | null
  error: string | null
  running: boolean
  queued: readonly Bar[] | null
}

const entries = new Map<string, Entry>()
const defs = new Map<string, StudyDef | null>()
const listeners = new Set<() => void>()

/** 脚本有新结果（或出错）时调；图表面板据此让引擎重算。 */
export function subscribeScriptOutputs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 最近一次运行的错误（编译不过、超时、不放行的导入）；没有是 null。 */
export const scriptError = (text: string): string | null => entries.get(text)?.error ?? null

// 一段 K 线的指纹：根数、头尾的时间与最后一根的价量（实时那根在跳）。
const barsKey = (bars: readonly Bar[]) => {
  const last = bars[bars.length - 1]
  return last
    ? `${bars.length}:${bars[0].time}:${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}`
    : '0'
}

function pack(bars: readonly Bar[]): Float64Array {
  const out = new Float64Array(bars.length * BAR_FIELDS)
  bars.forEach((bar, index) =>
    out.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * BAR_FIELDS),
  )
  return out
}

/** Worker 交回的每个槽一列 → 引擎的输出：线类画成 Plot，marker 是那一根、值所在价格处的圆点。 */
export function toOutput(definition: ScriptDefinition, columns: readonly Float64Array[]): StudyOutput {
  const output: StudyOutput = { plots: [], bands: [], levels: [], levelBands: [] }
  const dots: NonNullable<NonNullable<StudyOutput['marks']>['dots']> = []
  definition.outputs.forEach((slot, index) => {
    const column = columns[index]
    if (!column) return
    if (slot.kind === 'marker') {
      column.forEach((price, bar) => {
        if (Number.isFinite(price)) dots.push({ index: bar, price, color: slot.color, size: 7 })
      })
      return
    }
    output.plots.push({
      key: `o${index}`,
      title: slot.title,
      kind: slot.kind,
      color: slot.color,
      values: Array.from(column, (value) => (Number.isFinite(value) ? value : null)),
    })
  })
  if (dots.length > 0) output.marks = { dots }
  return output
}

const empty = (): StudyOutput => ({ plots: [], bands: [], levels: [], levelBands: [] })

/** K 线换了一段（往左补了历史、换了品种）时旧结果的位置对不上，不画；只是右边多了或变了最后几根时先画旧的。 */
function stale(entry: Entry, bars: readonly Bar[]): StudyOutput {
  if (!entry.output || entry.firstTime !== (bars[0]?.time ?? null)) return empty()
  return entry.output
}

function start(entry: Entry, bars: readonly Bar[]) {
  entry.running = true
  const key = barsKey(bars)
  const firstTime = bars[0]?.time ?? null
  void runInWorker(entry.definition.source, pack(bars), entry.definition.outputs.length).then((result) => {
    entry.running = false
    entry.key = key
    entry.firstTime = firstTime
    if (result.ok) {
      entry.output = toOutput(entry.definition, result.outputs)
      entry.error = null
    } else {
      entry.output = empty()
      entry.error = result.error
    }
    const queued = entry.queued
    entry.queued = null
    if (queued && barsKey(queued) !== key) start(entry, queued)
    for (const listener of listeners) listener()
  })
}

/** 图层上存的脚本文本 → 引擎的指标定义；定义不合规是 null（原因见 parseScript）。 */
export function scriptStudy(text: string): StudyDef | null {
  const cached = defs.get(text)
  if (cached !== undefined) return cached
  const check = parseScript(text)
  if (!check.ok) {
    defs.set(text, null)
    return null
  }
  const definition = check.definition
  const entry: Entry = {
    definition,
    key: '',
    output: null,
    firstTime: null,
    error: null,
    running: false,
    queued: null,
  }
  entries.set(text, entry)
  const def: StudyDef = {
    // 引擎按 id + 参数判断要不要重算：脚本文本不同就是不同的指标。
    id: `script:${hash(text)}`,
    title: definition.title,
    short: definition.title,
    overlay: definition.overlay,
    precision: null,
    inputs: [],
    compute(bars) {
      // 出过错（编译不过、超时、内存越界）的脚本不再重跑：每来一根都重新等 2 秒超时没有意义，改了脚本就是新的一份。
      if (entry.error !== null) return empty()
      if (barsKey(bars) === entry.key) return entry.output ?? empty()
      if (entry.running) entry.queued = bars
      else start(entry, bars)
      return stale(entry, bars)
    },
  }
  defs.set(text, def)
  return def
}

// FNV-1a，只用来区分脚本，不做安全用途。
function hash(text: string): string {
  let value = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index)
    value = Math.imul(value, 0x01000193)
  }
  return (value >>> 0).toString(36)
}
