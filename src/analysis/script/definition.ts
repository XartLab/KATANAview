// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { MAX_OBJECTS, type ObjectKind } from './protocol'

// 指标脚本的定义（决策记录 0036）：一段 AssemblyScript 源码 + 一份声明。声明说画什么（叠主图还是副图、每个输出槽画成什么、什么颜色）
// 和有哪些参数（图层设置里调），代码读参数、往槽里写数。先校验声明，校验不过不编译。纯函数。

/** 指标脚本图层的 ref：定义文本存在图层的 script 上（图表面板与对话里的脚本卡共用）。 */
export const SCRIPT_REF = 'script'

export const OUTPUT_KINDS = [
  'line',
  'step',
  'histogram',
  'columns',
  'circles',
  'marker',
  'none',
  'background',
  'paint',
  'candles',
] as const
export type OutputKind = (typeof OUTPUT_KINDS)[number]
/** 标记的形状与位置（图表引擎的形状标注都会画，见 MarkShape）。 */
export const MARKER_SHAPES = [
  'circle',
  'square',
  'diamond',
  'cross',
  'xcross',
  'triangle-up',
  'triangle-down',
  'arrow-up',
  'arrow-down',
  'label',
] as const
export type MarkerShape = (typeof MARKER_SHAPES)[number]
export const MARKER_POSITIONS = ['price', 'above', 'below'] as const
export type MarkerPosition = (typeof MARKER_POSITIONS)[number]
/** 标记文字最多几个字。 */
export const MAX_TEXT = 24
/** 图例与 `{value}` 的小数位上限。 */
export const MAX_PRECISION = 8
/** 输出平移的上限（正负各这么多根）。 */
export const MAX_OFFSET = 500

/**
 * color：none、background、paint、candles 没有单一颜色，可以不写（读成中性灰，样式页也不列它）；candles 没给 color_by 时按收 ≥ 开用涨跌色，给了 color_by 时下标不在调色板里才用 color。
 * color_by 与 colors 成对出现：这一根该槽（color_by 是 outputs 的序号）的值取整后是 colors 的下标，没有值或越界用 color。
 * background、paint 只写 colors（必填），自己这一槽的值就是下标，没有值或越界不涂。
 */
export type ScriptOutput = {
  title: string
  kind: OutputKind
  color: string
  color_by?: number
  colors?: string[]
  /** 下面三项只用于 marker；三项都没写就是价格处的圆点（跟加词之前一字不差）。 */
  shape?: MarkerShape
  position?: MarkerPosition
  text?: string
  /** 画的时候整体往右（正）或往左（负）挪几根；没写是 undefined（跟 0 一样）。none 不画，不能写。 */
  offset?: number
  /** 只 candles：本槽是收，这三个是开、高、低所在槽的序号（都是 none 槽）。 */
  ohlc?: [number, number, number]
  /** 只 background：竖条底色的不透明度（0 到 1），没写读成 BACKGROUND_OPACITY；别的 kind 是 undefined。 */
  opacity?: number
}

/** 两线之间的填充（照 Pine 的 fill）：from、to 是 outputs 的序号，只能是 line、step、none 的槽。 */
export type ScriptFill = { from: number; to: number; color: string; opacity: number }
/** 水平线的值与水平区间的边：数，或 "@参数key"（指向 int、float 参数，翻译时用它当前的值）。 */
export type ScriptBound = number | string
export type ScriptLevel = { value: ScriptBound; color: string; dashed: boolean }
export type ScriptLevelBand = { from: ScriptBound; to: ScriptBound; color: string; opacity: number }

export const INPUT_TYPES = ['int', 'float', 'bool', 'enum'] as const
export type InputType = (typeof INPUT_TYPES)[number]

/**
 * 参数（照 Pine 的 input.int / input.float / input.bool / input.string(options)）：图层设置里调，脚本里 `input(i)` 读第 i 个的值。
 * bool 读到 1 或 0，enum 读到选中的那项在 options 里的序号。int、float 没给 min、max 时不限（±1e9）。
 */
export type ScriptInput =
  | { key: string; title: string; type: 'int' | 'float'; default: number; min: number; max: number; step: number }
  | { key: string; title: string; type: 'bool'; default: boolean }
  | { key: string; title: string; type: 'enum'; default: string; options: string[] }

/** 声明里 `objects` 的两种对象，样子在这里定，脚本里 `seg` / `rect` 的 kind 参数是它在清单里的序号（#1315）。 */
export const OBJECT_KINDS = ['segment', 'rect'] as const satisfies readonly ObjectKind[]
export const OBJECT_EXTENDS = ['none', 'right'] as const
export type ObjectExtend = (typeof OBJECT_EXTENDS)[number]

/**
 * 一种对象的样子：segment 是线段（color 是线色，width 线宽，extend 是没 stop 之前要不要一直延伸到图的右边），
 * rect 是区间框（color 是边色与填充色，width 边宽，opacity 填充的不透明度，text 框里的字）。extend 只 segment 有，opacity、text 只 rect 有。
 */
export type ScriptObjectDef = {
  title: string
  kind: ObjectKind
  color: string
  width: number
  dashed: boolean
  extend?: ObjectExtend
  opacity?: number
  text?: string
}

/** 仓位规模（照 Pine strategy() 的 default_qty_type）：固定数量、权益的百分比、固定金额。 */
export const STRATEGY_QTY_TYPES = ['fixed', 'percent_of_equity', 'cash'] as const
export type StrategyQtyType = (typeof STRATEGY_QTY_TYPES)[number]

/**
 * 策略的设置（决策记录 2026-11-15「脚本策略接口」，照 Pine strategy() 的 initial_capital、commission_value（百分比）、slippage（跳数）、
 * default_qty_type / default_qty_value 的概念；默认值照 Pine v6 参考手册记的，待核对）。signals 是信号号的名字（`strategyEntry(i, …)` 的 i），报告与标记上写。
 */
