// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, MarkRect, MarkSegment, StudyDef, StudyInput, StudyInputs, StudyOutput } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { runInWorker } from './client'
import {
  fillColorKey,
  levelBandColorKey,
  levelColorKey,
  objectColorKey,
  outputColorKey,
  paletteColorKey,
  parseScript,
  RECT_OPACITY,
  type ScriptBound,
  type ScriptDefinition,
} from './definition'
import { BAR_FIELDS, type ScriptObject } from './protocol'

// 指标脚本 → 图表引擎的指标（决策记录 0036）。引擎的 compute 是同步的，脚本在 Worker 里算：
// compute 先交上一次算好的（同一段 K 线就是最终结果），K 线变了就往 Worker 发一次，算完通知订阅方（图表面板）让图重算，
// 重算时这里就有了。同一时刻每个脚本最多一个在算，算的时候又变了只记最新的一段，算完再发。
// 这一份定义按脚本文本缓存：图层、图例、读数拿到的是同一个对象；结果按「脚本 + 参数」各存一份，只改颜色不重跑。

type Entry = {
  /** 已算好的那段 K 线的指纹、首根的时间与每个槽一列（按这一组参数）。 */
  key: string
  firstTime: number | null
  columns: Float64Array[] | null
  /** 每种声明的对象一组（跟 columns 同一次运行交回）。 */
  objects: ScriptObject[][]
  /** 按颜色画好的输出，colors 是它用的那组颜色（只改颜色不用重跑）。 */
  output: StudyOutput | null
  colors: string
  error: string | null
  running: boolean
  queued: readonly Bar[] | null
}

/** 按「脚本文本 + 参数的值」各算各的：同一份脚本在两张图上用不同的参数，互不顶掉。 */
const entries = new Map<string, Entry>()
/** 每份脚本最近一次运行的错误（图例上写）。 */
const errors = new Map<string, string>()
const defs = new Map<string, StudyDef | null>()
const listeners = new Set<() => void>()
/** 按脚本文本分开的订阅与版本号：图例只关心本图用到的脚本（#1511）。 */
const scriptListeners = new Map<string, Set<() => void>>()
const scriptRevisions = new Map<string, number>()

/** 脚本有新结果（或出错）时调；图表面板据此让引擎重算。 */
export function subscribeScriptOutputs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 这几份脚本里任何一份有新结果（或出错）时调；别的脚本的结果不通知。 */
export function subscribeScripts(texts: readonly string[], listener: () => void): () => void {
  for (const text of texts) {
    const set = scriptListeners.get(text) ?? new Set()
    set.add(listener)
    scriptListeners.set(text, set)
  }
  return () => {
    for (const text of texts) scriptListeners.get(text)?.delete(listener)
  }
}

/** 这几份脚本的结果（含出错）共变了多少次；只增不减，当 useSyncExternalStore 的快照。 */
export const scriptsRevision = (texts: readonly string[]): number =>
  texts.reduce((sum, text) => sum + (scriptRevisions.get(text) ?? 0), 0)

/** 最近一次运行的错误（编译不过、超时、不放行的导入）；没有是 null。 */
export const scriptError = (text: string): string | null => errors.get(text) ?? null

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

