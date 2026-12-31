// SPDX-License-Identifier: AGPL-3.0-only
// 分析组件的定义：A2UI 1.0 的组件清单（平铺、按 id 引用、id 为 root 的是根）加初始的数据模型（决策记录 0011）。
// 内置工具、Agent 给的、存下来的都是这个形状。渲染前先在这里挑一遍错，挑出来的不进渲染：
// 渲染器对这些情况只画一行英文的红字，说不清是哪一个组件错了。
import { msg } from '@lingui/core/macro'
import { KIT_NAMES, kitView } from './kit-views'
import { callName, isCall, isRecord, legacyBinding, pathOf, platformData } from './binding'
import { HEADLINE_FORMATS, HEADLINE_TONES } from './headline'
import { checkPlotSpec } from './plot-spec'
import { checkSteps } from './transform-steps'
import { listOf, type Problem } from '../i18n/problem'

export type AnalysisComponent = { id: string; component: string } & Record<string, unknown>

/**
 * dataModel 里放参数（周期、根数、品种清单），不放数据：显示的数只来自平台函数。
 * /symbol 由宿主写：面板所在联动组的品种（没有就是空的），定义里写了也会被盖掉。
 */
export type AnalysisDefinition = {
  title: string
  /** 这份工具想表达什么（可选，决策记录 0059）；shapes.ts 的 INTENT_VIEWS 列每一类能画的组件。 */
  intent?: Intent
  components: AnalysisComponent[]
  dataModel?: Record<string, unknown>
}

/**
 * 工具的意图：按要表达的关系分九类，照 FT Visual Vocabulary（Financial Times 图表组：偏离、相关、排名、分布、随时间变化、量级、占比、空间、流向；
 * 2026-11-21 经第三方转述核对类名，原始 PDF 没读到，细则待核对）。意图是提示，不约束用哪些组件。
 */
export const INTENTS = [
  'deviation',
  'correlation',
  'ranking',
  'distribution',
  'change',
  'magnitude',
  'partToWhole',
  'spatial',
  'flow',
] as const
export type Intent = (typeof INTENTS)[number]

export type DefinitionCheck = { ok: true; definition: AnalysisDefinition } | { ok: false; problems: Problem[] }

/** 一份定义最多多大：几个读数、一张表、两三张图是几 KB，远超这个就不是分析组件了。 */
export const MAX_DEFINITION_CHARS = 64_000
export const MAX_COMPONENTS = 200

/**
 * 目录里的组件名：定义校验用（目录外的组件不进渲染）。跟 katana-catalog.tsx 登记的组件一一对应（测试钉住）；
 * 写在这里不写在目录里，是因为对话里的工具卡也要校验，不该为了一张名单把 A2UI 那一摊拉进首屏。
 */
export const COMPONENT_NAMES: readonly string[] = [
  'Column',
  'Row',
  'Grid',
  'Sidebar',
  'Text',
  'Headline',
  'Readout',
  'Table',
  'GroupedList',
  'FilterPills',
  'SegmentBar',
  'Gauge',
  'Sparkline',
  'Histogram',
  'BarList',
  'Feed',
  'AiInsightCard',
  'Series',
  'Treemap',
  'Waterfall',
  'Badge',
  'Plot',
  'NumberInput',
  'TextInput',
  'Select',
  'Ladder',
  'Timeline',
  'Attribution',
  'DateRange',
  'Calendar',
  'Rating',
  'Button',
  'MarketPulse',
  'ThemeCards',
  'LimitTimeline',
  'ScoreCycle',
  'Sentiment',
  'EmotionRadar',
  'RpsBoard',
  'FearGreedBoard',
  'BoardRotation',
  'MoneyShift',
  'LadderReplay',
  'BoardQuadrant',
  'BoardMembers',
  'NextSeal',
  'AuctionHold',
  'NearLimit',
  'MarketHead',
  'ThemeLanes',
  'SealOutcome',
  'BoardStrength',
  'FormulaScreen',
  'Financials',
  'LimitDesk',
  'TurnoverForecast',
  'SealBook',
  'DeskFocus',
  'PrevSealed',
  'RecapHead',
  'EmotionCurves',
  'CnEvents',
  'DailyDigest',
  'CloseCompare',
  'KeyNews',
  'BullHistory',
  'ReminderList',
  'ThemePool',
  'AuctionDesk',
  'AuctionScore',
  'IntradaySignals',
  'SpeedBoard',
  'QuotesGrid',
  'MinuteSignals',
  // 指数页（#2661）
  'Candles',
  'Intraday',
  ...KIT_NAMES,
]