export type ScriptStrategy = {
  initial_capital: number
  /** null 是没填，跟明写的 0（就是不收）不是一回事：没填的由回测按交易所的公开费率估。 */
  commission_percent: number | null
  slippage_ticks: number
  qty_type: StrategyQtyType
  qty_value: number
  signals: string[]
}

export type ScriptDefinition = {
  title: string
  /** 叠在主图上（价格坐标），否则开一格副图。 */
  overlay: boolean
  /** 第 i 个是 `out(i, 值)` 的那个槽。 */
  outputs: ScriptOutput[]
  inputs: ScriptInput[]
  /** 图例写这个指标的小数位，也是 marker 文字里 `{value}` 的小数位；没写是 undefined（图例跟价格精度，`{value}` 写最多 6 位有效数字）。 */
  precision?: number
  /** 下面三项没写时是 undefined（旧声明读出来跟以前一字不差）。 */
  fills?: ScriptFill[]
  levels?: ScriptLevel[]
  level_bands?: ScriptLevelBand[]
  objects?: ScriptObjectDef[]
  /** 写了就是策略脚本：加到图上即在回放撮合上跑出报告；没写是 undefined（指标）。 */
  strategy?: ScriptStrategy
  source: string
}

export type ScriptCheck = { ok: true; definition: ScriptDefinition } | { ok: false; problems: string[] }

export const MAX_SCRIPT_CHARS = 32_000
export const MAX_OUTPUTS = 16
export const MAX_INPUTS = 16
export const MAX_FILLS = 8
export const MAX_LEVELS = 8
export const MAX_LEVEL_BANDS = 4
/** 声明里最多几种对象（每种同时最多 MAX_OBJECTS 个，见 protocol.ts）。 */
export const MAX_OBJECT_KINDS = 8
/** 对象的线宽（边宽）范围，CSS 像素。 */
export const MAX_OBJECT_WIDTH = 4
/** 区间框填充的默认不透明度：边是实色，填充淡一点才看得见框里的 K 线。 */
export const RECT_OPACITY = 0.15
/** 按根着色的调色板最多几色。 */
export const MAX_PALETTE = 8
/** 策略的默认值（照 Pine v6 strategy() 的默认：初始资金 1,000,000、数量 1 手、手续费与滑点 0；待核对）。 */
export const STRATEGY_DEFAULTS = {
  initial_capital: 1_000_000,
  commission_percent: 0,
  slippage_ticks: 0,
  qty_type: 'fixed',
  qty_value: 1,
} as const satisfies Omit<ScriptStrategy, 'signals'>
/** 初始资金的上限（1e12）：再大 Dec 也算得了，但没有真实账户这么大，多半是写错了。 */
export const MAX_CAPITAL = 1e12
/** 手续费百分比的上限：10%，没有交易所收这么多，再大多半是把小数当成了百分比。 */
export const MAX_COMMISSION_PERCENT = 10
/** 滑点跳数的上限：100 跳（起步值，待定；Pine 没写上限）。 */
export const MAX_SLIPPAGE_TICKS = 100
/** 信号名最多几个（信号号 0 到 MAX_SIGNALS - 1 有名字，别的写成 #号）。 */
export const MAX_SIGNALS = 16
const FILL_OPACITY = 0.15
const LEVEL_BAND_OPACITY = 0.1
/** 按根背景的默认不透明度：整块图都涂，要淡才不盖住 K 线（照 Pine bgcolor 常用的九成透明）。 */
const BACKGROUND_OPACITY = 0.1
/** 填充的边只能是这几种槽：画成线的，或不画的（none）。 */
const FILL_EDGES: readonly OutputKind[] = ['line', 'step', 'none']
const MAX_TITLE = 64
const UNBOUNDED = 1e9
const MAX_OPTIONS = 16
// 参数的键存进图层的参数表（键最长 32、字符串值最长 32，见 panels/kit/config.ts 的 isLayerParams）；下面这些开头的留给各处的颜色参数。
const RESERVED_PREFIXES = ['color_', 'fill_', 'level_', 'lband_', 'obj_']
const KEY = /^[a-z][a-z0-9_]{0,23}$/i
const isOption = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 32

/** 第 index 个输出的颜色在图层参数表里的键（图层设置里改线的颜色，照 TradingView 的「样式」）。 */
export const outputColorKey = (index: number) => `color_${index}`
/** 第 index 个填充、水平线、水平区间的颜色键（同上，进图层设置的样式页）。 */
export const fillColorKey = (index: number) => `fill_${index}`
export const levelColorKey = (index: number) => `level_${index}`
export const levelBandColorKey = (index: number) => `lband_${index}`
/** 第 index 种对象的颜色键。 */
export const objectColorKey = (index: number) => `obj_${index}`
/** 第 index 个输出的调色板第 slot 色的键（`color_<i>_<j>`）。参数的键不许以 color_ 开头（见 RESERVED_PREFIXES），所以不会跟参数混；
 * 也不会跟 `color_<i>` 混：多出来的这一段下划线把两种键分开（第 1 个输出的第 2 色是 color_1_2，第 12 个输出自己的颜色是 color_12）。 */
export const paletteColorKey = (index: number, slot: number) => `color_${index}_${slot}`
// 颜色只收 #rrggbb：图层设置里的取色器只认这一种（改线的颜色时从它开始）。
const COLOR = /^#[0-9a-f]{6}$/i

const isColor = (value: unknown): value is string => typeof value === 'string' && COLOR.test(value)
/** none、background、paint、candles 的输出没写颜色时的占位（它们没有单一颜色，也不进样式页）。 */
const NONE_COLOR = '#808080'

const isTitle = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_TITLE

