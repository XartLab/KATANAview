// SPDX-License-Identifier: AGPL-3.0-only
import type {
  AlertCondition,
  AlertDraft,
  AlertDrawing,
  AlertRepeat,
  AlertRule,
  AlertScript,
  AlertSeries,
  AlertTarget,
} from '@katanaview/alerts'
import { conditionKind } from '@katanaview/alerts'
import type { Drawing } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import type { ScriptDefinition } from '../../analysis/script/definition'
import { inputValues } from '../../analysis/script/study'
import type { Watchlist } from '../kit/watchlists'

// 建告警对话框（照 TradingView 的建告警窗，#1991）的纯函数：表单 → 发给服务的 AlertDraft、画线 → 告警的几何、脚本 → 告警带的模块。
// 对话框本身在 CreateAlertDialog.tsx；判定与推送都在本机服务（@katanaview/alerts 的 bars.ts、服务的 monitor/bar-alerts.ts）。

/** 条件左边（或右边）选的序列：价格，或「我的脚本」里某个脚本的第 output 个输出。 */
export type SeriesChoice = { kind: 'price' } | { kind: 'plot'; script: string; output: number }

/** 条件右边：一个数（通道类两个数）、另一条序列、或一条画线（工作区里图上的画线，id 是「品种 / 画线 id」）。 */
export type TargetChoice =
  | { kind: 'value'; value: string; upper: string }
  | { kind: 'series'; series: SeriesChoice }
  | { kind: 'drawing'; drawing: string }

export type RuleForm = { subject: SeriesChoice; condition: AlertCondition; target: TargetChoice; bars: string }

export type AlertForm = {
  /** 一个品种，或一整张自选（watchlist 是列表 id）。 */
  scope: 'symbol' | 'watchlist'
  symbol: string
  watchlist: string
  /** 第一条是主条件，其余是多条件。 */
  rules: RuleForm[]
  join: 'and' | 'or'
  interval: string
  repeat: AlertRepeat
  /** 不过期，或到 expiresAt（本地时间，datetime-local 的写法）为止。 */
  expiry: 'never' | 'at'
  expiresAt: string
  name: string
  message: string
  /** 勾的渠道 id；一个都不勾是推给全部开着的渠道。 */
  to: string[]
}

export const emptyRule = (): RuleForm => ({
  subject: { kind: 'price' },
  condition: 'above',
  target: { kind: 'value', value: '', upper: '' },
  bars: '',
})

export const emptyForm = (symbol = ''): AlertForm => ({
  scope: 'symbol',
  symbol,
  watchlist: '',
  rules: [emptyRule()],
  join: 'and',
  interval: 'M1',
  repeat: 'once',
  expiry: 'never',
  expiresAt: '',
  name: '',
  message: '',
  to: [],
})

/** 图上画线 → 告警的几何（照 #156 的画图种类）：水平线、趋势线（含延长线）、平行通道、矩形；别的画线不能挂告警，返回 null。 */
export function alertDrawingOf(drawing: Drawing): AlertDrawing | null {
  const [a, b, c] = drawing.points
  switch (drawing.kind) {
    case 'horizontal-line':
      return a ? { kind: 'hline', price: a.price } : null
    case 'trend-line':
    case 'extended-line':
      return a && b && a.time !== b.time
        ? { kind: 'trend', a: { time: a.time, price: a.price }, b: { time: b.time, price: b.price } }
        : null
    case 'parallel-channel': {
      if (!a || !b || !c || a.time === b.time) return null
      // 第三个点定另一条边：它到 ab 那条线（同一时刻）的价差就是平移量。
      const line = a.price + ((b.price - a.price) * (c.time - a.time)) / (b.time - a.time)
      const offset = c.price - line
      return offset === 0
        ? null
        : { kind: 'channel', a: { time: a.time, price: a.price }, b: { time: b.time, price: b.price }, offset }
    }
    case 'rectangle':
      return a && b && a.time !== b.time && a.price !== b.price
        ? {
            kind: 'rect',
            from: Math.min(a.time, b.time),
            to: Math.max(a.time, b.time),
            top: Math.max(a.price, b.price),
            bottom: Math.min(a.price, b.price),
          }
        : null
    default:
      return null
  }
}

/** 脚本的定义加编好的模块 → 告警带的那份（参数用默认值：TradingView 也是按建告警那一刻的参数定下来）。 */
export function alertScriptOf(name: string, definition: ScriptDefinition, wasm: string): AlertScript {
  return {
    name: name.slice(0, 60),
    wasm,
    inputs: [...inputValues(definition, {})],
    outputs: definition.outputs.map((output, slot) => output.title || `plot_${slot}`),
    markers: definition.outputs.flatMap((output, slot) => (output.kind === 'marker' ? [slot] : [])),
  }
}