// 能取到东西的地址：http(s):// 或协议相对的 //host.tld（照 OpenAlgo 的 render_ui，2026-10-09 读自其源码）。
// 分析组件不取任何外部地址，数据只走平台函数。
const URL = /https?:\/\/|\/\/[^\s/]*\.[a-z]/i

/** 文字里有没有网址（同一条正则）：定义整份查一遍；对话脚注的外部来源标题也用它挡掉。 */
export const hasUrl = (text: string): boolean => URL.test(text)

const isObject = isRecord

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const item of value) strings(item, out)
  else if (isObject(value))
    for (const key of Object.keys(value)) {
      out.push(key)
      strings(value[key], out)
    }
  return out
}

/**
 * 显示数据的属性：只许是平台函数调用（{ "@call", args }），不许写字面量，也不许绑到数据模型（数据模型由 Agent 写）。
 * 函数的参数可以是字面量或路径：那是品种、周期这类参数，不是显示的数。
 */
const DATA_PROPS: Readonly<Record<string, readonly string[]>> = {
  Readout: ['value'],
  Table: ['rows'],
  GroupedList: ['rows'],
  SegmentBar: ['rows'],
  Gauge: ['value'],
  BarList: ['rows'],
  Feed: ['rows'],
  AiInsightCard: ['rows'],
  Series: ['rows'],
  Treemap: ['rows'],
  Waterfall: ['rows'],
  Sparkline: ['values'],
  ThemeCards: ['rows'],
  LimitTimeline: ['rows'],
  Sentiment: ['score'],
  Candles: ['rows'],
  Intraday: ['rows'],
  BoardRotation: ['lines', 'rotation', 'rank'],
  MoneyShift: ['flow'],
  LadderReplay: ['ladder'],
  BoardQuadrant: ['days'],
  BoardMembers: ['rows'],
  NextSeal: ['ladder'],
  AuctionHold: ['queue'],
  NearLimit: ['near'],
  MarketHead: ['indices'],
  ThemeLanes: ['reasons'],
  SealOutcome: ['prev'],
  BoardStrength: ['boards'],
  FormulaScreen: ['hits', 'counts'],
  Financials: ['table'],
  LimitDesk: ['limitUp'],
  TurnoverForecast: ['rows'],
  SealBook: ['rows'],
  DeskFocus: ['themes'],
  PrevSealed: ['prev'],
  RecapHead: ['sentiment'],
  EmotionCurves: ['rows', 'members'],
  CnEvents: ['rows'],
  KeyNews: ['news'],
  BullHistory: ['rows', 'path'],
  ReminderList: ['rows'],
  ThemePool: ['rows'],
  AuctionDesk: ['rows'],
  AuctionScore: ['auction', 'base'],
  MinuteSignals: ['rows'],
  ScoreCycle: ['rows'],
}

/** 写了才查的显示数据的属性：Sparkline 画成 KPI 瓦片（display: tile，#669）时的数与变化、Series 的事件旗（#2423），写了就得来自平台函数。 */
const OPTIONAL_DATA_PROPS: Readonly<Record<string, readonly string[]>> = {
  Sparkline: ['value', 'change'],
  Series: ['events'],
  BoardRotation: ['index', 'relay', 'members', 'limitUp'],
  MoneyShift: ['members', 'stocks', 'limitUp'],
  LadderReplay: ['broken', 'changes', 'reasons'],
  BoardQuadrant: ['members'],
  NextSeal: ['reasons', 'before', 'beforeReasons'],
  AuctionHold: ['prev', 'ladder'],
  LimitDesk: ['broken', 'reasons', 'prevLimitUp'],
  TurnoverForecast: ['sentiment'],
  // 情绪温度的档位与今昨两张表（#3115）：今列、昨列与档名都从这里画，同 score 一样只许来自平台函数。
  Sentiment: ['level', 'rows', 'digest'],
}

