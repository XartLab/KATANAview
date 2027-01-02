// SPDX-License-Identifier: AGPL-3.0-only
import type {
  PineDeclaration,
  PineDiagnostic,
  PineInput,
  PineLog,
  PineProfile,
  PineBreakpoint,
  PineStop,
  PineStrategy,
  PineVisual,
} from '@katanaview/pine-wasm'
import { withPineCosts } from './costs'
import { formatPineDiagnostic, localizePineError } from './diagnostics'
import { resolveInputs, type Bar, type StudyDef, type StudyInputs, type StudyOutput } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { announceScript } from '../script/study'
import { inspectPine, runPine } from './client'
import { guessOverlay, guessTitle } from './declaration'
import { pineStudyInputs, toPineInputs } from './inputs'
import { pineSourceLimitError } from './limits'
import { runWithSeries, type PineMarket, barCloseTime } from './security'
import { toStudyOutput } from './translate'
import { textHash } from '../text-hash'

// Pine 脚本 → 图表引擎的指标（#2151）。跟 analysis/script/study.ts 同一个办法：引擎的 compute 是同步的，脚本在 Worker 里算：
// compute 先交上一次算好的，K 线或参数变了就往 Worker 发一次，算完通知订阅方（图重算、图例刷新），重算时这里就有了。
// 同一时刻每份「脚本 + 参数」最多一个在算，算的时候又变了只记最新的一段，算完再发；两次开算之间至少隔 MIN_GAP（实时行情一直在推最后一根）。
// 脚本声明（标题、画在哪、参数表）要等 wasm 编译后才知道：之前先从源码里读 overlay 与标题当初值，参数表是空的；交回以后以引擎的为准。

/** 两次开算之间至少隔多少毫秒：实时那根一直在变，不然 Worker 一直满载。取值是估的（待测量）。 */
const MIN_GAP = 150

type Entry = {
  /** 已算好的那段 K 线的指纹与首根的时间。 */
  key: string
  firstTime: number | null
  result: PineVisual | null
  /** 按图上现在的根数译好的输出（根数变了重译，便宜）。 */
  output: StudyOutput | null
  outputLength: number
  error: string | null
  running: boolean
  queued: { bars: readonly Bar[]; tick: number } | null
  startedAt: number
}

type Meta = { declaration: PineDeclaration; schema: PineInput[]; inputs: ReturnType<typeof pineStudyInputs> }

const entries = new Map<string, Entry>()
const metas = new Map<string, Meta>()
const errors = new Map<string, string>()
const defs = new Map<string, StudyDef>()

const emptyOutput = (): StudyOutput => ({ plots: [], bands: [], levels: [], levelBands: [] })

/** 这份脚本最近一次运行的错误（编译不过的行与原因、超时）；没有是 null。 */
export const pineError = (source: string): string | null => errors.get(source) ?? null

const barsKey = (bars: readonly Bar[]) => {
  const last = bars[bars.length - 1]
  return last
    ? `${bars.length}:${bars[0].time}:${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}`
    : '0'
}

/** 每根六个数，引擎和铺参数的 Worker 都吃这个。 */
export function packBars(bars: readonly Bar[]): Float64Array {
  const out = new Float64Array(bars.length * 6)
  bars.forEach((bar, index) => out.set([bar.time, bar.open, bar.high, bar.low, bar.close, bar.volume], index * 6))
  return out
}

const DAY_MS = 86_400_000
const AVERAGE_MONTH_MS = 30.4375 * DAY_MS

/** 一根的时长：相邻开盘时间之差的中位数（日线跨周末、月线天数不等，取中位数）。不足两根按一分钟。 */
export function barInterval(bars: readonly Bar[]): number {
  const gaps: number[] = []
  for (let index = Math.max(1, bars.length - 200); index < bars.length; index++) {
    const gap = bars[index].time - bars[index - 1].time
    if (gap > 0) gaps.push(gap)
  }
  if (gaps.length === 0) return 60_000
  gaps.sort((a, b) => a - b)
  const gap = gaps[gaps.length >> 1]
  // 月、季、年线的间隔按月历长短不一（28–31 天）：引擎把一个月记作 30 天，交 31 天过去它认不出是月线。
  const months = Math.round(gap / AVERAGE_MONTH_MS)
  if (months >= 1 && Math.abs(gap - months * AVERAGE_MONTH_MS) <= 1.5 * DAY_MS) return months * 30 * DAY_MS
  return gap
}