// 词表：声明里每个字段一行（名字、适用于哪些 kind、读取与校验、一句给 Agent 的说明）。校验（checkScript）与给 Agent 的说明（agent-guide.ts）
// 都只从这两张表读，加一个词只在表里加一行（外加 ScriptOutput / ScriptDefinition 里的类型字段）。
// 校验的顺序就是表的顺序：要引用别的字段的词（顶层词读 record，输出词读 at.outputs），放在它引用的词后面；说明按词列出，取值、上限从上面的常量读，跟校验永远对得上。
export type WordRead<T> = { value?: T; problems: string[] }
type OutputAt = { index: number; outputs: unknown[] }
export type OutputWord = {
  name: string
  /** 适用于哪些 kind；'all' 是每种都能用。 */
  kinds: readonly OutputKind[] | 'all'
  note: string
  read: (raw: unknown, at: OutputAt) => WordRead<unknown>
}
export type DefinitionWord = {
  name: string
  note: string
  /** record 是整份原始定义对象（未校验的原始值），要引用别的字段的词用它。 */
  read: (raw: unknown, record: Record<string, unknown>) => WordRead<unknown>
}

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** 可不写的清单词：没写是 undefined（items 为空、没有报错）；写了要是最多 max 项、每项是对象的数组。 */
function readList(name: string, raw: unknown, max: number): { items?: Record<string, unknown>[]; problems: string[] } {
  if (raw === undefined) return { problems: [] }
  if (!Array.isArray(raw) || raw.length > max || raw.some((item) => asRecord(item) !== item))
    return { problems: [t`${name} 要是最多 ${max} 项的清单，每项是一个对象`] }
  return { items: raw as Record<string, unknown>[], problems: [] }
}

function readColor(raw: unknown, where: string, problems: string[]): string {
  if (isColor(raw)) return raw
  problems.push(t`${where}.color 要是 #rrggbb 形式的颜色（如 #e85a12）`)
  return NONE_COLOR
}

function readOpacity(raw: unknown, fallback: number, where: string, problems: string[]): number {
  if (raw === undefined) return fallback
  if (typeof raw === 'number' && raw >= 0 && raw <= 1) return raw
  problems.push(t`${where}.opacity 要是 0 到 1 的数（默认 ${fallback}）`)
  return fallback
}

/** 数，或 "@key"：key 要是 inputs 里 int 或 float 的参数（bool、enum 和没有的 key 都不行）。 */
function readBound(raw: unknown, field: string, where: string, record: Record<string, unknown>, problems: string[]) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.startsWith('@')) {
    const key = raw.slice(1)
    const inputs = Array.isArray(record.inputs) ? record.inputs : []
    const target = inputs.map(asRecord).find((input) => input.key === key)
    if (target?.type === 'int' || target?.type === 'float') return raw
  }
  problems.push(t`${where}.${field} 要是数，或 "@参数key"（key 要是 inputs 里 int 或 float 的参数）`)
  return 0
}

/* oxlint-disable katana-i18n/no-cjk-literal -- note 是发给 Agent 的格式说明、不是界面文案（同 agent-guide.ts），不随界面语言变 */
/** 按根着色、平移只对会画的输出有意义（none 不画）；以后加的会画的 kind 自动算进来。 */
const DRAWN_KINDS: readonly OutputKind[] = OUTPUT_KINDS.filter((kind) => kind !== 'none')
/** 这两种自己的值就是调色板的下标（涂背景、涂 K 线），不画线，没有 color，也不能 color_by。 */
const PALETTE_KINDS: readonly OutputKind[] = ['background', 'paint']
const COLOR_BY_KINDS = DRAWN_KINDS.filter((kind) => !PALETTE_KINDS.includes(kind))
const COLORLESS_KINDS: readonly OutputKind[] = ['none', ...PALETTE_KINDS, 'candles']

/** shape、position、text 只对 marker 有意义。 */
const MARKER_KINDS: readonly OutputKind[] = ['marker']

/** ohlc 只对 candles 有意义。 */
const CANDLES_KINDS: readonly OutputKind[] = ['candles']

/** opacity 只对 background 有意义（paint 涂的是 K 线本身，不带透明度）。 */
const BACKGROUND_KINDS: readonly OutputKind[] = ['background']