/**
 * 只在组件卡的画法里起作用的属性（#669）：写了却落在画不出它的形态上会被静默忽略，所以在渲染前拦下来，告诉写的人怎么改。
 * Gauge 的阈值转色由 Meter 画（meter、needle、sync），默认的进度条（bar，GaugeBar）不画；刻度线（mark）只有 meter、sync 画，
 * Meter 的指针形态不画它（第二轮独立审查）。
 */
const METER_THRESHOLD_PROPS = ['warnAbove', 'dangerBelow'] as const
/** Sparkline 只在 KPI 瓦片（display: tile）里画的属性：迷你线（line）只画走势。 */
const TILE_ONLY_PROPS = ['value', 'format', 'change', 'threshold', 'lowerIsBetter'] as const

/** Gauge、Sparkline、Readout、Badge 的组件卡画法（#669）里，写了也不起作用、或必须写的属性。 */
function checkCardDisplay(item: AnalysisComponent): Problem[] {
  const problems: Problem[] = []
  if (item.component === 'Gauge') {
    const bar = item.display === undefined || item.display === 'bar'
    if (bar)
      for (const prop of METER_THRESHOLD_PROPS)
        if (item[prop] !== undefined)
          problems.push(
            msg`组件 ${item.id} 的 ${prop}：只在 display 是 meter、needle 或 sync 时画，默认的进度条（bar）不画阈值；要用就写 "display": "meter"（或 needle、sync），不用就删掉 ${prop}`,
          )
    if ((bar || item.display === 'needle') && item.mark !== undefined)
      problems.push(
        msg`组件 ${item.id} 的 mark：只在 display 是 meter 或 sync 时画，进度条（bar）和指针（needle）不画刻度线；要用就写 "display": "meter"（或 sync），不用就删掉 mark`,
      )
  }
  if (item.component === 'Sparkline') {
    if (item.display === 'tile' && item.value === undefined)
      problems.push(
        msg`组件 ${item.id} 画成 tile（KPI 瓦片）要写 value（平台函数的调用，如 { "@call": "field", … }）：不写的话瓦片上的数永远是「—」`,
      )
    if (item.display !== 'tile')
      for (const prop of TILE_ONLY_PROPS)
        if (item[prop] !== undefined)
          problems.push(
            msg`组件 ${item.id} 的 ${prop}：只在 display 是 tile（KPI 瓦片）时画，迷你线（line）只画走势；要用就写 "display": "tile"，不用就删掉 ${prop}`,
          )
  }
  if (item.component === 'Readout' && item.display !== 'lcd' && item.note !== undefined)
    problems.push(
      msg`组件 ${item.id} 的 note：只在 display 是 lcd（读数窗）时画，默认的读数卡不画；要用就写 "display": "lcd"，不用就删掉 note`,
    )
  if (item.component === 'Badge' && item.light !== undefined && item.tone !== undefined)
    problems.push(
      msg`组件 ${item.id} 的 tone：写了 light 就画成指示灯，灯的颜色由 light 定，tone 不起作用；删掉 tone，或不要灯就删掉 light`,
    )
  return problems
}

/** 两个里给一个就行的显示数据的属性：分布可以画一列数（values），也可以画分好档的表（rows）。 */
const EITHER_PROPS: Readonly<Record<string, readonly string[]>> = {
  Histogram: ['values', 'rows'],
}

/** 定义里用到的子组件 id：Column、Row 的 children（静态写的 id 清单）。 */
function childIds(component: AnalysisComponent): string[] {
  const names: unknown[] = Array.isArray(component.children) ? [...component.children] : []
  if (component.component === 'Card') names.push(component.child)
  if (component.component === 'KatanaSplitter') names.push(component.first, component.second)
  if (component.component === 'Tabs' && Array.isArray(component.tabs))
    for (const tab of component.tabs) if (isRecord(tab)) names.push(tab.child)
  return names.filter((id): id is string => typeof id === 'string')
}

function cyclic(nodes: Map<string, string[]>): boolean {
  const active = new Set<string>()
  const done = new Set<string>()
  const visit = (id: string): boolean => {
    if (done.has(id)) return false
    if (active.has(id)) return true
    active.add(id)
    if (nodes.get(id)?.some(visit)) return true
    active.delete(id)
    done.add(id)
    return false
  }
  return [...nodes.keys()].some(visit)
}

