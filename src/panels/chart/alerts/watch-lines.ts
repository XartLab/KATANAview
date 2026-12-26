// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertLine, AlertSeries, AlertWatch, AlertWatchDraft, PriceAlert } from '@katanaview/alerts'
import {
  computeStudy,
  resolveInputs,
  studyPlotTitle,
  watchBlock,
  watchKeys,
  type Bar,
  type Drawing,
  type StudyDef,
  type StudyInputs,
} from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { parseScript, SCRIPT_REF } from '../../../analysis/script/definition'
import { inputValues, resolveBound } from '../../../analysis/script/study'
import type { WatchLine, WatchOffer } from '../../kit/alerts/watch-offer'
import type { Layer, PanelInstance } from '../../kit/types'
import { isCompare } from '../appearance/compare'
import { chartLabel } from '../chart-labels'
import { isPineLayer, layerDef, studyLabel } from '../indicators/studies'

// 图上的指标、画线、策略 → 提醒看的那条线（#1991）。建的时候拿它填提醒，图上改了参数或拖了线时拿同一段对回来（followWatch）。
// 判定在本机服务里按同一段指标代码算；服务算不出同一个数的指标（要逐笔的、随可见范围变的……）在这里就说清为什么不能加。

const PROBE: readonly Bar[] = [{ time: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }]

/** 标记的名字：指标写了字的用那个字，没写的按方向。 */
function shapeTitle(key: string): string {
  const [, shape = '', text] = key.split(':')
  if (text) return t`标记「${text}」`
  if (/up/i.test(shape)) return t`向上的标记`
  return /down/i.test(shape) ? t`向下的标记` : t`标记`
}

const named = (name: string, part: string, many: boolean) => (many ? `${name} · ${part}` : name)

type Line = Omit<WatchLine, 'last'>
/** levels 是指标画的参考线（RSI 的 70、30）。 */
export type LayerLines =
  | { ok: true; name: string; overlay: boolean; lines: Line[]; levels: number[] }
  | { ok: false; name: string; reason: string }

type Found = Extract<LayerLines, { ok: true }> | { ok: false; reason: string }

const BLOCK_REASON = {
  trades: () => t`这个指标要逐笔成交才算得出，本机服务还不能替它看着`,
  data: () => t`这个指标用到只有图上才有的数据，本机服务算不出同一个数`,
  start: () => t`这个指标从图上第一根累加，起点不同数就不同，没法设固定的提醒`,
  repaint: () => t`这个指标每来一根整条重画，收盘时的值不作数`,
} as const

/** 参与计算的参数：颜色、表格行的先后不算，改颜色不该让提醒当成换了指标。 */
function judgedInputs(def: StudyDef, params: StudyInputs | undefined): StudyInputs {
  const values = resolveInputs(def, params)
  return Object.fromEntries(
    def.inputs.filter(({ type }) => type !== 'color' && type !== 'order').map(({ key }) => [key, values[key]!]),
  )
}

function studyLines(layer: Layer, def: StudyDef, bars: readonly Bar[]): Found {
  const blocked = watchBlock(def, layer.params)
  if (blocked) return { ok: false, reason: BLOCK_REASON[blocked]() }
  const output = computeStudy(def, bars, layer.params)
  const keys = watchKeys(def, output)
  const name = studyLabel(def, layer.params)
  const many = keys.plots.length + keys.shapes.length > 1
  const series = (plot: string): AlertSeries => ({
    kind: 'study',
    layer: layer.id,
    study: def.id,
    inputs: judgedInputs(def, layer.params),
    plot,
  })
  const lines = [
    ...keys.shapes.map((key): Line => ({ series: series(key), label: named(name, shapeTitle(key), true), mark: true })),
    ...keys.plots.map((key): Line => {
      const plot = output.plots.find((item) => item.key === key)!
      return { series: series(key), label: named(name, studyPlotTitle(chartLabel, def.id, plot), many), mark: false }
    }),
  ]
  return lines.length > 0
    ? { ok: true, name, overlay: def.overlay, lines, levels: output.levels.map((level) => level.value) }
    : { ok: false, reason: t`这个指标没有能判断的线` }
}