/** 最小价位：图表给了用它；没给（0）按收盘价写出来的小数位（最多 8 位）估。 */
export function guessTick(bars: readonly Bar[], given: number): number {
  if (given > 0) return given
  let places = 0
  for (const bar of bars.slice(-200)) {
    const text = bar.close.toFixed(8).replace(/0+$/, '')
    places = Math.max(places, text.length - text.indexOf('.') - 1)
  }
  return 10 ** -Math.min(8, places)
}

/** request.security 取数的范围：图上第一根的开盘到最后一根收盘，和根数。 */
const span = (bars: readonly Bar[]) => ({
  from: bars[0]?.time ?? 0,
  until: barCloseTime(bars[bars.length - 1]?.time ?? 0, barInterval(bars) / 1000),
  bars: bars.length,
})

/** 一条诊断写成一行：第几行、原因。 */
export const formatDiagnostic = (item: PineDiagnostic): string => formatPineDiagnostic(item)

const resultError = ({ diagnostics, error }: { diagnostics?: PineDiagnostic[]; error?: string }): string =>
  diagnostics && diagnostics.length > 0
    ? diagnostics.map(formatDiagnostic).join('\n')
    : (localizePineError(error) ?? t`脚本运行出错`)

function failure(source: string, entry: Entry, message: string) {
  entry.result = null
  entry.error = message
  errors.set(source, message)
}

function start(
  source: string,
  values: Record<string, number | boolean | string>,
  entry: Entry,
  bars: readonly Bar[],
  tick: number,
  market: PineMarket | undefined,
) {
  const key = barsKey(bars)
  const firstTime = bars[0]?.time ?? null
  const overLimit = pineSourceLimitError(source)
  if (overLimit) {
    entry.key = key
    entry.firstTime = firstTime
    entry.output = null
    failure(source, entry, overLimit)
    queueMicrotask(() => announceScript(source))
    return
  }
  entry.running = true
  entry.startedAt = performance.now()
  void runWithSeries(
    (series) =>
      runPine({
        source,
        bars: packBars(bars),
        intervalMs: barInterval(bars),
        // 品种代码与周期这里拿不到（指标只拿到 K 线）：syminfo.ticker 是空的。
        ticker: '',
        tick: guessTick(bars, tick),
        inputs: values,
        series,
      }),
    market,
    span(bars),
  ).then(({ outcome, missing }) => {
    entry.running = false
    entry.key = key
    entry.firstTime = firstTime
    entry.output = null
    if (!outcome.ok) failure(source, entry, outcome.error)
    else if (outcome.result.ok) {
      entry.result = outcome.result
      entry.error = null
      errors.delete(source)
      metas.set(source, {
        declaration: outcome.result.declaration,
        schema: outcome.result.inputs,
        inputs: pineStudyInputs(outcome.result.inputs),
      })
    } else {
      failure(source, entry, resultError(outcome.result))
    }
    // 别的品种没取到而出的错不是脚本的错：图例照写，下一根柱再试。
    if (missing) entry.error = null
    const took = performance.now() - entry.startedAt
    const queued = entry.queued
    if (queued && barsKey(queued.bars) !== key) {
      // 等的这段时间里又来了新的，compute 会把 queued 换成更新的一段：到点开算的是那一段。
      entry.running = true
      setTimeout(
        () => {
          const next = entry.queued ?? queued
          entry.queued = null
          start(source, values, entry, next.bars, next.tick, market)
        },
        // 算得快的补足到 MIN_GAP；算得慢的歇跟它一样久（Worker 最多一半时间在算）。
        Math.max(took, MIN_GAP - took),
      )
    } else entry.queued = null
    announceScript(source)
  })
}

const entryFor = (scope: string, source: string, values: Record<string, number | boolean | string>): Entry => {
  const id = `${scope}\u0000${source}\u0000${JSON.stringify(values)}`
  let entry = entries.get(id)
  if (!entry) {
    entry = {
      key: '',
      firstTime: null,
      result: null,
      output: null,
      outputLength: -1,
      error: null,
      running: false,
      queued: null,
      startedAt: 0,
    }
    entries.set(id, entry)
  }
  return entry
}

/** 跑一遍要的脚本那一半：成本已经换进源码。 */
export type PineScriptRun = {
  source: string
  inputs: Record<string, number | boolean | string>
  tick: number
  intervalMs: number
}

export type PineBacktest =
  | {
      ok: true
      title: string
      strategy: PineStrategy
      script: PineScriptRun
      /** 脚本声明的参数表。 */
      schema: PineInput[]
    }
  | { ok: false; error: string }