/**
 * 函数调用里能在定义阶段查的：transform 的步骤（写成字面量时）按白名单挑一遍，报错带 JSON Pointer。
 * 步骤如果是别的函数给的（路径或调用），就留给运行时：transform 开头也会再查一遍。
 */
function checkCalls(value: unknown, pointer: string): Problem[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => checkCalls(item, `${pointer}/${i}`))
  if (!isObject(value)) return []
  const problems: Problem[] = []
  const name = callName(value)
  if (name === 'field' && isObject(value.args) && 'cite' in value.args)
    problems.push(msg`${pointer}/args/cite：由平台填，不用写；要来源角标在 Readout、Headline 上写 "cite": true`)
  if (name === 'transform' && isObject(value.args) && Array.isArray(value.args.steps))
    problems.push(...checkSteps(value.args.steps, `${pointer}/args/steps`))
  for (const key of Object.keys(value)) problems.push(...checkCalls(value[key], `${pointer}/${key}`))
  return problems
}

/** 一棵值里调了哪些平台函数（名字集合）。 */
function calledIn(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const item of value) calledIn(item, out)
  else if (isObject(value)) {
    const name = callName(value)
    if (name !== undefined) out.add(name)
    for (const key of Object.keys(value)) calledIn(value[key], out)
  }
  return out
}

/**
 * Readout、Headline 的 cite（#1069）：只能写 true，角标由平台从产出这个数的那一次 query 取；
 * 所以值里要有 query 取的表和 field 取数，否则没有来源可写。
 */
function checkCite(item: AnalysisComponent, pointer: string): Problem[] {
  if (item.cite === undefined) return []
  if (item.cite !== true) return [msg`${pointer}/cite：只写 true，来源由平台从产出这个数的 query 取，不用自己写`]
  const called = calledIn(item.component === 'Headline' ? item.parts : item.value)
  return called.has('query') && called.has('field')
    ? []
    : [msg`${pointer}/cite：值要用 field 从 query 取的表里取数，才有来源可写`]
}

const PARAM_PATH = /^\/params\/([A-Za-z_$][\w$]*)$/

/**
 * Plot：spec 过白名单；data 的每一项都来自平台函数；规格里用到的每个 data.name 在 data 里有对应；
 * params（可选）写成数据路径 { "@path": "/params" }，输入控件的值才能进图。
 */
function checkPlot(item: AnalysisComponent, pointer: string): Problem[] {
  const problems: Problem[] = []
  const check = checkPlotSpec(item.spec, `${pointer}/spec`)
  problems.push(...check.problems)
  const data = item.data
  if (!isObject(data) || Object.keys(data).length === 0)
    problems.push(
      msg`${pointer}/data：要把规格里的 data.name 映射到平台函数，如 { "rows": { "@call": "stats", "args": … } }`,
    )
  else {
    for (const [name, given] of Object.entries(data))
      if (callName(given) === undefined)
        problems.push(msg`${pointer}/data/${name}：要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`)
    for (const name of check.dataNames)
      if (!(name in data)) problems.push(msg`${pointer}/data：规格用了 data.name "${name}"，这里没有给它的平台函数`)
  }
  if (item.params !== undefined && pathOf(item.params) !== '/params')
    problems.push(msg`${pointer}/params：写成 { "@path": "/params" }，输入控件的值才会进图`)
  return problems
}

/** Headline：parts 是一列，每项是文字（句式），{ value, format?, tone? }（value 只能来自平台函数），或整句 { sentence, slots }（slots 的每项是 { value, … }）。 */
function checkHeadline(item: AnalysisComponent, pointer: string): Problem[] {
  if (!Array.isArray(item.parts) || item.parts.length === 0)
    return [msg`${pointer}/parts：要是一列：文字，或 { "value": 平台函数的调用, "format": "percent" }`]
  const problems: Problem[] = []
  for (const [i, part] of item.parts.entries()) {
    const at = `${pointer}/parts/${i}`
    if (typeof part === 'string') continue
    if (!isObject(part)) {
      problems.push(msg`${at}：要是文字，或一个对象，里面有 value（平台函数的调用）、format 等`)
      continue
    }
    if ('sentence' in part) {
      for (const key of Object.keys(part))
        if (!['sentence', 'slots'].includes(key)) problems.push(msg`${at}/${key}：整句只能有 sentence 和 slots 两项`)
      if (!isObject(part.slots)) problems.push(msg`${at}/slots：要是一组具名的值（名字对应平台函数的值）`)
      else
        for (const [name, slot] of Object.entries(part.slots))
          problems.push(...checkHeadlineValue(slot, `${at}/slots/${name}`))
      continue
    }
    problems.push(...checkHeadlineValue(part, at))
  }
  return problems
}