function scriptLines(layer: Layer): Found {
  const check = parseScript(layer.script ?? '')
  if (!check.ok) return { ok: false, reason: check.problems[0] ?? t`脚本有错` }
  const { definition } = check
  const run = {
    layer: layer.id,
    source: definition.source,
    slots: definition.outputs.length,
    inputs: [...inputValues(definition, layer.params ?? {})],
  }
  const name = studyLabel(layerDef(layer)!, layer.params)
  const picks = definition.strategy
    ? ([
        ['any', t`任意信号`],
        ['long', t`开多`],
        ['short', t`开空`],
        ['exit', t`平仓`],
      ] as const)
    : []
  const outputs = definition.outputs.flatMap((output, index) =>
    output.kind === 'none' || output.kind === 'candles' || output.kind === 'background' ? [] : [{ output, index }],
  )
  const many = outputs.length + picks.length > 1
  const lines = [
    ...picks.map(([pick, label]): Line => ({
      series: { kind: 'strategy', ...run, pick },
      label: `${name} · ${label}`,
      mark: true,
    })),
    ...outputs.map(({ output, index }): Line => ({
      series: { kind: 'script', ...run, output: index },
      label: named(name, output.title, many),
      mark: output.kind === 'marker',
    })),
  ]
  return lines.length > 0
    ? {
        ok: true,
        name,
        overlay: definition.overlay,
        lines,
        levels: (definition.levels ?? []).flatMap(
          (level) => resolveBound(definition, level.value, layer.params ?? {}) ?? [],
        ),
      }
    : { ok: false, reason: t`这个指标没有能判断的线` }
}

function findLines(layer: Layer, def: StudyDef | undefined, bars: readonly Bar[]): Found {
  if (isPineLayer(layer)) return { ok: false, reason: t`Pine 指标只在页面里算，页面关了没人看着，先不能加提醒` }
  if (layer.ref === SCRIPT_REF) return scriptLines(layer)
  return def ? studyLines(layer, def, bars) : { ok: false, reason: t`指标库里没有这个指标了` }
}

/** 一个图层上能看的几条线，和不能看的原因。bars 是图上的 K 线：指标的标记（箭头）要算过才知道有哪几种。 */
export function layerLines(layer: Layer, bars: readonly Bar[] = PROBE): LayerLines {
  const def = layerDef(layer)
  const found = findLines(layer, def, bars)
  return found.ok ? found : { ...found, name: def ? studyLabel(def, layer.params) : layer.ref }
}

// ---- 画线 ----

const LINES: Partial<Record<Drawing['kind'], readonly [left: boolean, right: boolean]>> = {
  'trend-line': [false, false],
  arrow: [false, false],
  'info-line': [false, false],
  'trend-angle': [false, false],
  ray: [false, true],
  'extended-line': [true, true],
}

