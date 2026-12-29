// SPDX-License-Identifier: AGPL-3.0-only
// 公式品种（#854）：「BTC/ETH」「(SPY-QQQ)/GLD」「BTCUSDT*100」当一个品种看，各腿 K 线按开盘时间对齐逐根计算。
// 写法和合 K 线的口径照 degenview 的 formula symbols（docs/formula-symbols.md，GPL-3.0-only，只取口径、没抄代码）：
// + − * / ^ 与括号，最多 10 个不同品种，不认开头的负号；开、收用各腿的开、收算，高、低先用各腿的高、各腿的低算，
// 再和开收取最大、最小。成交量各腿单位不同，不相加，记 0。

import type { Bar, Datafeed } from '@katanaview/chart/datafeed'
import { FORMULA_VENUE, PERP_SUFFIX, type SymbolFilter } from './catalog'
import { searchInstruments, type AssetRow, type Instrument, type Quote24h } from './instruments'
import { parseSymbolQuery, type ParsedQuery } from './query'

/** TradingView 的上限：一个公式最多 10 个不同品种。 */
export const MAX_FORMULA_LEGS = 10
/** 品种 id 最长多少字（degenview 的上限是 600 字节）。 */
export const MAX_FORMULA_LENGTH = 600

type Operator = '+' | '-' | '*' | '/' | '^'
export type Formula = { leg: string } | { num: number } | { op: Operator; left: Formula; right: Formula }

const PRECEDENCE: Record<Operator, number> = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 3 }

// 词里可以带「-」（BRK-B、-PERP）；「-」只有打头时（前面是空格或别的运算符）才是减号。
const tokenize = (text: string): string[] => text.match(/[+*/^()-]|[^\s+*/^()-][^\s+*/^()]*/g) ?? []

/** 按优先级读一个公式；word 把一个词认成腿或数，认不得返回 null。整个读不通时返回 null。 */
function parse(text: string, word: (token: string) => Formula | null): Formula | null {
  if (text.length > MAX_FORMULA_LENGTH) return null
  const tokens = tokenize(text)
  let at = 0
  const atom = (): Formula | null => {
    const token = tokens[at++]
    if (token === '(') {
      const inner = binary(1)
      return tokens[at++] === ')' ? inner : null
    }
    return token === undefined || /^[+*/^)-]$/.test(token) ? null : word(token)
  }
  const binary = (min: number): Formula | null => {
    let left = atom()
    while (left) {
      const op = tokens[at] as Operator
      const precedence = PRECEDENCE[op]
      if (!precedence || precedence < min) break
      at++
      // ^ 右结合，其余左结合。
      const right = binary(op === '^' ? precedence : precedence + 1)
      left = right && { op, left, right }
    }
    return left
  }
  const formula = binary(1)
  return formula && at === tokens.length ? formula : null
}

/** 单个品种代码最长多少字。公式品种带着每条腿，上限另算（MAX_FORMULA_LENGTH）。 */
export const MAX_SYMBOL_LENGTH = 32

/** 这个品种代码能不能进存档、过跨窗口联动。 */
export const symbolFits = (symbol: string): boolean =>
  symbol.length >= 1 && symbol.length <= (parseFormulaRef(symbol) ? MAX_FORMULA_LENGTH : MAX_SYMBOL_LENGTH)

/** 常数：写出来带指数的（1e+21）读不回来，不认。 */
const constant = (token: string): Formula | null => {
  const num = Number(token)
  return Number.isFinite(num) && !String(num).includes('e') ? { num } : null
}

/** 公式里用到的品种 id，按出现顺序、不重复。 */
export function formulaLegs(formula: Formula): string[] {
  if ('leg' in formula) return [formula.leg]
  if ('num' in formula) return []
  return [...new Set([...formulaLegs(formula.left), ...formulaLegs(formula.right)])]
}