function checkHeadlineValue(part: unknown, at: string): Problem[] {
  if (!isObject(part)) return [msg`${at}：要是一个对象，里面有 value（平台函数的调用）、format 等`]
  const problems: Problem[] = []
  if (callName(part.value) === undefined)
    problems.push(msg`${at}/value：要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`)
  if (part.format !== undefined && !(HEADLINE_FORMATS as readonly unknown[]).includes(part.format))
    problems.push(msg`${at}/format：可用 ${listOf(HEADLINE_FORMATS)}`)
  if (part.tone !== undefined && !(HEADLINE_TONES as readonly unknown[]).includes(part.tone))
    problems.push(msg`${at}/tone：可用 ${listOf(HEADLINE_TONES)}`)
  for (const key of Object.keys(part))
    if (!['value', 'format', 'tone', 'digits', 'signed'].includes(key))
      problems.push(msg`${at}/${key}：没有这个键，可用 value、format、tone、digits、signed`)
  return problems
}

/**
 * A 股件（#2194）里嵌在对象里的显示数据：MarketPulse 的 counts、readings 的每一项与 distribution.rows，ThemeCards 与 LimitTimeline 的 members.rows、amounts.rows，
 * Sentiment 的 today、yesterday 的每一项，都只能来自平台函数，不能写死或绑到数据模型。
 */
const CN_NESTED_CALLS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  MarketPulse: [['distribution', 'rows']],
  ThemeCards: [['members', 'rows']],
  LimitTimeline: [['amounts', 'rows']],
}
const CN_VALUE_MAPS: Readonly<Record<string, readonly string[]>> = {
  MarketPulse: ['counts', 'readings'],
  Sentiment: ['today', 'yesterday'],
  EmotionRadar: ['dimensions'],
}

function checkCnPieces(item: AnalysisComponent): Problem[] {
  const component = String(item.component)
  const problems: Problem[] = []
  const bad = (name: string) =>
    problems.push(msg`组件 ${item.id} 的 ${name} 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`)
  for (const path of CN_NESTED_CALLS[component] ?? []) {
    const outer = item[path[0]]
    if (isObject(outer) && !isCall(outer[path[1]])) bad(path.join('.'))
  }
  for (const prop of CN_VALUE_MAPS[component] ?? []) {
    const map = item[prop]
    if (map === undefined) continue
    if (!isObject(map)) bad(prop)
    else for (const [key, value] of Object.entries(map)) if (!isCall(value)) bad(`${prop}.${key}`)
  }
  if (component === 'MarketPulse' && !isObject(item.counts)) bad('counts')
  return problems
}

/**
 * Histogram 分好档的汇总行（summary，#2192）：DistributionBars 只按涨 / 平 / 跌三种色调加家数，一种色调一项，次序固定为涨、平、跌。
 * 写成 warn 的项没有对应的汇总、同一色调写两项时后一项盖掉前一项，画出来跟写的不一样，所以在渲染前拦下来。
 */
function checkHistogram(item: AnalysisComponent, pointer: string): Problem[] {
  // 只有分好档的写法（buckets 加 rows，同 katana-catalog 的判断）画汇总；只给 values 的不读 summary，写了什么都不报。
  if (!Array.isArray(item.summary) || !Array.isArray(item.buckets) || item.rows === undefined) return []
  const problems: Problem[] = []
  const seen = new Set<string>()
  for (const [i, entry] of item.summary.entries()) {
    const tone = isObject(entry) ? entry.tone : undefined
    if (typeof tone !== 'string') continue
    const at = `${pointer}/summary/${i}/tone`
    if (tone === 'warn')
      problems.push(
        msg`${at}：汇总只按 up（涨）、neutral（平）、down（跌）三种颜色加家数，没有 warn；改成这三种之一，或删掉这一项`,
      )
    else if (seen.has(tone))
      problems.push(
        msg`${at}：汇总里已经有一项是 ${tone}，同一种颜色只写一项（家数按颜色加，写两项会只剩后一项）；删掉重复的这项，或改成还没用的颜色`,
      )
    seen.add(tone)
  }
  return problems
}