/** 画线 → 判定用的线（时刻换成毫秒）；不是一条线、一条通道的画图是 null。log 是图用对数价格轴。 */
export function drawingLine(drawing: Drawing, log: boolean): AlertLine | null {
  const [a, b, c] = drawing.points.map(({ time, price }) => ({ time: time * 1000, price }))
  if (!a) return null
  const straight = log && drawing.owner === undefined && drawing.points.every(({ price }) => price > 0)
  const base = { drawing: drawing.id, offset: null, from: null, to: null, log: straight }
  if (drawing.kind === 'horizontal-line' || drawing.kind === 'cross-line') return { ...base, a, b: null }
  if (drawing.kind === 'horizontal-ray') return { ...base, a, b: null, from: a.time }
  if (!b) return null
  if (drawing.kind === 'rectangle') {
    const [low, high] = a.price < b.price ? [a, b] : [b, a]
    if (low.price === high.price) return null
    const { extendLeft, extendRight } = drawing.style
    return {
      ...base,
      log: false,
      a: low,
      b: null,
      offset: high.price - low.price,
      from: extendLeft ? null : Math.min(a.time, b.time),
      to: extendRight ? null : Math.max(a.time, b.time),
    }
  }
  if (a.time === b.time) return null
  // 向左、向右延长说的是过第一点、过第二点；第二点画在左边时方向是反的。
  const reach = (past1: boolean, past2: boolean) => {
    const [left, right] = a.time < b.time ? [past1, past2] : [past2, past1]
    return {
      from: left ? null : Math.min(a.time, b.time),
      to: right ? null : Math.max(a.time, b.time),
    }
  }
  const { extendLeft, extendRight, levels } = drawing.style
  const line = LINES[drawing.kind]
  if (line) return { ...base, a, b, ...reach(extendLeft ?? line[0], extendRight ?? line[1]) }
  if (drawing.kind !== 'parallel-channel' || !c) return null
  const scale = straight ? Math.log : (value: number) => value
  const back = straight ? Math.exp : (value: number) => value
  const part = (c.time - a.time) / (b.time - a.time)
  const height = scale(c.price) - (scale(a.price) + (scale(b.price) - scale(a.price)) * part)
  // 通道默认画 0 与 1 两条边；档位改过的取最外面两条。
  const shown = (levels ?? []).filter((level) => level.visible).map((level) => level.coeff)
  const [low, high] = shown.length > 1 ? [Math.min(...shown), Math.max(...shown)] : [0, 1]
  if (height === 0) return null
  const shift = ({ time, price }: typeof a) => ({ time, price: back(scale(price) + height * low) })
  return {
    ...base,
    a: shift(a),
    b: shift(b),
    offset: height * (high - low),
    ...reach(extendLeft ?? false, extendRight ?? false),
  }
}

const drawingName = (drawing: Drawing): string => {
  if (drawing.name) return drawing.name
  switch (drawing.kind) {
    case 'horizontal-line':
    case 'horizontal-ray':
    case 'cross-line':
      return t`水平线`
    case 'rectangle':
      return t`矩形`
    case 'parallel-channel':
      return t`平行通道`
    default:
      return t`趋势线`
  }
}

// ---- 右键打开建提醒窗 ----

export type OfferBase = Pick<WatchOffer, 'interval' | 'adjust' | 'panel'>
type Values = (series: AlertSeries) => number | null
const priceLine = (last: number | null): WatchLine => ({ series: { kind: 'price' }, label: t`价格`, mark: false, last })

/** 指标的默认：叠在主图上的是「价格 穿过这条线」，副图里的是「这条线 穿过一个数」（最外面的参考线里近的那条，如 RSI 的 70 / 30）；有标记的先选标记。 */
export function layerOffer(
  base: OfferBase,
  lines: Extract<LayerLines, { ok: true }>,
  options: { price: number | null; last: Values; pick?: (series: AlertSeries) => boolean },
): WatchOffer {
  const own = lines.lines.map((line): WatchLine => ({ ...line, last: options.last(line.series) }))
  const all = lines.overlay ? [priceLine(options.price), ...own] : own
  const picked = options.pick ? all.findIndex(({ series }) => options.pick!(series)) : -1
  const at = picked >= 0 ? picked : all.findIndex(({ series }) => series.kind !== 'price')
  if (lines.overlay && !all[at]!.mark) return { ...base, lines: all, left: 0, right: at, value: null }
  const last = all[at]!.last
  // 参考线只看最外面两条（RSI 的 70、30，不要中间的 50），取离现在近的。
  const edges = [Math.max(...lines.levels), Math.min(...lines.levels)].filter(Number.isFinite)
  const near = edges.sort((a, b) => Math.abs(a - (last ?? 0)) - Math.abs(b - (last ?? 0)))[0]
  return { ...base, lines: all, left: at, right: 'value', value: near ?? last }
}

/** 画线的提醒：主图上是价格跟线比；画在指标副图里的是那个指标跟线比。 */
export const drawingOffer = (
  base: OfferBase,
  drawing: Drawing,
  line: AlertLine,
  lines: readonly WatchLine[],
  price: number | null,
): WatchOffer => ({
  ...base,
  lines: lines.length > 0 ? [...lines] : [priceLine(price)],
  left: 0,
  right: 'value',
  value: null,
  line: { line, label: drawingName(drawing) },
})