/**
 * 拿给定的一段 K 线回测一份 Pine 策略。跟图上画的指标分开跑：图上那份跟着加载的 K 线变，回测的区间是固定的。
 * params 是图层存的参数，照脚本声明的参数表补默认值，跟图上同一组。脚本不是策略时 strategy 是空的，按错误交回。
 * costs 是换掉声明里写的手续费和滑点，没给的照脚本。
 */
export async function backtestPine(
  source: string,
  params: LayerParams,
  bars: readonly Bar[],
  tick: number,
  costs: Parameters<typeof withPineCosts>[1] = {},
  market?: PineMarket,
): Promise<PineBacktest> {
  const overLimit = pineSourceLimitError(source)
  if (overLimit) return { ok: false, error: overLimit }
  const settings = {
    source: withPineCosts(source, costs),
    tick: guessTick(bars, tick),
    intervalMs: barInterval(bars),
  }
  const { outcome, inputs } = await runWithParams(source, { ...settings, ticker: '' }, params, bars, market)
  if (!outcome.ok) return outcome
  if (!outcome.result.ok) return { ok: false, error: resultError(outcome.result) }
  const { strategy, declaration, inputs: schema } = outcome.result
  return strategy
    ? { ok: true, title: declaration.title, strategy, script: { ...settings, inputs }, schema }
    : { ok: false, error: t`脚本没有交回回测结果` }
}

type LayerParams = Parameters<typeof resolveInputs>[1]

/** 按图层改过的参数跑一遍，别的品种从 market 取；回测和日志走同一条路，跟图上才对得上。 */
async function runWithParams(
  source: string,
  settings: PineRunSettings,
  params: LayerParams,
  bars: readonly Bar[],
  market?: PineMarket,
) {
  const run = async (inputs: Record<string, number | boolean | string>) => {
    const { outcome } = await runWithSeries(
      (series) => runPine({ ...settings, bars: packBars(bars), inputs, series }),
      market,
      { ...span(bars), complete: true },
    )
    return { outcome, inputs }
  }
  const valuesOf = (schema: PineInput[]) =>
    toPineInputs(schema, resolveInputs({ inputs: pineStudyInputs(schema) } as StudyDef, params))
  const known = metas.get(source)
  const first = await run(known ? valuesOf(known.schema) : {})
  // 参数表要编译过才有：头一遍按默认参数跑，图层改过参数的再跑一遍。
  return first.outcome.ok && first.outcome.result.ok && !known && params && Object.keys(params).length > 0
    ? run(valuesOf(first.outcome.result.inputs))
    : first
}

type PineRunSettings = { source: string; tick: number; intervalMs: number; ticker: string }

/**
 * Pine 源码 → 引擎的指标定义；同一份源码是同一个对象（图层、图例、读数拿到的一样）。
 * 脚本用到 request. 的，图上那份按 market 分开：它要按图上的品种去取别的品种。
 */
export function pineStudy(source: string, market?: PineMarket): StudyDef {
  const scope = market && /\brequest\s*\./.test(source) ? market.key : ''
  const cached = defs.get(`${scope}\u0000${source}`)
  if (cached) return cached
  const draw = (entry: Entry, bars: readonly Bar[]): StudyOutput => {
    if (!entry.result || entry.firstTime !== (bars[0]?.time ?? null)) return emptyOutput()
    if (!entry.output || entry.outputLength !== bars.length) {
      entry.output = toStudyOutput(entry.result, bars.length)
      entry.outputLength = bars.length
    }
    return entry.output
  }
  const meta = () => metas.get(source)
  const def: StudyDef = {
    // 引擎按 id + 参数判断要不要重算：源码不同就是不同的指标。
    id: `pine:${textHash(source)}`,
    get title() {
      return meta()?.declaration.title ?? guessTitle(source) ?? 'Pine'
    },
    get short() {
      const declaration = meta()?.declaration
      return declaration?.short_title ?? declaration?.title ?? guessTitle(source) ?? 'Pine'
    },
    get overlay() {
      return meta()?.declaration.overlay ?? guessOverlay(source)
    },
    get precision() {
      const declaration = meta()?.declaration
      return declaration?.precision ?? (this.overlay ? null : 2)
    },
    get inputs() {
      return meta()?.inputs ?? []
    },
    compute(bars: readonly Bar[], inputs: StudyInputs, env) {
      const known = meta()
      const values = known ? toPineInputs(known.schema, inputs) : {}
      const entry = entryFor(scope, source, values)
      // 出过错（编译不过、超时）的脚本不再重跑：每来一根都重算一遍没有意义，改了源码或参数就是新的一份。
      if (entry.error !== null) return emptyOutput()
      if (bars.length === 0) return emptyOutput()
      if (barsKey(bars) === entry.key) return draw(entry, bars)
      if (entry.running) entry.queued = { bars, tick: env.tick }
      else start(source, values, entry, bars, env.tick, scope ? market : undefined)
      return draw(entry, bars)
    },
  }
  defs.set(`${scope}\u0000${source}`, def)
  return def
}