/** 输入控件：值绑在 /params/<名字> 上，数据模型的 params 里要有它的默认值（数、选项之一）。 */
function checkInput(item: AnalysisComponent, dataModel: unknown): Problem[] {
  const path = pathOf(item.value)
  const name = path === undefined ? undefined : PARAM_PATH.exec(path)?.[1]
  if (!name) return [msg`组件 ${item.id} 的 value 要绑到 { "@path": "/params/名字" }：输入控件的值写在 /params 下`]
  const params = isObject(dataModel) && isObject(dataModel.params) ? dataModel.params : {}
  const given = params[name]
  if (item.component === 'DateRange') return []
  if (item.component === 'TextInput')
    return typeof given === 'string'
      ? []
      : [msg`组件 ${item.id}：dataModel.params.${name} 要有一段文字作默认值（可以是空串）`]
  if (item.component === 'NumberInput')
    return typeof given === 'number' && Number.isFinite(given)
      ? []
      : [msg`组件 ${item.id}：dataModel.params.${name} 要有一个数作默认值`]
  const options = Array.isArray(item.options)
    ? item.options.flatMap((option) => (isObject(option) && typeof option.value === 'string' ? [option.value] : []))
    : []
  return typeof given === 'string' && options.includes(given)
    ? []
    : [msg`组件 ${item.id}：dataModel.params.${name} 要是 options 里某一项的 value 作默认值`]
}

/** 一次最多列几处旧写法：Agent 交一份整篇旧写法的定义，也只列前几处，其余给个数。 */
const MAX_LEGACY_LISTED = 10

/**
 * 旧写法的绑定（#2470）：{ "path": … } / { "call": … } 没带 @。A2UI 0.15 的 v1.0 目录只认 { "@path": … } / { "@call": … }，
 * 旧写法进渲染器不报错，只是组件拿到原样的对象、显示不出东西，所以在这里挑出来，说清怎么改。不翻译旧写法（决策：不保留兼容层）。
 */
function checkLegacyBindings(
  value: unknown,
  pointer: string,
  found: { pointer: string; kind: 'path' | 'call' }[],
): void {
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) checkLegacyBindings(item, `${pointer}/${i}`, found)
    return
  }
  if (!isObject(value)) return
  const kind = legacyBinding(value)
  if (kind) found.push({ pointer, kind })
  for (const key of Object.keys(value)) checkLegacyBindings(value[key], `${pointer}/${key}`, found)
}

function legacyProblems(components: readonly unknown[]): Problem[] {
  const found: { pointer: string; kind: 'path' | 'call' }[] = []
  checkLegacyBindings(components, '/components', found)
  if (found.length === 0) return []
  const problems = found
    .slice(0, MAX_LEGACY_LISTED)
    .map(({ pointer, kind }) =>
      kind === 'path'
        ? msg`${pointer}：数据路径要写成 { "@path": "/…" }，不是 { "path": … }：A2UI 1.0 的绑定键都带 @，不带 @ 的当成普通对象，不会绑到数据`
        : msg`${pointer}：函数调用要写成 { "@call": "名字", "args": … }，不是 { "call": … }：A2UI 1.0 的绑定键都带 @，不带 @ 的当成普通对象，不会调用函数`,
    )
  if (found.length > MAX_LEGACY_LISTED)
    problems.push(
      msg`还有 ${found.length - MAX_LEGACY_LISTED} 处同样的旧写法（path、call 都要改成 @path、@call），先改完这些再交`,
    )
  return problems
}