/** 自选列表里的品种（分节不算）。 */
export const watchlistSymbols = (list: Watchlist): string[] =>
  list.items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))

export type Resolved = {
  /** 编好的脚本（脚本 id → 模块）；没编好的选不了。 */
  scripts: ReadonlyMap<string, AlertScript>
  drawings: ReadonlyMap<string, AlertDrawing>
  watchlists: readonly Watchlist[]
}

const number = (text: string): number | null => {
  if (text.trim() === '') return null
  const value = Number(text.replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

function seriesOf(choice: SeriesChoice, resolved: Resolved): AlertSeries | string {
  if (choice.kind === 'price') return { kind: 'price' }
  const script = resolved.scripts.get(choice.script)
  return script ? { kind: 'plot', script, output: choice.output } : t`脚本还没编译好`
}

function ruleOf(form: RuleForm, resolved: Resolved): AlertRule | string {
  const subject = seriesOf(form.subject, resolved)
  if (typeof subject === 'string') return subject
  const kind = conditionKind(form.condition)
  let target: AlertTarget | undefined
  let price = 0
  let upper: number | null = null
  if (form.target.kind === 'value') {
    const value = number(form.target.value)
    if (value === null) return t`要填一个数`
    price = value
    if (kind === 'channel') {
      upper = number(form.target.upper)
      if (upper === null) return t`通道要填上沿`
    }
  } else if (form.target.kind === 'series') {
    const series = seriesOf(form.target.series, resolved)
    if (typeof series === 'string') return series
    target = { kind: 'series', series }
  } else {
    const drawing = resolved.drawings.get(form.target.drawing)
    if (!drawing) return t`选一条画线`
    target = { kind: 'drawing', drawing }
  }
  const bars = kind === 'move' ? number(form.bars) : null
  if (kind === 'move' && bars === null) return t`要填根数`
  return {
    condition: form.condition,
    price,
    upper,
    window: null,
    bars,
    ...(subject.kind === 'plot' ? { subject } : {}),
    ...(target ? { target } : {}),
  }
}

/** 表单 → 建告警的动作；缺东西返回要说给用户的那句话（服务还会再校验一遍，见 @katanaview/alerts 的 bars.ts）。 */
export function draftOf(form: AlertForm, resolved: Resolved, now: number): AlertDraft | string {
  const rules: AlertRule[] = []
  for (const rule of form.rules) {
    const built = ruleOf(rule, resolved)
    if (typeof built === 'string') return built
    rules.push(built)
  }
  const [main, ...rest] = rules
  if (!main) return t`至少要有一个条件`
  let symbol = form.symbol.trim()
  let symbols: string[] | undefined
  if (form.scope === 'watchlist') {
    const list = resolved.watchlists.find((item) => item.id === form.watchlist)
    if (!list) return t`选一张自选列表`
    symbols = watchlistSymbols(list)
    if (symbols.length === 0) return t`这张自选里没有品种`
    symbol = list.name.slice(0, 32)
  }
  if (symbol === '') return t`要填品种`
  let expiresAt: number | null = null
  if (form.expiry === 'at') {
    expiresAt = form.expiresAt ? new Date(form.expiresAt).getTime() : Number.NaN
    if (!Number.isFinite(expiresAt)) return t`选一个到期时刻`
    if (expiresAt <= now) return t`到期时刻要在现在之后`
  }
  return {
    symbol,
    ...main,
    interval: form.interval,
    repeat: form.repeat,
    expiresAt,
    ...(symbols ? { symbols } : {}),
    ...(rest.length > 0 ? { also: { join: form.join, rules: rest } } : {}),
    ...(form.name.trim() ? { name: form.name.trim() } : {}),
    ...(form.message.trim() ? { message: form.message } : {}),
    ...(form.to.length > 0 ? { to: [...form.to] } : {}),
  }
}

/** 消息框下面列的占位符（照 TradingView 的写法）。 */
export const PLACEHOLDERS = [
  '{{ticker}}',
  '{{exchange}}',
  '{{interval}}',
  '{{open}}',
  '{{high}}',
  '{{low}}',
  '{{close}}',
  '{{volume}}',
  '{{time}}',
  '{{timenow}}',
  '{{plot_0}}',
] as const