// 只在运算顺序需要时加括号；右边同级的括号照留（浮点下 A+(B+C) 和 A+B+C 不是一回事）。
function print(formula: Formula, leg: (ref: string) => string): string {
  if ('leg' in formula) return leg(formula.leg)
  if ('num' in formula) return String(formula.num)
  const { op, left, right } = formula
  const own = PRECEDENCE[op]
  const side = (child: Formula, loose: boolean) => {
    const text = print(child, leg)
    if (!('op' in child)) return text
    const other = PRECEDENCE[child.op]
    return other < own || (other === own && loose) ? `(${text})` : text
  }
  const sign = own === 1 ? ` ${op} ` : op
  return `${side(left, op === '^')}${sign}${side(right, op !== '^')}`
}

const validFormula = (formula: Formula | null): formula is Formula => {
  if (!formula || !('op' in formula)) return false
  const legs = formulaLegs(formula).length
  return legs > 0 && legs <= MAX_FORMULA_LEGS
}

// 公式品种的 id 仍是「代码.场所」：代码是规范写法的公式（每条腿「代码@场所」），场所是 FORMULA。
const legCode = (ref: string) => {
  const dot = ref.lastIndexOf('.')
  return `${ref.slice(0, dot)}@${ref.slice(dot + 1)}`
}
const SUFFIX = `.${FORMULA_VENUE}`

export const formulaRef = (formula: Formula): string => `${print(formula, legCode)}${SUFFIX}`

/** 公式品种的 id 读回公式；不是公式品种的 id 返回 null。 */
export function parseFormulaRef(ref: string): Formula | null {
  if (!ref.endsWith(SUFFIX)) return null
  const formula = parse(ref.slice(0, -SUFFIX.length), (token) => {
    const match = /^([^@]+)@([^@]+)$/.exec(token)
    if (match) return match[2] === FORMULA_VENUE ? null : { leg: `${match[1]}.${match[2]}` }
    return constant(token)
  })
  return validFormula(formula) ? formula : null
}

/** 显示用代码：各腿的代码，不带场所；永续写 .P。 */
export const formulaCode = (formula: Formula): string =>
  print(formula, (ref) => {
    const code = ref.slice(0, ref.lastIndexOf('.'))
    return code.endsWith(PERP_SUFFIX) ? `${code.slice(0, -PERP_SUFFIX.length)}.P` : code
  })

function evaluate(formula: Formula, value: (leg: string) => number): number {
  if ('leg' in formula) return value(formula.leg)
  if ('num' in formula) return formula.num
  const left = evaluate(formula.left, value)
  const right = evaluate(formula.right, value)
  if (formula.op === '+') return left + right
  if (formula.op === '-') return left - right
  if (formula.op === '*') return left * right
  // 中间一步除以 0 也算不出：不能让 1/(x/0) 变成 0。
  if (formula.op === '/') return right === 0 ? Number.NaN : left / right
  return left ** right
}

/** 各腿同一开盘时间的根合成一根；缺一条腿、或开收算不出数（除以 0）时这一根不出（不画假数）。 */
export function formulaBar(formula: Formula, bar: (leg: string) => Bar | undefined): Bar | null {
  const legs = formulaLegs(formula)
  const bars = new Map(legs.map((leg) => [leg, bar(leg)]))
  const first = bars.get(legs[0])
  if (!first || [...bars.values()].some((item) => !item)) return null
  const of = (field: 'open' | 'high' | 'low' | 'close') => evaluate(formula, (leg) => bars.get(leg)![field])
  const open = of('open')
  const close = of('close')
  if (!Number.isFinite(open) || !Number.isFinite(close)) return null
  const range = [open, close, of('high'), of('low')].filter(Number.isFinite)
  return { time: first.time, open, high: Math.max(...range), low: Math.min(...range), close, volume: 0 }
}

/** 按开盘时间对齐各腿的 K 线（按时间升序）；另一条腿没开盘的时刻不拿旧价顶。 */
export function formulaBars(formula: Formula, history: ReadonlyMap<string, readonly Bar[]>): Bar[] {
  const byTime = new Map(
    formulaLegs(formula).map((leg) => [leg, new Map(history.get(leg)?.map((item) => [item.time, item]))]),
  )
  const [first] = formulaLegs(formula)
  return (history.get(first) ?? []).flatMap(({ time }) => {
    const joined = formulaBar(formula, (leg) => byTime.get(leg)?.get(time))
    return joined ? [joined] : []
  })
}