export const OUTPUT_WORDS: readonly OutputWord[] = [
  {
    name: 'title',
    kinds: 'all',
    note: `名字，1 到 ${MAX_TITLE} 个字（图例、数据窗口和报错里用）`,
    read: (raw, { index }) =>
      isTitle(raw)
        ? { value: raw.trim(), problems: [] }
        : { problems: [t`输出 ${index} 的 title 要是 1 到 ${MAX_TITLE} 个字的名字`] },
  },
  {
    name: 'kind',
    kinds: 'all',
    note:
      `画法，${OUTPUT_KINDS.join('|')}（marker 在有值的那根上画一个标记，样子见 shape、position、text；none 不画、不进图例，只当数据给 fills 当边；` +
      'background 按根涂主图的竖条底色，paint 按根给 K 线涂色，这两种的值是 colors 的下标，四舍五入取整，没有值或不在 colors 里的那根不涂，' +
      '几个 background（paint）在同一根都有值时序号大的盖住序号小的，它们不进图例、没有 color；' +
      'candles 把一组开高低收画成 K 线，本槽的值是收，开、高、低在 ohlc 指的三个 none 槽里，常用在副图，如平均 K 线）',
    read: (raw, { index }) =>
      OUTPUT_KINDS.includes(raw as OutputKind)
        ? { value: raw, problems: [] }
        : { problems: [t`输出 ${index} 的 kind 只能是 ${OUTPUT_KINDS.join(', ')}`] },
  },
  {
    name: 'color',
    kinds: 'all',
    note:
      '颜色，#rrggbb（kind 是 none、background、paint 时不用，可以不写；candles 按收 ≥ 开用涨跌色，也可以不写，' +
      '给了 color_by 时只在那一根没有值或下标不在 colors 里才用它）',
    read: (raw, { index, outputs }) => {
      if (isColor(raw)) return { value: raw, problems: [] }
      const kind = (outputs[index] as { kind?: unknown } | undefined)?.kind
      if (raw === undefined && COLORLESS_KINDS.includes(kind as OutputKind)) return { value: NONE_COLOR, problems: [] }
      return { problems: [t`输出 ${index} 的 color 要是 #rrggbb 形式的颜色（如 #e85a12）`] }
    },
  },
  {
    name: 'color_by',
    kinds: COLOR_BY_KINDS,
    note:
      '按根着色（可不写，要和 colors 一起给）：值是 outputs 的序号，指向的那个槽这一根的值四舍五入取整后是 colors 的下标；' +
      '那一根没有值（NaN）或下标不在 colors 里，就用 color。不能指向自己；kind 是 none 的输出不画，不能写。' +
      '被指向的槽什么 kind 都行，通常是一个 none 槽，脚本往里写 0、1、2…（如「比上一根高写 1，否则写 0」）',
    read: (raw, { index, outputs }) => {
      if (raw === undefined) return { problems: [] }
      if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw >= outputs.length)
        return {
          problems: [t`输出 ${index} 的 color_by 要是 outputs 里某个输出的序号（0 到 ${outputs.length - 1} 的整数）`],
        }
      if (raw === index) return { problems: [t`输出 ${index} 的 color_by 不能指向自己`] }
      if (asRecord(outputs[index]).colors === undefined)
        return { problems: [t`输出 ${index} 给了 color_by，还要给 colors（调色板）`] }
      return { value: raw, problems: [] }
    },
  },
  {
    name: 'colors',
    kinds: DRAWN_KINDS,
    note:
      `调色板，1 到 ${MAX_PALETTE} 个 #rrggbb 的颜色。background、paint 必须给（自己的值就是下标）；别的 kind 可不写，要和 color_by 一起给。` +
      '每一色在图层设置的样式页里改（只重画、不重跑脚本）',
    read: (raw, { index, outputs }) => {
      const item = asRecord(outputs[index])
      const own = PALETTE_KINDS.includes(item.kind as OutputKind)
      if (raw === undefined) {
        if (!own) return { problems: [] }
        const kind = item.kind as string
        return { problems: [t`输出 ${index} 的 kind 是 ${kind}，要给 colors（调色板，1 到 ${MAX_PALETTE} 个颜色）`] }
      }
      if (!own && item.color_by === undefined)
        return { problems: [t`输出 ${index} 给了 colors，还要给 color_by（按哪个槽的值取色）`] }
      if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PALETTE || !raw.every(isColor))
        return { problems: [t`输出 ${index} 的 colors 要有 1 到 ${MAX_PALETTE} 个 #rrggbb 形式的颜色`] }
      return { value: [...raw], problems: [] }
    },
  },
  {
    name: 'shape',
    kinds: MARKER_KINDS,
    note: `标记的形状（可不写，默认 circle），${MARKER_SHAPES.join('|')}；label 是带尖角、里面写字的标签框，别的形状有 text 时字写在形状外侧`,
    read: (raw, { index }) =>
      raw === undefined
        ? { problems: [] }
        : MARKER_SHAPES.includes(raw as MarkerShape)
          ? { value: raw, problems: [] }
          : { problems: [t`输出 ${index} 的 shape 只能是 ${MARKER_SHAPES.join(', ')}`] },
  },
  {
    name: 'position',
    kinds: MARKER_KINDS,
    note:
      `标记画在哪（可不写，默认 price），${MARKER_POSITIONS.join('|')}：price 是值所在的价格处（值是价格）；` +
      'above、below 是这一根 K 线的高点之上、低点之下，这时只看这一根有没有值（有限的数就画），值是多少不影响位置，但可以用 {value} 写出来',
    read: (raw, { index }) =>
      raw === undefined
        ? { problems: [] }
        : MARKER_POSITIONS.includes(raw as MarkerPosition)
          ? { value: raw, problems: [] }
          : { problems: [t`输出 ${index} 的 position 只能是 ${MARKER_POSITIONS.join(', ')}`] },
  },
  {
    name: 'text',
    kinds: MARKER_KINDS,
    note:
      `标记上的字（可不写），1 到 ${MAX_TEXT} 个字；文字里的 {value} 换成这一槽这一根的值，小数位按顶层的 precision，` +
      '没写 precision 时最多 6 位有效数字、去掉末尾的 0（如 97123.456789 写 97123.5）。形态名用固定文字，价位用 {value}',
    read: (raw, { index }) =>
      raw === undefined
        ? { problems: [] }
        : typeof raw === 'string' && Array.from(raw).length >= 1 && Array.from(raw).length <= MAX_TEXT
          ? { value: raw, problems: [] }
          : { problems: [t`输出 ${index} 的 text 要是 1 到 ${MAX_TEXT} 个字的文字`] },
  },
  {
    name: 'ohlc',
    kinds: CANDLES_KINDS,
    note:
      '必须给：[开的槽, 高的槽, 低的槽]，三个 outputs 的序号，三个槽都必须是 kind 为 none 的输出（脚本往里写开、高、低），' +
      '不能指向自己；本槽自己的值是收。某一根的四个值缺任何一个（NaN），那一根不画。' +
      '没给 color_by 时按收 ≥ 开用涨跌色（跟主图 K 线一样）；给了 color_by 和 colors 就按调色板整根着色。用作 ohlc 的 none 槽不进图例',
    read: (raw, { index, outputs }) => {
      if (raw === undefined && asRecord(outputs[index]).kind !== 'candles') return { problems: [] }
      const last = outputs.length - 1
      const shape = t`输出 ${index} 的 ohlc 要是 [开的槽, 高的槽, 低的槽]：三个 outputs 的序号（0 到 ${last} 的整数）`
      if (
        !Array.isArray(raw) ||
        raw.length !== 3 ||
        !raw.every((slot) => typeof slot === 'number' && Number.isInteger(slot))
      )
        return { problems: [shape] }
      const slots = raw as number[]
      if (slots.some((slot) => slot < 0 || slot >= outputs.length)) return { problems: [shape] }
      if (slots.includes(index)) return { problems: [t`输出 ${index} 的 ohlc 不能指向自己`] }
      const bad = slots.find((slot) => asRecord(outputs[slot]).kind !== 'none')
      if (bad !== undefined)
        return {
          problems: [t`输出 ${index} 的 ohlc 指向的输出 ${bad} 不是 none（开、高、低要放在 kind 为 none 的输出里）`],
        }
      return { value: [slots[0], slots[1], slots[2]], problems: [] }
    },
  },
  {
    name: 'opacity',
    kinds: BACKGROUND_KINDS,
    note:
      `背景的不透明度（可不写，默认 ${BACKGROUND_OPACITY}），0 到 1 的数：调色板的颜色按它合成半透明的竖条底色，` +
      '背景铺满整块图，太实会盖住 K 线，所以默认很淡。paint 不带透明度',
    read: (raw, { index, outputs }) => {
      if (raw === undefined)
        return asRecord(outputs[index]).kind === 'background'
          ? { value: BACKGROUND_OPACITY, problems: [] }
          : { problems: [] }
      return typeof raw === 'number' && raw >= 0 && raw <= 1
        ? { value: raw, problems: [] }
        : { problems: [t`输出 ${index} 的 opacity 要是 0 到 1 的数（默认 ${BACKGROUND_OPACITY}）`] }
    },
  },
  {
    name: 'offset',
    kinds: DRAWN_KINDS,
    note:
      `平移（可不写，默认 0），-${MAX_OFFSET} 到 ${MAX_OFFSET} 的整数：画的时候把这个输出整体往右（正）或往左（负）挪几根，不改脚本算的值；` +
      '线类、柱类、圆点翻译成平移，marker、background、paint 把每一根的位置加上它，挪出 K 线范围的丢掉；color_by 取挪之前那一根的颜色，跟着一起挪。' +
      '用途：枢轴高低点这类要等右边 N 根才能确认的标记，脚本只能在确认的那一根写值，写 offset: -N 就画回枢轴那一根（N 是确认要等的根数）；' +
      '一目均衡表的云往右挪写正数。offset 是常数，不能绑参数：脚本里的 N 来自参数时，参数改了要同时改 offset。fills 的两条边 offset 必须相同',
    read: (raw, { index }) =>
      raw === undefined
        ? { problems: [] }
        : typeof raw === 'number' && Number.isInteger(raw) && Math.abs(raw) <= MAX_OFFSET
          ? { value: raw, problems: [] }
          : { problems: [t`输出 ${index} 的 offset 要是 -${MAX_OFFSET} 到 ${MAX_OFFSET} 的整数`] },
  },
]