// ---- 图上改了，提醒跟着换 ----

type Followed = { watch?: AlertWatchDraft; orphan: boolean }

/** 图上那个图层现在给的同一条线；图层没了、那条线没了是 null。 */
function seriesNow(series: AlertSeries, layers: readonly Layer[]): Line | 'same' | null {
  if (series.kind === 'price') return 'same'
  const layer = layers.find((item) => item.id === series.layer && !isCompare(item))
  if (!layer) return null
  if (series.kind === 'study') {
    if (layer.ref !== series.study) return null
    const def = layerDef(layer)
    if (!def) return null
    const next: AlertSeries = { ...series, inputs: judgedInputs(def, layer.params) }
    const found = layerLines(layer)
    // 标记要有 K 线才算得出有哪几种，名字换成现在的参数即可。
    const label = series.plot.startsWith('shape:')
      ? named(studyLabel(def, layer.params), shapeTitle(series.plot), true)
      : found.ok
        ? found.lines.find((line) => line.series.kind === 'study' && line.series.plot === series.plot)?.label
        : undefined
    return label === undefined ? null : { series: next, label, mark: false }
  }
  if (layer.ref !== SCRIPT_REF) return null
  const found = layerLines(layer)
  // 脚本改坏了：换成现在这份，让服务照实报「脚本跑不起来」，不拿改之前的假装还在看。
  if (!found.ok) return { series: { ...series, source: layer.script ?? '' }, label: '', mark: false }
  return (
    found.lines.find(({ series: now }) =>
      series.kind === 'strategy'
        ? now.kind === 'strategy' && now.pick === series.pick
        : now.kind === 'script' && now.output === series.output,
    ) ?? null
  )
}

/** 提醒存着的条件跟图上现在的比：一样是 null；不一样给出要换成什么（或标成图上已删）。这张图不在是 null（不知道图上怎么样了）。 */
export function followWatch(
  alert: PriceAlert & { watch: AlertWatch },
  widget: Pick<PanelInstance, 'config' | 'drawings'> | undefined,
  log: boolean,
): Followed | null {
  const { watch } = alert
  if (!widget) return null
  const gone = watch.orphan ? null : { orphan: true }
  const left = seriesNow(watch.left, widget.config.layers)
  const right = watch.right ? seriesNow(watch.right, widget.config.layers) : 'same'
  if (left === null || right === null) return gone
  let { line, against } = watch
  if (watch.line) {
    const drawing = widget.drawings?.[alert.symbol]?.find((item) => item.id === watch.line!.drawing)
    const now = drawing ? drawingLine(drawing, log) : null
    if (!drawing || !now) return gone
    // 直线改成了通道（或反过来）配不上原来的条件：当作原来的那条没了。
    if ((now.offset === null) !== (watch.line.offset === null)) return gone
    line = now
    against = drawingName(drawing)
  }
  const next: AlertWatchDraft = {
    interval: watch.interval,
    ...(watch.adjust ? { adjust: watch.adjust } : {}),
    timing: watch.timing,
    panel: watch.panel,
    left: left === 'same' ? watch.left : left.series,
    label: (left === 'same' ? '' : left.label) || watch.label,
    ...(watch.right ? { right: right === 'same' ? watch.right : right.series } : {}),
    ...(line ? { line } : {}),
    ...(against === undefined ? {} : { against: (right === 'same' ? '' : right.label) || against }),
  }
  const { seen: _seen, firedBar: _firedBar, followed: _followed, orphan, ...before } = watch
  // 名字跟着界面语言走，换语言不算改了。
  if (sameWatch(next, before)) return orphan ? { orphan: false } : null
  return { watch: next, orphan: false }
}

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'object' && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )
const sameWatch = (a: AlertWatchDraft, b: AlertWatchDraft) =>
  stable([a.left, a.right, a.line]) === stable([b.left, b.right, b.line])