/** 声明的参数 → 引擎的参数表（图例写值、设置窗出表单、引擎补默认值）；每条输出再带一个颜色参数（照 TradingView 的「样式」）。 */
export function studyInputs(definition: ScriptDefinition): StudyInput[] {
  const declared = definition.inputs.map((input): StudyInput => {
    if (input.type === 'bool') return { key: input.key, label: input.title, type: 'bool', default: input.default }
    if (input.type === 'enum')
      return {
        key: input.key,
        label: input.title,
        type: 'enum',
        default: input.default,
        options: input.options.map((option) => [option, option] as const),
      }
    return {
      key: input.key,
      label: input.title,
      type: input.type,
      default: input.default,
      min: input.min,
      max: input.max,
      step: input.step,
    }
  })
  // none、background、paint 没有单一颜色（后两种的颜色都在调色板里）；candles 按涨跌色画（或用调色板），也没有单一颜色可改。
  const colors = definition.outputs.flatMap((output, index): StudyInput[] =>
    output.kind === 'none' || output.kind === 'background' || output.kind === 'paint' || output.kind === 'candles'
      ? []
      : [
          {
            key: outputColorKey(index),
            label: t`${output.title} 的颜色`,
            type: 'color',
            default: output.color,
            legend: false,
          },
        ],
  )
  // 调色板的每一色一个颜色参数（键 color_<i>_<j>），按输出的先后。
  const palettes = definition.outputs.flatMap((output, index) =>
    (output.colors ?? []).map((color, slot): StudyInput => ({
      key: paletteColorKey(index, slot),
      label: t`${output.title} 调色板 ${slot + 1} 的颜色`,
      type: 'color',
      default: color,
      legend: false,
    })),
  )
  const extra = (key: (index: number) => string, items: readonly { color: string }[], label: (n: number) => string) =>
    items.map((item, index): StudyInput => ({
      key: key(index),
      label: label(index + 1),
      type: 'color',
      default: item.color,
      legend: false,
    }))
  return [
    ...declared,
    ...colors,
    ...palettes,
    ...extra(fillColorKey, definition.fills ?? [], (n) => t`填充 ${n} 的颜色`),
    ...extra(levelColorKey, definition.levels ?? [], (n) => t`水平线 ${n} 的颜色`),
    ...extra(levelBandColorKey, definition.level_bands ?? [], (n) => t`水平区间 ${n} 的颜色`),
    // 每种对象一个颜色（线段的线、框的边与填充），标题就是它的名字。
    ...(definition.objects ?? []).map((object, index): StudyInput => ({
      key: objectColorKey(index),
      label: t`${object.title} 的颜色`,
      type: 'color',
      default: object.color,
      legend: false,
    })),
  ]
}

/** 图层设置里各处的颜色：每个输出、填充、水平线、水平区间、对象各一个，加上每个输出的调色板（没改的是声明里的）。 */
export type StudyColors = {
  outputs: string[]
  palettes: string[][]
  fills: string[]
  levels: string[]
  bands: string[]
  objects: string[]
}

export const declaredColors = (definition: ScriptDefinition): StudyColors => ({
  outputs: definition.outputs.map((output) => output.color),
  palettes: definition.outputs.map((output) => output.colors ?? []),
  fills: (definition.fills ?? []).map((fill) => fill.color),
  levels: (definition.levels ?? []).map((level) => level.color),
  bands: (definition.level_bands ?? []).map((band) => band.color),
  objects: (definition.objects ?? []).map((object) => object.color),
})

/** 图层参数里的颜色（不合规的、没有的按声明的）。 */
export function currentColors(definition: ScriptDefinition, inputs: StudyInputs): StudyColors {
  const pick = (key: string, fallback: string) => String(inputs[key] ?? fallback)
  const declared = declaredColors(definition)
  return {
    outputs: declared.outputs.map((color, index) => pick(outputColorKey(index), color)),
    palettes: declared.palettes.map((palette, index) =>
      palette.map((color, slot) => pick(paletteColorKey(index, slot), color)),
    ),
    fills: declared.fills.map((color, index) => pick(fillColorKey(index), color)),
    levels: declared.levels.map((color, index) => pick(levelColorKey(index), color)),
    bands: declared.bands.map((color, index) => pick(levelBandColorKey(index), color)),
    objects: declared.objects.map((color, index) => pick(objectColorKey(index), color)),
  }
}