/** names：目录里的组件名。 */
export function checkDefinition(value: unknown, names: readonly string[] = COMPONENT_NAMES): DefinitionCheck {
  if (!isObject(value)) return { ok: false, problems: [msg`定义要是一个对象，有 title、components、dataModel 三项`] }
  const problems: Problem[] = []
  if (JSON.stringify(value).length > MAX_DEFINITION_CHARS)
    problems.push(msg`定义太大（超过 ${MAX_DEFINITION_CHARS} 个字符）`)
  if (typeof value.title !== 'string' || !value.title.trim()) problems.push(msg`缺标题（title）`)
  if (value.dataModel !== undefined && !isObject(value.dataModel)) problems.push(msg`dataModel 要是一个对象`)
  if (value.intent !== undefined && !(INTENTS as readonly unknown[]).includes(value.intent))
    problems.push(msg`intent：可用 ${listOf(INTENTS)}`)
  const components = Array.isArray(value.components) ? value.components : null
  if (!components || components.length === 0) problems.push(msg`没有组件（components）`)
  else if (components.length > MAX_COMPONENTS) problems.push(msg`组件太多（超过 ${MAX_COMPONENTS} 个）`)
  // 旧写法的绑定：别的检查都按新写法查，旧写法下只会报一堆「要来自平台函数」，所以先单独说这一件事。
  if (components) {
    const legacy = legacyProblems(components)
    if (legacy.length) return { ok: false, problems: [...problems, ...legacy] }
  }
  const ids = new Set<string>()
  for (const [i, item] of (components ?? []).entries()) {
    if (!isObject(item) || typeof item.id !== 'string' || !item.id) {
      problems.push(msg`第 ${i + 1} 个组件缺 id`)
      continue
    }
    if (ids.has(item.id)) problems.push(msg`组件 id 重复：${item.id}`)
    ids.add(item.id)
    if (typeof item.component !== 'string' || !names.includes(item.component)) {
      problems.push(msg`组件 ${item.id} 的类型不在目录里：${String(item.component)}`)
      continue
    }
    if (item.component === 'Headline') problems.push(...checkHeadline(item as AnalysisComponent, `/components/${i}`))
    if (item.component === 'Readout' || item.component === 'Headline')
      problems.push(...checkCite(item as AnalysisComponent, `/components/${i}`))
    if (item.component === 'Plot') problems.push(...checkPlot(item as AnalysisComponent, `/components/${i}`))
    if (item.component === 'Histogram') problems.push(...checkHistogram(item as AnalysisComponent, `/components/${i}`))
    problems.push(...checkCardDisplay(item as AnalysisComponent))
    problems.push(...checkCnPieces(item as AnalysisComponent))
    if (
      item.component === 'NumberInput' ||
      item.component === 'TextInput' ||
      item.component === 'Select' ||
      item.component === 'DateRange'
    )
      problems.push(...checkInput(item as AnalysisComponent, value.dataModel))
    const kit = kitView(item.component)
    if (kit && (item.component === 'KatanaPasswordInput' || item.inputType === 'password'))
      problems.push(msg`分析组件不能收集密码`)
    for (const prop of kit?.data ?? DATA_PROPS[item.component] ?? []) {
      const given = item[prop]
      if (kit ? !platformData(given) : !isCall(given))
        problems.push(msg`组件 ${item.id} 的 ${prop} 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`)
    }
    for (const prop of kit?.optional ?? OPTIONAL_DATA_PROPS[item.component] ?? []) {
      const given = item[prop]
      if (given !== undefined && (kit ? !platformData(given) : !isCall(given)))
        problems.push(msg`组件 ${item.id} 的 ${prop} 要来自平台函数（{ "@call": … }），不能写死或绑到数据模型`)
    }
    const either = EITHER_PROPS[String(item.component)]
    if (either) {
      const given = either.filter((prop) => item[prop] !== undefined)
      if (given.length !== 1 || !given.every((prop) => isCall(item[prop])))
        problems.push(
          msg`组件 ${item.id} 的 ${listOf(either, 'disjunction')} 要给一个，并且来自平台函数（{ "@call": … }）`,
        )
    }
    if (item.component === 'Sidebar' && childIds(item as AnalysisComponent).length !== 2)
      problems.push(msg`组件 ${item.id} 的 children 要恰好两个 id：一窄一宽`)
    if (item.component === 'FilterPills') {
      const bound = item.value
      if (pathOf(bound) === undefined)
        problems.push(msg`组件 ${item.id} 的 value 要绑到数据模型的路径（{ "@path": "/…" }），别的组件按它筛`)
    }
  }
  if (components?.length && !ids.has('root')) problems.push(msg`没有根组件（id 为 root 的那个）`)
  const graph = new Map<string, string[]>()
  for (const item of components ?? []) {
    if (!isObject(item) || typeof item.id !== 'string') continue
    const children = childIds(item as AnalysisComponent)
    graph.set(item.id, children)
    for (const child of children)
      if (!ids.has(child)) problems.push(msg`组件 ${item.id} 引用了不存在的子组件：${child}`)
  }
  if (graph.size <= MAX_COMPONENTS && cyclic(graph)) problems.push(msg`组件之间不能循环引用`)
  for (const [i, item] of (components ?? []).entries()) problems.push(...checkCalls(item, `/components/${i}`))
  if (strings(value).some((text) => URL.test(text)))
    problems.push(msg`定义里有网址：分析组件不取外部地址，数据只走平台函数`)
  return problems.length ? { ok: false, problems } : { ok: true, definition: value as AnalysisDefinition }
}