export const DEFINITION_WORDS: readonly DefinitionWord[] = [
  {
    name: 'title',
    note: `指标的名字，1 到 ${MAX_TITLE} 个字`,
    read: (raw) =>
      isTitle(raw) ? { value: raw.trim(), problems: [] } : { problems: [t`title 要是 1 到 ${MAX_TITLE} 个字的名字`] },
  },
  {
    name: 'overlay',
    note: 'true（默认）叠在主图上，用价格坐标；数值不是价格（如震荡指标）写 false，开一格副图',
    read: (raw) =>
      raw === undefined || typeof raw === 'boolean'
        ? { value: raw !== false, problems: [] }
        : { problems: [t`overlay 要是 true 或 false`] },
  },
  {
    name: 'source',
    note: '脚本的 AssemblyScript 源码（JSON 字符串，换行写 \\n）',
    read: (raw) =>
      typeof raw === 'string' && raw.trim() !== ''
        ? { value: raw, problems: [] }
        : { problems: [t`source 要是脚本的源码`] },
  },
  {
    name: 'outputs',
    note: `输出清单，1 到 ${MAX_OUTPUTS} 个，第 i 个对应 out(i, …)；每项的词见下`,
    read: (raw) => {
      if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_OUTPUTS)
        return { problems: [t`outputs 要有 1 到 ${MAX_OUTPUTS} 个输出`] }
      const problems: string[] = []
      const value = raw.map((output: unknown, index) => {
        const item = (typeof output === 'object' && output !== null ? output : {}) as Record<string, unknown>
        const read: Record<string, unknown> = {}
        for (const word of OUTPUT_WORDS) {
          // 词只适用于某几种 kind 时，写在别的 kind 上一律拒绝（kind 本身不合规时由 kind 词报，这里不重复）。
          const kind = item.kind as OutputKind
          if (
            word.kinds !== 'all' &&
            item[word.name] !== undefined &&
            OUTPUT_KINDS.includes(kind) &&
            !word.kinds.includes(kind)
          ) {
            const kinds = word.kinds.join('、')
            const field = word.name
            problems.push(t`输出 ${index} 的 ${field} 不能写：kind 是 ${kind}，这个词只用于 ${kinds}`)
            continue
          }
          const result = word.read(item[word.name], { index, outputs: raw })
          problems.push(...result.problems)
          if (result.value !== undefined) read[word.name] = result.value
        }
        return read
      })
      return { value, problems }
    },
  },
  {
    name: 'inputs',
    note:
      `参数清单（可不写），最多 ${MAX_INPUTS} 个，第 i 个用 input(i: i32): f64 读；每个 { "key"（英文名）, "title", "type", "default", … }，` +
      `type 是 ${INPUT_TYPES.join('|')}：int、float 可给 min、max、step；bool 读到 1 或 0；enum 给 options（字符串清单），读到选中项的序号。` +
      '周期、倍数、开关这类用户可能想调的数写成参数，不写死',
    read: (raw) => {
      const problems: string[] = []
      const value = checkInputs(raw, problems)
      return { value, problems }
    },
  },
  {
    name: 'precision',
    note:
      `小数位（可不写），0 到 ${MAX_PRECISION} 的整数：图例写这个指标的值时的小数位，也是标记文字里 {value} 的小数位；` +
      '不写时图例跟价格的小数位，{value} 写最多 6 位有效数字',
    read: (raw) =>
      raw === undefined
        ? { problems: [] }
        : typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= MAX_PRECISION
          ? { value: raw, problems: [] }
          : { problems: [t`precision 要是 0 到 ${MAX_PRECISION} 的整数`] },
  },
  {
    name: 'fills',
    note:
      `两线之间的填充（可不写），最多 ${MAX_FILLS} 个；每个 { "from", "to"（outputs 的序号，只能是 ${FILL_EDGES.join('、')} 的槽）, ` +
      `"color"（#rrggbb）, "opacity"?（0 到 1，默认 ${FILL_OPACITY}） }。颜色在图层设置的样式页里改`,
    read: (raw, record) => {
      const list = readList('fills', raw, MAX_FILLS)
      if (!list.items) return { problems: list.problems }
      const outputs = Array.isArray(record.outputs) ? record.outputs : []
      const problems = list.problems
      const value = list.items.map((item, index): ScriptFill => {
        const edge = (field: 'from' | 'to') => {
          const slot = item[field]
          const kind = typeof slot === 'number' ? (outputs[slot] as { kind?: unknown } | undefined)?.kind : undefined
          if (!FILL_EDGES.includes(kind as OutputKind)) {
            const kinds = FILL_EDGES.join(', ')
            problems.push(t`fills[${index}].${field} 要是 outputs 里 ${kinds} 的那个输出的序号`)
          }
          return slot as number
        }
        const from = edge('from')
        const to = edge('to')
        // 两条边平移得一样才填得对；没写（或 none，不能写）是 0。写得不合规的由 offset 词报，这里只比合规的。
        const shift = (slot: number) => {
          const offset = (outputs[slot] as { offset?: unknown } | undefined)?.offset ?? 0
          return Number.isInteger(offset) ? (offset as number) : null
        }
        const [fromShift, toShift] = [shift(from), shift(to)]
        if (fromShift !== null && toShift !== null && fromShift !== toShift) {
          const where = `fills[${index}]`
          problems.push(
            t`${where}.from 与 ${where}.to 指向的两个输出，offset 要相同（现在是 ${fromShift} 和 ${toShift}）`,
          )
        }
        const color = readColor(item.color, `fills[${index}]`, problems)
        const opacity = readOpacity(item.opacity, FILL_OPACITY, `fills[${index}]`, problems)
        return { from, to, color, opacity }
      })
      return { value, problems }
    },
  },
  {
    name: 'levels',
    note:
      `水平线（可不写），最多 ${MAX_LEVELS} 条；每条 { "value"（数，或 "@参数key"：指向 int、float 参数，图层设置里改它线就跟着动）, ` +
      '"color"（#rrggbb）, "dashed"?（true 画虚线） }。颜色在样式页里改',
    read: (raw, record) => {
      const list = readList('levels', raw, MAX_LEVELS)
      if (!list.items) return { problems: list.problems }
      const problems = list.problems
      const value = list.items.map((item, index): ScriptLevel => {
        const where = `levels[${index}]`
        const dashed = item.dashed === undefined ? false : item.dashed
        if (typeof dashed !== 'boolean') problems.push(t`${where}.dashed 要是 true 或 false`)
        return {
          value: readBound(item.value, 'value', where, record, problems),
          color: readColor(item.color, where, problems),
          dashed: dashed === true,
        }
      })
      return { value, problems }
    },
  },
  {
    name: 'level_bands',
    note:
      `水平区间（可不写，如 RSI 的 30 到 70 涂一块底色），最多 ${MAX_LEVEL_BANDS} 个；每个 { "from", "to"（都是数，或 "@参数key"，同 levels 的 value）, ` +
      `"color"（#rrggbb）, "opacity"?（0 到 1，默认 ${LEVEL_BAND_OPACITY}） }。颜色在样式页里改`,
    read: (raw, record) => {
      const list = readList('level_bands', raw, MAX_LEVEL_BANDS)
      if (!list.items) return { problems: list.problems }
      const problems = list.problems
      const value = list.items.map((item, index): ScriptLevelBand => {
        const where = `level_bands[${index}]`
        return {
          from: readBound(item.from, 'from', where, record, problems),
          to: readBound(item.to, 'to', where, record, problems),
          color: readColor(item.color, where, problems),
          opacity: readOpacity(item.opacity, LEVEL_BAND_OPACITY, where, problems),
        }
      })
      return { value, problems }
    },
  },
  {
    name: 'objects',
    note:
      `跨好几根的对象的种类（可不写），最多 ${MAX_OBJECT_KINDS} 种；每种 { "title", "kind"（${OBJECT_KINDS.join('|')}）, "color"（#rrggbb）, ` +
      `"width"?（1 到 ${MAX_OBJECT_WIDTH}，默认 1：线宽、边宽）, "dashed"?（true 画虚线）, ` +
      `"extend"?（只 segment：${OBJECT_EXTENDS.join('|')}，默认 none；right 是没 stop 之前一直延伸到图的右边）, ` +
      `"opacity"?（只 rect：0 到 1，默认 ${RECT_OPACITY}，填充的不透明度，边是实色）, "text"?（只 rect：框里写的字，1 到 ${MAX_TEXT} 个字） }。` +
      `第 i 种对应脚本里 seg / rect / stop / remove 的 kind 参数 i（每种同时最多 ${MAX_OBJECTS} 个，超了删最早建的）；` +
      '对象长什么样在这里定，脚本只给位置与价格，要两种颜色就声明两种（如供给框、需求框）。颜色在样式页里改。' +
      '写了 objects，outputs 里也得有至少一个输出（没有要画的数就写一个 kind 为 none 的）',
    read: (raw) => {
      const list = readList('objects', raw, MAX_OBJECT_KINDS)
      if (!list.items) return { problems: list.problems }
      const problems = list.problems
      const value = list.items.map((item, index): ScriptObjectDef => {
        const where = `objects[${index}]`
        const kind = item.kind as ObjectKind
        const known = OBJECT_KINDS.includes(kind)
        if (!known) problems.push(t`${where}.kind 只能是 ${OBJECT_KINDS.join(', ')}`)
        // 词只适用于某一种对象时，写在另一种上一律拒绝（kind 本身不合规时由 kind 报，这里不重复）。
        const takes = (field: string, want: ObjectKind) => {
          if (kind === want) return true
          if (known && item[field] !== undefined)
            problems.push(t`${where}.${field} 不能写：kind 是 ${kind}，这个词只用于 ${want}`)
          return false
        }
        const title = isTitle(item.title) ? item.title.trim() : ''
        if (title === '') problems.push(t`${where}.title 要是 1 到 ${MAX_TITLE} 个字的名字`)
        const color = readColor(item.color, where, problems)
        const width = item.width === undefined ? 1 : item.width
        if (typeof width !== 'number' || !(width >= 1 && width <= MAX_OBJECT_WIDTH))
          problems.push(t`${where}.width 要是 1 到 ${MAX_OBJECT_WIDTH} 的数（默认 1）`)
        const dashed = item.dashed === undefined ? false : item.dashed
        if (typeof dashed !== 'boolean') problems.push(t`${where}.dashed 要是 true 或 false`)
        const result: ScriptObjectDef = {
          title,
          kind,
          color,
          width: typeof width === 'number' ? width : 1,
          dashed: dashed === true,
        }
        if (takes('extend', 'segment')) {
          const extend = item.extend === undefined ? 'none' : item.extend
          if (OBJECT_EXTENDS.includes(extend as ObjectExtend)) result.extend = extend as ObjectExtend
          else problems.push(t`${where}.extend 只能是 ${OBJECT_EXTENDS.join(', ')}（默认 none）`)
        }
        if (takes('opacity', 'rect')) result.opacity = readOpacity(item.opacity, RECT_OPACITY, where, problems)
        if (takes('text', 'rect') && item.text !== undefined) {
          const text = item.text
          if (typeof text === 'string' && Array.from(text).length >= 1 && Array.from(text).length <= MAX_TEXT)
            result.text = text
          else problems.push(t`${where}.text 要是 1 到 ${MAX_TEXT} 个字的文字`)
        }
        return result
      })
      return { value, problems }
    },
  },
  {
    name: 'strategy',
    note:
      '策略设置（可不写；写了就是策略脚本，加到图上即在回放撮合上跑出策略报告，交易画在图上）：{ ' +
      `"initial_capital"?（初始资金，默认 ${STRATEGY_DEFAULTS.initial_capital}）, "commission_percent"?（每笔成交额的手续费百分比，0 到 ${MAX_COMMISSION_PERCENT}，默认 0）, ` +
      `"slippage_ticks"?（市价成交价往不利方向加的跳数，0 到 ${MAX_SLIPPAGE_TICKS} 的整数，默认 0）, "qty_type"?（${STRATEGY_QTY_TYPES.join('|')}，默认 fixed）, ` +
      `"qty_value"?（fixed 是数量，percent_of_equity 是权益的百分比，cash 是金额，默认 1）, "signals"?（信号名，最多 ${MAX_SIGNALS} 个，第 i 个是信号号 i 的名字） }。` +
      '脚本里 strategyEntry(信号号, 方向 1 多 / -1 空, 数量 0 用默认) 进场，strategyClose(信号号) 平那一笔，strategyCloseAll() 全平；' +
      '只有一个净仓位：同向再进忽略，反向进场先平再开；第 i 根收盘时调的在第 i+1 根开盘按市价成交',
    read: (raw) => {
      if (raw === undefined) return { problems: [] }
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { problems: [t`strategy 要是一个对象`] }
      const item = raw as Record<string, unknown>
      const problems: string[] = []
      const number = (field: keyof typeof STRATEGY_DEFAULTS, min: number, max: number, integer = false): number => {
        const value = item[field] === undefined ? STRATEGY_DEFAULTS[field] : item[field]
        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < min ||
          value > max ||
          (integer && !Number.isInteger(value))
        ) {
          problems.push(
            integer
              ? t`strategy.${field} 要是 ${min} 到 ${max} 的整数`
              : t`strategy.${field} 要是 ${min} 到 ${max} 的数`,
          )
          return STRATEGY_DEFAULTS[field] as number
        }
        return value
      }
      const initial = number('initial_capital', 1, MAX_CAPITAL)
      const commission = number('commission_percent', 0, MAX_COMMISSION_PERCENT)
      const slippage = number('slippage_ticks', 0, MAX_SLIPPAGE_TICKS, true)
      const qtyType = item.qty_type === undefined ? STRATEGY_DEFAULTS.qty_type : item.qty_type
      if (!STRATEGY_QTY_TYPES.includes(qtyType as StrategyQtyType))
        problems.push(t`strategy.qty_type 只能是 ${STRATEGY_QTY_TYPES.join(', ')}`)
      const qtyValue = item.qty_value === undefined ? STRATEGY_DEFAULTS.qty_value : item.qty_value
      const qtyMax = qtyType === 'percent_of_equity' ? 100 : MAX_CAPITAL
      if (typeof qtyValue !== 'number' || !Number.isFinite(qtyValue) || qtyValue <= 0 || qtyValue > qtyMax)
        problems.push(t`strategy.qty_value 要是大于 0、不超过 ${qtyMax} 的数`)
      const signals = item.signals === undefined ? [] : item.signals
      if (!Array.isArray(signals) || signals.length > MAX_SIGNALS || !signals.every(isTitle))
        problems.push(t`strategy.signals 要是最多 ${MAX_SIGNALS} 个名字（每个 1 到 ${MAX_TITLE} 个字）`)
      const value: ScriptStrategy = {
        initial_capital: initial,
        commission_percent: item.commission_percent === undefined ? null : commission,
        slippage_ticks: slippage,
        qty_type: qtyType as StrategyQtyType,
        qty_value: typeof qtyValue === 'number' ? qtyValue : STRATEGY_DEFAULTS.qty_value,
        signals: Array.isArray(signals) ? (signals as string[]).map((name) => String(name).trim()) : [],
      }
      return { value, problems }
    },
  },
]
/* oxlint-enable katana-i18n/no-cjk-literal */