/**
 * 只有 K 线的公式数据源：请求里的 symbol 是公式品种的 id，拆出各腿向 feedFor 给的数据源取。
 * 逐笔、盘口公式品种没有，不提供。
 */
export function formulaFeed(feedFor: (legRef: string) => Datafeed): Datafeed {
  const read = (ref: string): Formula => {
    const formula = parseFormulaRef(ref)
    if (!formula) throw new Error(`not a formula ref: ${ref}`)
    return formula
  }
  // 图表先订阅、后取历史（attachDatafeed）：取到最新一段时把末根各腿的值交给已有的订阅，它才知道图上有这一根。
  type Loaded = { time: number; legs: ReadonlyMap<string, Bar> }
  const subscribers = new Map<string, Set<(loaded: Loaded) => void>>()
  const key = (request: { symbol: string; interval: string }) => `${request.symbol}|${request.interval}`
  return {
    async getBars(request) {
      const formula = read(request.symbol)
      const legs = formulaLegs(formula)
      let end = request.end
      // 两条腿交易时间不同时（周末的币对 A 股），各自最新那一批可能一根都对不上：退到每条腿都到过的时刻再取。
      // 每退一次至少让一条腿对齐，所以最多退腿数那么多次。
      for (let attempt = 0; ; attempt++) {
        const history = await Promise.all(
          legs.map(
            async (symbol) =>
              [
                symbol,
                await feedFor(symbol).getBars({ ...request, symbol, ...(end === undefined ? {} : { end }) }),
              ] as const,
          ),
        )
        const joined = formulaBars(formula, new Map(history))
        const reached = Math.min(...history.map(([, bars]) => bars.at(-1)?.time ?? -Infinity))
        const done =
          joined.length > 0 || attempt >= legs.length || reached === -Infinity || (end !== undefined && reached >= end)
        if (!done) {
          end = reached
          continue
        }
        if (request.end === undefined) {
          const time = joined.at(-1)?.time
          if (time !== undefined) {
            const at = history.map(([leg, bars]) => [leg, bars.find((item) => item.time === time)!] as const)
            for (const sync of subscribers.get(key(request)) ?? []) sync({ time, legs: new Map(at) })
          }
        }
        return joined
      }
    },
    subscribeBars(request, onBar, onStatus, onResetCacheNeeded) {
      const formula = read(request.symbol)
      // 各腿各自推，各腿都有的时刻才出。断线补传是一条腿一批地回放，没配上的根都要留着；配上一根就丢掉更早的。
      const seen = new Map(formulaLegs(formula).map((leg) => [leg, new Map<number, Bar>()]))
      const down = new Set<string>()
      // 已经发出去、还没走完的那根的时间：它后来算不出了（分母走到 0），让图重取，不留旧值。
      let shown: number | null = null
      let loaded: Loaded | undefined
      let asked: number | null = null
      // 图上那根现在算不出了就让图重取。另一条腿还没推这一根时拿历史里的值试：这样仍算不出才是真的算不出，不是没到齐。
      // 同一根只要一次：历史接口还没跟上实时价时，重取回来还是它。
      const drop = () => {
        if (shown === null || asked === shown) return
        const time = shown
        const known = (leg: string) =>
          seen.get(leg)?.get(time) ?? (loaded?.time === time ? loaded.legs.get(leg) : undefined)
        if (!formulaLegs(formula).every(known) || formulaBar(formula, known)) return
        asked = time
        shown = null
        onResetCacheNeeded?.()
      }
      const sync = (next: Loaded) => {
        loaded = next
        if (shown !== null && next.time < shown) return
        shown = next.time
        drop()
      }
      const own = subscribers.get(key(request)) ?? new Set()
      subscribers.set(key(request), own.add(sync))
      const stop = [...seen].map(([symbol, own]) =>
        feedFor(symbol).subscribeBars(
          { ...request, symbol },
          (bar) => {
            own.set(bar.time, bar)
            const joined = formulaBar(formula, (leg) => seen.get(leg)?.get(bar.time))
            if (!joined) {
              if (shown === bar.time) drop()
              return
            }
            asked = null
            shown = bar.time
            for (const held of seen.values()) for (const time of held.keys()) if (time < bar.time) held.delete(time)
            onBar(joined)
          },
          (ok, message) => {
            if (ok) down.delete(symbol)
            else down.add(symbol)
            onStatus?.(down.size === 0, message)
          },
          onResetCacheNeeded,
        ),
      )
      return () => {
        own.delete(sync)
        stop.forEach((unsubscribe) => unsubscribe())
      }
    },
  }
}