/** 定义里绑到哪些顶层数据（{ '@path': '/symbol' } 这样的绑定）：面板据此知道这份定义要不要品种、要不要自选列表。 */
export function boundKeys(definition: AnalysisDefinition): Set<string> {
  const keys = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isObject(value)) return
    const path = pathOf(value)
    if (path?.startsWith('/')) keys.add(path.slice(1).split('/')[0])
    if (value.component === 'KatanaCompsTable') keys.add('symbol')
    for (const key of Object.keys(value)) walk(value[key])
  }
  walk(definition.components)
  return keys
}

/**
 * 喂给平台函数（query、quote 等）当参数的顶层数据：数据要靠它现算。只绑在组件属性上的（比如事件日历拿自选置顶）不算，
 * 面板据此决定自选为空时要不要整格拦下。
 */
export function callInputKeys(definition: AnalysisDefinition): Set<string> {
  const keys = new Set<string>()
  const walk = (value: unknown, inCall: boolean) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inCall)
      return
    }
    if (!isObject(value)) return
    const path = pathOf(value)
    if (inCall && path?.startsWith('/')) keys.add(path.slice(1).split('/')[0])
    const call = inCall || callName(value) !== undefined
    for (const key of Object.keys(value)) walk(value[key], call)
  }
  walk(definition.components, false)
  return keys
}

/** 没选品种就画不出来：绑了 /symbol，而且不只是拿来标出表里当前那一行（Table 的 current）。 */
export function needsSymbol(definition: AnalysisDefinition): boolean {
  const walk = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(walk)
    if (!isObject(value)) return false
    const path = pathOf(value)
    if (path === '/symbol' || path?.startsWith('/symbol/')) return true
    return Object.keys(value).some((key) => key !== 'current' && walk(value[key]))
  }
  return walk(definition.components)
}

/** 定义里用到的平台函数名：面板据此知道这份定义要不要行情（用了 quote、closes、stats 才要连接）。 */
export function boundCalls(definition: AnalysisDefinition): Set<string> {
  const calls = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isObject(value)) return
    const name = callName(value)
    if (name !== undefined) calls.add(name)
    for (const key of Object.keys(value)) walk(value[key])
  }
  walk(definition.components)
  return calls
}

/** 件里的附带数据：没有数据源提供时件自己写缺什么，不挡住整格。板块强弱图与板块排行点中一个板块才看成分，没有成分照样画。 */
const SIDE_DATA: Record<string, string> = { BoardQuadrant: 'members', BoardMembers: 'rows' }

/** 定义里 query 取的、少了就没法显示的数据集（写成字面量的那些）：面板按它看有没有连接提供（#442）。 */
export function boundDatasets(definition: AnalysisDefinition): Set<string> {
  const datasets = new Set<string>()
  const walk = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (!isObject(value)) return
    if (callName(value) === 'query' && isObject(value.args) && typeof value.args.dataset === 'string')
      datasets.add(value.args.dataset)
    const side = typeof value.component === 'string' ? SIDE_DATA[value.component] : undefined
    for (const key of Object.keys(value)) if (key !== side) walk(value[key])
  }
  walk(definition.components)
  return datasets
}

/** 从 JSON 文字读一份定义再校验：对话里 Agent 交的、面板设置里存的都是文字。 */
export function parseDefinition(json: string): DefinitionCheck {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch (error) {
    return { ok: false, problems: [msg`不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`] }
  }
  return checkDefinition(value)
}