const scriptRequest = (source: string, ticker: string, bars: readonly Bar[]) => ({
  source,
  bars: packBars(bars),
  intervalMs: barInterval(bars),
  ticker,
  tick: guessTick(bars, 0),
  inputs: {},
})

/** 按默认参数跑到第 bar 根第 line 行，再走 steps 那几步，交回那时的变量与监视值；走不到是 null。 */
export async function debugPine(
  source: string,
  ticker: string,
  bars: readonly Bar[],
  breakpoint: PineBreakpoint,
): Promise<{ ok: true; stop: PineStop | null } | { ok: false; error: string }> {
  const overLimit = pineSourceLimitError(source)
  if (overLimit) return { ok: false, error: overLimit }
  const outcome = await inspectPine({ ...scriptRequest(source, ticker, bars), breakpoint })
  if (!outcome.ok) return outcome
  const { inspected } = outcome
  if (!inspected.ok) return { ok: false, error: resultError(inspected) }
  // 看变量还没给脚本取其他品种的数据：按缺数据算出来的值不能给人看。
  if (inspected.requests.length > 0) return { ok: false, error: t`脚本读了其他品种，看变量还不支持` }
  return { ok: true, stop: inspected.stop }
}

/** 在给定的 K 线上按默认参数跑一遍脚本，记每行的执行次数与耗时占比（编辑器的性能分析）。 */
export async function profilePine(
  source: string,
  ticker: string,
  bars: readonly Bar[],
): Promise<{ ok: true; profile: PineProfile; unfed: boolean } | { ok: false; error: string }> {
  const overLimit = pineSourceLimitError(source)
  if (overLimit) return { ok: false, error: overLimit }
  const outcome = await runPine({ ...scriptRequest(source, ticker, bars), profile: true })
  if (!outcome.ok) return outcome
  const { result } = outcome
  if (!result.ok) return { ok: false, error: resultError(result) }
  return result.profile
    ? { ok: true, profile: result.profile, unfed: result.requests.length > 0 }
    : { ok: false, error: t`引擎没有交回性能数据` }
}

/** 跟图上同样的参数跑一遍脚本，交回 `log.*()` 写的消息（只留最近 10000 条）；运行时出错的带出错前写的。 */
export async function logPine(
  source: string,
  params: LayerParams,
  ticker: string,
  bars: readonly Bar[],
  market?: PineMarket,
): Promise<{ logs: readonly PineLog[]; dropped: number }> {
  if (pineSourceLimitError(source)) return { logs: [], dropped: 0 }
  const settings = { source, ticker, tick: guessTick(bars, 0), intervalMs: barInterval(bars) }
  const { outcome } = await runWithParams(source, settings, params, bars, market)
  return outcome.ok
    ? { logs: outcome.result.logs ?? [], dropped: outcome.result.logsDropped ?? 0 }
    : { logs: [], dropped: 0 }
}

/** 同一段行情换一份脚本或参数再跑（拖参数时看的那一份）；脚本里的成本已经换好，不取别的品种。 */
export async function rerunPine(script: PineScriptRun, bars: readonly Bar[]): Promise<PineStrategy | null> {
  const outcome = await runPine({ ...script, bars: packBars(bars), ticker: '', logs: false })
  return outcome.ok && outcome.result.ok ? (outcome.result.strategy ?? null) : null
}

/** 同一段或另一段行情按指定参数重跑策略（参数优化看完整报告、换一段再验）；成本已换进源码，支持 request.security。 */
export async function rerunPineStrategy(
  script: PineScriptRun,
  bars: readonly Bar[],
  market?: PineMarket,
): Promise<{ ok: true; strategy: PineStrategy } | { ok: false; error: string }> {
  const settings = { ...script, intervalMs: barInterval(bars), tick: guessTick(bars, script.tick), ticker: '' }
  const { outcome } = await runWithSeries(
    (series) => runPine({ ...settings, bars: packBars(bars), inputs: script.inputs, series, logs: false }),
    market,
    { ...span(bars), complete: true },
  )
  if (!outcome.ok) return outcome
  if (!outcome.result.ok) return { ok: false, error: resultError(outcome.result) }
  return outcome.result.strategy
    ? { ok: true, strategy: outcome.result.strategy }
    : { ok: false, error: t`脚本没有交回回测结果` }
}