/** 小数位：按各腿最新价算出公式值的量级，留 6 位有效数字；还没有行情或值是 0 时给 8 位。 */
function formulaPrecision(formula: Formula, quotes: ReadonlyMap<string, Quote24h>): number {
  const value = Math.abs(evaluate(formula, (leg) => quotes.get(leg)?.last ?? NaN))
  return value > 0 && Number.isFinite(value) ? Math.min(10, Math.max(2, 5 - Math.floor(Math.log10(value)))) : 8
}

export function formulaInstrument(
  formula: Formula,
  first: Instrument,
  quotes: ReadonlyMap<string, Quote24h>,
): Instrument {
  const precision = formulaPrecision(formula, quotes)
  const code = formulaCode(formula)
  return {
    ref: formulaRef(formula),
    code,
    symbol: code,
    venue: FORMULA_VENUE,
    category: first.category,
    product: 'spot',
    base: code,
    quote: '',
    precision,
    tickSize: Number((10 ** -precision).toFixed(precision)),
  }
}

const legRank = (instrument: Instrument): number =>
  instrument.category !== 'crypto' ? 2 : instrument.product === 'spot' ? 0 : 1

/**
 * 搜索词写的是公式时的那一行：每个词按代码找品种（完全对上才算，不拿模糊匹配到的别的品种顶替），找不到的数字当常数。
 * 第一条腿之后的腿优先同场所同产品。有一个词认不出就没有这一行。
 */
export function searchFormula(
  instruments: readonly Instrument[],
  quotes: ReadonlyMap<string, Quote24h>,
  query: ParsedQuery,
  filter: SymbolFilter,
): AssetRow[] {
  // 用户写的市场、类别、场所、产品、计价币筛选对每条腿都算数；剩下的字才是公式。
  const { venues, products, quote, classes, views } = query
  let first: Instrument | undefined
  const formula = parse(query.text.trim(), (token) => {
    const wanted = token.toUpperCase()
    const searched = { ...parseSymbolQuery(token), venues, products, quote, classes, views }
    const matches = searchInstruments(instruments, quotes, searched, filter)
      .flatMap((row) => row.instruments.map((item) => item.instrument))
      .filter(
        // 原生代码（BTC-USDT-SWAP）搜出来的已经是正好那一个，代码、资产名都不这么写。
        (item) =>
          searched.native !== null || [item.code, item.symbol, item.base].some((name) => name.toUpperCase() === wanted),
      )
      // 只写资产名时加密现货优先：BTC、ETH 也是两只美股 ETF 的代码，写 BTC/ETH 要的是币。同档保持搜索结果的顺序。
      .sort((a, b) => legRank(a) - legRank(b))
    // 写全了代码的（BTCUSDT、BTCUSDT.P）就要那一个，不让同场所同产品的偏好换掉；只写资产名（BTC）的才按偏好挑。
    const exact = matches.filter((item) => item.code.toUpperCase() === wanted && item.base.toUpperCase() !== wanted)
    const found = exact.length > 0 ? exact : matches
    const leg =
      found.find((item) => item.venue === first?.venue && item.product === first?.product) ??
      found.find((item) => item.venue === first?.venue) ??
      found[0]
    if (leg) {
      first ??= leg
      return { leg: leg.ref }
    }
    return constant(token)
  })
  // A/A 恒等于 1，不出这一行。
  if (!validFormula(formula) || !first) return []
  if ('op' in formula && formula.op === '/' && print(formula.left, legCode) === print(formula.right, legCode)) return []
  const instrument = formulaInstrument(formula, first, quotes)
  if (instrument.ref.length > MAX_FORMULA_LENGTH) return []
  return [
    { base: instrument.code, category: instrument.category, instruments: [{ instrument, quote: null }], volume: 0 },
  ]
}