/** 信号号的名字：声明里给了用它，没给写成 #号。 */
export const signalName = (strategy: { signals: readonly string[] }, signal: number): string =>
  strategy.signals[signal] ?? `#${signal}`

/** 按表的顺序逐词读 record，返回读到的值与全部报错。 */
export function readWords(
  words: readonly DefinitionWord[],
  record: Record<string, unknown>,
): { read: Record<string, unknown>; problems: string[] } {
  const problems: string[] = []
  const read: Record<string, unknown> = {}
  for (const word of words) {
    const result = word.read(record[word.name], record)
    problems.push(...result.problems)
    if (result.value !== undefined) read[word.name] = result.value
  }
  return { read, problems }
}

export function checkScript(value: unknown): ScriptCheck {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, problems: [t`定义要是一个对象`] }
  const { read, problems } = readWords(DEFINITION_WORDS, value as Record<string, unknown>)
  if (problems.length > 0) return { ok: false, problems }
  return { ok: true, definition: read as ScriptDefinition }
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function checkInputs(value: unknown, problems: string[]): ScriptInput[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_INPUTS) {
    problems.push(t`inputs 要是最多 ${MAX_INPUTS} 个参数的清单`)
    return []
  }
  const seen = new Set<string>()
  return value.flatMap((input: unknown, index): ScriptInput[] => {
    const item = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
    const before = problems.length
    const key = item.key
    if (
      typeof key !== 'string' ||
      !KEY.test(key) ||
      RESERVED_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
      seen.has(key)
    )
      problems.push(
        t`参数 ${index} 的 key 要是不重复的英文名（字母开头，最多 24 个字母、数字或下划线，不用 color_、fill_、level_、lband_、obj_ 开头）`,
      )
    else seen.add(key)
    if (!isTitle(item.title)) problems.push(t`参数 ${index} 的 title 要是 1 到 ${MAX_TITLE} 个字的名字`)
    const type = item.type as InputType
    if (!INPUT_TYPES.includes(type)) {
      problems.push(t`参数 ${index} 的 type 只能是 ${INPUT_TYPES.join(', ')}`)
      return []
    }
    if (type === 'bool') {
      if (typeof item.default !== 'boolean') problems.push(t`参数 ${index} 的 default 要是 true 或 false`)
      return problems.length > before
        ? []
        : [{ key: key as string, title: (item.title as string).trim(), type, default: item.default as boolean }]
    }
    if (type === 'enum') {
      const options = item.options
      if (!Array.isArray(options) || options.length < 2 || options.length > MAX_OPTIONS || !options.every(isOption))
        problems.push(t`参数 ${index} 的 options 要有 2 到 ${MAX_OPTIONS} 项，每项 1 到 32 个字`)
      else if (typeof item.default !== 'string' || !options.includes(item.default))
        problems.push(t`参数 ${index} 的 default 要是 options 里的一项`)
      return problems.length > before
        ? []
        : [
            {
              key: key as string,
              title: (item.title as string).trim(),
              type,
              default: item.default as string,
              options: options as string[],
            },
          ]
    }
    const min = item.min === undefined ? -UNBOUNDED : item.min
    const max = item.max === undefined ? UNBOUNDED : item.max
    const step = item.step === undefined ? (type === 'int' ? 1 : 0.1) : item.step
    if (!isNumber(item.default)) problems.push(t`参数 ${index} 的 default 要是数`)
    else if (type === 'int' && !Number.isInteger(item.default)) problems.push(t`参数 ${index} 的 default 要是整数`)
    if (!isNumber(min) || !isNumber(max) || min > max || !isNumber(step) || step <= 0)
      problems.push(t`参数 ${index} 的 min、max、step 要是数，min 不大于 max，step 大于 0`)
    else if (isNumber(item.default) && (item.default < min || item.default > max))
      problems.push(t`参数 ${index} 的 default 要在 min 与 max 之间`)
    return problems.length > before
      ? []
      : [
          {
            key: key as string,
            title: (item.title as string).trim(),
            type,
            default: item.default as number,
            min: min as number,
            max: max as number,
            step: step as number,
          },
        ]
  })
}

/** 存在图层上的是 JSON 文本。 */
export function parseScript(text: string): ScriptCheck {
  if (text.length > MAX_SCRIPT_CHARS) return { ok: false, problems: [t`定义太长（最多 ${MAX_SCRIPT_CHARS} 个字）`] }
  try {
    return checkScript(JSON.parse(text))
  } catch (error) {
    return { ok: false, problems: [t`不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`] }
  }
}