/** #rrggbb + 不透明度 → rgba()（引擎的带与区间的颜色直接就是画布的 fillStyle）。 */
export function withOpacity(color: string, opacity: number): string {
  const value = Number.parseInt(color.slice(1), 16)
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${opacity})`
}

/** 水平线、水平区间的边：数原样，"@key" 取参数当前的值（没有就用声明的默认）；取不到数是 null（不画）。 */
export function resolveBound(definition: ScriptDefinition, bound: ScriptBound, inputs: StudyInputs): number | null {
  if (typeof bound === 'number') return bound
  const key = bound.slice(1)
  const declared = definition.inputs.find((input) => input.key === key)
  const value = inputs[key] ?? declared?.default
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 参数的值 → 递给脚本的数（声明的先后）：bool 是 1 或 0，enum 是选中项在 options 里的序号。 */
export function inputValues(definition: ScriptDefinition, inputs: StudyInputs): Float64Array {
  return Float64Array.from(definition.inputs, (input) => {
    const value = inputs[input.key] ?? input.default
    if (input.type === 'bool') return value === true ? 1 : 0
    if (input.type === 'enum') return Math.max(0, input.options.indexOf(String(value)))
    return typeof value === 'number' ? value : input.default
  })
}

/** 按根着色：color_by 指向的槽这一根的值四舍五入取整后是调色板的下标；没有值（NaN）或不在调色板里用 color。没写 color_by 是 undefined。 */
function byRoot(
  slot: ScriptDefinition['outputs'][number],
  columns: readonly Float64Array[],
  palette: readonly string[],
  color: string,
) {
  const source = slot.color_by === undefined ? undefined : columns[slot.color_by]
  if (!source) return undefined
  return Array.from(source, (value) => (Number.isFinite(value) ? (palette[Math.round(value)] ?? color) : color))
}

/** 标记文字里 `{value}` 的写法：声明了 precision 就按这个小数位；没声明最多 6 位有效数字、去掉末尾的 0（不用科学计数法）。 */
export function formatValue(value: number, definition: Pick<ScriptDefinition, 'precision'>): string {
  if (definition.precision !== undefined) return value.toFixed(definition.precision)
  return value.toLocaleString('en-US', { maximumSignificantDigits: 6, useGrouping: false })
}

/**
 * Worker 交回的每个槽一列 → 引擎的输出：线类画成 Plot，marker 没写 shape、position、text 时是那一根、值所在价格处的圆点（color_by 的输出每根取调色板里的颜色），写了就是形状标注（高点之上、低点之下或价格处，可带字），none 是只给填充当边的 anchors；
 * 再加上声明的填充（bands）、水平线与水平区间，和脚本交回的对象（objects 是每种声明一组）：线段画成线段，区间框画成区间框。
 * colors 没给的项用声明里的颜色；inputs 给 "@key" 的水平线取值。
 */
export function toOutput(
  definition: ScriptDefinition,
  columns: readonly Float64Array[],
  colors: Partial<StudyColors> = {},
  inputs: StudyInputs = {},
  objects: readonly (readonly ScriptObject[])[] = [],
): StudyOutput {
  const palette = { ...declaredColors(definition), ...colors }
  const output: StudyOutput = { plots: [], bands: [], levels: [], levelBands: [] }
  const dots: NonNullable<NonNullable<StudyOutput['marks']>['dots']> = []
  const shapes: NonNullable<NonNullable<StudyOutput['marks']>['shapes']> = []
  const anchors: StudyOutput['plots'] = []
  // 按根背景与 K 线涂色：一根一格，按输出的先后写，序号大的盖住序号小的（没有值的根不盖）。
  let backgrounds: (string | null)[] | undefined
  let barColors: (string | null)[] | undefined
  const series = (index: number) => Array.from(columns[index], (value) => (Number.isFinite(value) ? value : null))
  definition.outputs.forEach((slot, index) => {
    const column = columns[index]
    if (!column) return
    const color = palette.outputs[index] ?? slot.color
    const each = byRoot(slot, columns, palette.palettes[index] ?? slot.colors ?? [], color)
    const offset = slot.offset ?? 0
    // 标记画在序号加 offset 那一根，挪出 [0, 根数) 的丢掉；颜色取挪之前那一根的（each 按原序号取）。
    const place = (bar: number) => {
      const at = bar + offset
      return at >= 0 && at < column.length ? at : null
    }
    if (slot.kind === 'none') {
      anchors.push({ key: `o${index}`, title: slot.title, kind: 'line', color, values: series(index) })
      return
    }
    if (slot.kind === 'background' || slot.kind === 'paint') {
      const colors = palette.palettes[index] ?? slot.colors ?? []
      // 背景是铺满整块图的竖条，按声明的不透明度合成 rgba；K 线涂色是实色。
      const tint = (color: string) => (slot.kind === 'background' ? withOpacity(color, slot.opacity ?? 0.1) : color)
      const rows = Array.from({ length: column.length }, () => null as string | null)
      const target = slot.kind === 'background' ? (backgrounds ??= rows) : (barColors ??= rows)
      column.forEach((value, bar) => {
        const at = place(bar)
        const fill = Number.isFinite(value) ? colors[Math.round(value)] : undefined
        if (fill !== undefined && at !== null) target[at] = tint(fill)
      })
      return
    }
    if (slot.kind === 'marker') {
      // 三个字都没写：跟加词之前同一个圆点（同样大小、颜色规则）；写了任一个就是形状标注。
      if (slot.shape === undefined && slot.position === undefined && slot.text === undefined) {
        column.forEach((price, bar) => {
          const at = place(bar)
          if (Number.isFinite(price) && at !== null)
            dots.push({ index: at, price, color: each?.[bar] ?? color, size: 7 })
        })
        return
      }
      const position = slot.position ?? 'price'
      column.forEach((value, bar) => {
        const at = place(bar)
        if (!Number.isFinite(value) || at === null) return
        const text =
          slot.text === undefined ? undefined : slot.text.replaceAll('{value}', formatValue(value, definition))
        shapes.push({
          index: at,
          position,
          ...(position === 'price' ? { price: value } : {}),
          // 悬停与右键的挂点：id 是输出槽加根号（挪之前那一根，同一槽一根只有一个），说明写脚本名、输出名与值。
          id: `${index}:${bar}`,
          tooltip: `${definition.title} · ${slot.title} · ${formatValue(value, definition)}`,
          value,
          shape: slot.shape ?? 'circle',
          color: each?.[bar] ?? color,
          ...(text === undefined ? {} : { text }),
        })
      })
      return
    }
    if (slot.kind === 'candles' && slot.ohlc) {
      // 本槽是收，开、高、低在 ohlc 指的三个 none 槽；四个值缺任何一个，那一根整根不画（收翻成 null，引擎不画收是 null 的那根）。
      const [open, high, low] = slot.ohlc.map((from) => columns[from])
      const complete = (bar: number) =>
        [column, open, high, low].every((values) => values !== undefined && Number.isFinite(values[bar]))
      const pick = (values: Float64Array | undefined) =>
        Array.from(column, (_, bar) => (values && complete(bar) ? values[bar] : null))
      output.plots.push({
        key: `o${index}`,
        title: slot.title,
        kind: 'candles',
        color,
        values: pick(column),
        ohlc: { open: pick(open), high: pick(high), low: pick(low) },
        ...(each ? { colors: each } : {}),
        ...(offset === 0 ? {} : { offset }),
      })
      return
    }
    output.plots.push({
      key: `o${index}`,
      title: slot.title,
      kind: slot.kind,
      color,
      values: series(index),
      ...(each ? { colors: each } : {}),
      ...(offset === 0 ? {} : { offset }),
    })
  })
  const fills = definition.fills ?? []
  fills.forEach((fill, index) => {
    output.bands.push({
      upper: `o${fill.from}`,
      lower: `o${fill.to}`,
      color: withOpacity(palette.fills[index] ?? fill.color, fill.opacity),
    })
  })
  // 只留填充用到的 none 槽，别的不画也不用带着。
  const used = new Set(fills.flatMap((fill) => [`o${fill.from}`, `o${fill.to}`]))
  const edges = anchors.filter((plot) => used.has(plot.key))
  if (edges.length > 0) output.anchors = edges
  ;(definition.levels ?? []).forEach((level, index) => {
    const value = resolveBound(definition, level.value, inputs)
    if (value !== null)
      output.levels.push({
        value,
        color: palette.levels[index] ?? level.color,
        ...(level.dashed ? { dashed: true } : {}),
      })
  })
  ;(definition.level_bands ?? []).forEach((band, index) => {
    const from = resolveBound(definition, band.from, inputs)
    const to = resolveBound(definition, band.to, inputs)
    if (from !== null && to !== null)
      output.levelBands.push({ from, to, color: withOpacity(palette.bands[index] ?? band.color, band.opacity) })
  })
  const { segments, rects } = toObjects(definition, objects, palette.objects)
  if (backgrounds) output.backgrounds = backgrounds
  if (dots.length > 0 || shapes.length > 0 || segments.length > 0 || rects.length > 0 || barColors)
    output.marks = {
      ...(dots.length > 0 ? { dots } : {}),
      ...(shapes.length > 0 ? { shapes } : {}),
      ...(segments.length > 0 ? { segments } : {}),
      ...(rects.length > 0 ? { rects } : {}),
      ...(barColors ? { barColors } : {}),
    }
  return output
}

/**
 * 脚本交回的对象 → 引擎的线段与区间框，样子照声明的那一种：线段按 extend 延伸（`stop` 过的不延伸）；
 * 框从 from 画到 stop 那一根的右沿（没 stop 画到图的右边；stop 在 from 之前的按 from），填充按声明的不透明度，边是实色。
 */
function toObjects(
  definition: ScriptDefinition,
  objects: readonly (readonly ScriptObject[])[],
  colors: readonly string[],
): { segments: MarkSegment[]; rects: MarkRect[] } {
  const segments: MarkSegment[] = []
  const rects: MarkRect[] = []
  ;(definition.objects ?? []).forEach((declared, kind) => {
    const color = colors[kind] ?? declared.color
    for (const item of objects[kind] ?? []) {
      if (declared.kind === 'segment')
        segments.push({
          from: { index: item.from, price: item.fromPrice },
          to: { index: item.to, price: item.toPrice },
          color,
          width: declared.width,
          ...(declared.dashed ? { dashed: true } : {}),
          extend: item.stop === null ? (declared.extend ?? 'none') : 'none',
        })
      else
        rects.push({
          from: item.from,
          to: item.stop === null ? null : Math.max(item.stop, item.from),
          top: item.fromPrice,
          bottom: item.toPrice,
          fill: withOpacity(color, declared.opacity ?? RECT_OPACITY),
          border: color,
          borderWidth: declared.width,
          ...(declared.dashed ? { dashed: true } : {}),
          ...(declared.text === undefined ? {} : { text: declared.text }),
        })
    }
  })
  return { segments, rects }
}

const empty = (): StudyOutput => ({ plots: [], bands: [], levels: [], levelBands: [] })

function start(text: string, definition: ScriptDefinition, entry: Entry, bars: readonly Bar[], values: Float64Array) {
  entry.running = true
  const key = barsKey(bars)
  const firstTime = bars[0]?.time ?? null
  const kinds = (definition.objects ?? []).map((object) => object.kind)
  void runInWorker(definition.source, pack(bars), definition.outputs.length, values, kinds).then((result) => {
    entry.running = false
    entry.key = key
    entry.firstTime = firstTime
    entry.output = null
    if (result.ok) {
      entry.columns = result.outputs
      entry.objects = result.objects
      entry.error = null
      errors.delete(text)
    } else {
      entry.columns = null
      entry.objects = []
      entry.error = result.error
      errors.set(text, result.error)
    }
    const queued = entry.queued
    entry.queued = null
    if (queued && barsKey(queued) !== key) start(text, definition, entry, queued, values)
    announceScript(text)
  })
}

/** 这份脚本有新结果（或出错）了：通知订阅方（图重算、图例刷新）。Pine 指标（analysis/pine）算完也走这里，同一套订阅。 */
export function announceScript(text: string) {
  scriptRevisions.set(text, (scriptRevisions.get(text) ?? 0) + 1)
  for (const listener of listeners) listener()
  for (const listener of scriptListeners.get(text) ?? []) listener()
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
  const entryFor = (values: Float64Array): Entry => {
    const id = `${text}\u0000${values.join(',')}`
    let entry = entries.get(id)
    if (!entry) {
      entry = {
        key: '',
        firstTime: null,
        columns: null,
        objects: [],
        output: null,
        colors: '',
        error: null,
        running: false,
        queued: null,
      }
      entries.set(id, entry)
    }
    return entry
  }
  /** 算好的列按这组颜色画；K 线换了一段（往左补了历史、换了品种）时旧结果的位置对不上，不画，只是右边多了或变了最后几根时先画旧的。 */
  const draw = (entry: Entry, bars: readonly Bar[], inputs: StudyInputs): StudyOutput => {
    if (!entry.columns || entry.firstTime !== (bars[0]?.time ?? null)) return empty()
    const colors = currentColors(definition, inputs)
    // 水平线、水平区间绑的参数改了值，entry 本来就换了一份（按参数的值各存一份），这里再把解出来的值放进键里更稳。
    const bounds = [
      ...(definition.levels ?? []).map((level) => [level.value]),
      ...(definition.level_bands ?? []).map((band) => [band.from, band.to]),
    ]
      .flat()
      .map((bound) => resolveBound(definition, bound, inputs))
    const colorsKey = [
      colors.outputs,
      colors.palettes.map((palette) => palette.join(',')),
      colors.fills,
      colors.levels,
      colors.bands,
      colors.objects,
      bounds,
    ]
      .map((part) => part.join(';'))
      .join('|')
    if (!entry.output || entry.colors !== colorsKey) {
      entry.output = toOutput(definition, entry.columns, colors, inputs, entry.objects)
      entry.colors = colorsKey
    }
    return entry.output
  }
  const def: StudyDef = {
    // 引擎按 id + 参数判断要不要重算：脚本文本不同就是不同的指标。
    id: `script:${hash(text)}`,
    title: definition.title,
    short: definition.title,
    overlay: definition.overlay,
    precision: definition.precision ?? null,
    inputs: studyInputs(definition),
    compute(bars, inputs) {
      const values = inputValues(definition, inputs)
      const entry = entryFor(values)
      // 出过错（编译不过、超时、内存越界）的脚本不再重跑：每来一根都重新等 2 秒超时没有意义，改了脚本或参数就是新的一份。
      if (entry.error !== null) return empty()
      if (barsKey(bars) === entry.key) return draw(entry, bars, inputs)
      if (entry.running) entry.queued = bars
      else start(text, definition, entry, bars, values)
      return draw(entry, bars, inputs)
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
