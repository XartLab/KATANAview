// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, PriceLimitSpan, StudyMarket } from '../model/types'
import { upDown } from './study-kit'
import { emptyOutput, type MarkBadge, type MarkText, type StudyDef, type StudyNote } from './types'

// 涨跌停标记与连板数（A 股，TSP 对齐表 I05 的图表部分，#2842）：日 K 上逐根判涨停、跌停、炸板、跌停翘板、地天板、天地板，数连板。
//
// 口径照 tick-stock-panel（MIT，提交 ee36b0f，2026-12-15 读），按本包的指标写法重写，没有拷代码：
// - 判定价 = 生效涨跌停价 ∓ 半个最小价位，收盘 ≥ 涨停判定价即涨停、≤ 跌停判定价即跌停（backend/app/indicators/pipeline.py:927-938）；
//   TSP 写死 0.005（0.01 元价位的一半），这里取 tickSize / 2，基金、可转债的 0.001 价位也对。
// - 涨跌停价 = 前收 ×（1 ± 涨跌幅），整数价位上四舍五入（price_limits.py:213-218 polars_limit_price）；前收是上一根 K 线的收盘
//   （停牌缺日时就是停牌前最后一根，所以停牌不断板：连板按 K 线的根数数，跟 TSP 按行 cum_sum 一致，pipeline.py:942-990）。
// - 炸板：最高 ≥ 涨停判定价、收盘 < 涨停判定价（backend/app/strategy/signal_seeds.py:32-47 的 broken_limit_up）；
//   跌停翘板：最低 ≤ 跌停判定价、收盘 > 跌停判定价（frontend/src/lib/daily-candle-events.ts:26-29）。
// - 地天板、天地板 TSP 没有单列，在同一组判定价上推：收在涨停、最低到过跌停是地天板；收在跌停、最高到过涨停是天地板。
// 金样例 fixtures/tsp-limit-signals.json 由 TSP 的 compute_limit_signals 真跑出来（scripts/tsp_limit_signals_reference.py），
// limit-board.test.ts 逐项对。
//
// 为什么判定写在图表包、不直接调市场包的 limitStreaks（packages/market/src/cn-limit-streak.ts）：图表包不依赖市场包（依赖规则
// chart-standalone），指标只吃 K 线与 StudyEnv；ChartOptions.market 是数据（引擎拿 JSON 比对它变没变），放不进函数。
// 所以「规则」由宿主照市场包的规则表逐段算好、按日期给（StudyMarket.priceLimits：板别、ST、创业板改制、新股上市初期），
// 这里只做「前收 × 涨跌幅 取整到价位、比收盘」这一步。它跟市场包 limitPrices / limitStreaks 的一致性由应用里的对拍测试守着
// （src/panels/chart/limit-board-parity.test.ts：同一份金样例两边算，逐根相等）。
//
// 只在日 K 上标：涨跌停是按交易日算的，分钟 K 上的一根不是一天，读数写「只在日 K」。

const DAY = 86_400_000
/** 不给最小价位时按 A 股股票的 0.01 元（深交所《交易规则（2026年修订）》3.3.11）。 */
const DEFAULT_TICK = 0.01

export type LimitKind = 'limitUp' | 'limitDown' | 'broken' | 'recovery' | 'floorToCeiling' | 'ceilingToFloor'

/** 一根的判定：percent 这一天的涨跌幅（null 不设或没有前收）；up / down 是涨跌停价；kind 是这一根算什么（没事是 null）；ups / downs 是连板数。 */
export type LimitDay = {
  percent: number | null
  up: number | null
  down: number | null
  kind: LimitKind | null
  ups: number
  downs: number
}

const decimals = (step: number) => {
  const text = String(step)
  const dot = text.indexOf('.')
  return dot < 0 ? 0 : text.length - dot - 1
}

/**
 * 涨跌停价：前收 ×（1 ± 涨跌幅），整数价位上四舍五入；离前收不足一个价位时按一个价位（深交所《交易规则（2026年修订）》3.3.14、3.3.19）。
 * 跟市场包 rules.ts 的 limitPrices 同一个算法（应用里的对拍测试守着）。
 */
export function limitPricesOf(prev: number, percent: number, tick: number): { up: number; down: number } {
  const ticks = Math.round(prev / tick)
  // 涨跌幅可以有一位小数（可转债首日 57.3%），放大十倍做整数。
  const scaled = Math.round(percent * 10)
  const up = Math.max(ticks + 1, Math.floor((ticks * (1000 + scaled) + 500) / 1000))
  const down = Math.max(0, Math.min(ticks - 1, Math.floor((ticks * (1000 - scaled) + 500) / 1000)))
  const places = decimals(tick)
  return { up: Number((up * tick).toFixed(places)), down: Number((down * tick).toFixed(places)) }
}

/** 日 K 的交易日：柱的时间戳是交易日的 UTC 0 点（ChartOptions.dayBars 的约定）。 */
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)

/** 逐根的判定（纯函数）。market 是 null 或没有任何涨跌幅时每根都是「没事」。 */
export function limitDays(bars: readonly Bar[], market: StudyMarket | null | undefined): LimitDay[] {
  const tick = market?.tickSize && market.tickSize > 0 ? market.tickSize : DEFAULT_TICK
  const tolerance = tick / 2
  const spans: readonly PriceLimitSpan[] = market?.priceLimits ?? [
    { from: null, percent: market?.priceLimitPercent ?? null },
  ]
  const out: LimitDay[] = []
  let span = 0
  let ups = 0
  let downs = 0
  for (let index = 0; index < bars.length; index++) {
    const bar = bars[index]
    const day = dayOf(bar.time)
    // 柱按时间排，段也按日期排：指针只往前走。
    while (span + 1 < spans.length && (spans[span + 1].from ?? '') <= day) span++
    const rule = spans[span]
    const percent = rule && (rule.from === null || rule.from <= day) ? rule.percent : null
    const prev = index > 0 ? bars[index - 1].close : 0
    const limits = percent !== null && prev > 0 && bar.close > 0 ? limitPricesOf(prev, percent, tick) : null
    let kind: LimitKind | null = null
    if (limits) {
      const isUp = bar.close >= limits.up - tolerance
      const isDown = bar.close <= limits.down + tolerance
      const touchedUp = bar.high >= limits.up - tolerance
      const touchedDown = bar.low > 0 && bar.low <= limits.down + tolerance
      kind =
        isUp && touchedDown
          ? 'floorToCeiling'
          : isDown && touchedUp
            ? 'ceilingToFloor'
            : isUp
              ? 'limitUp'
              : isDown
                ? 'limitDown'
                : touchedUp
                  ? 'broken'
                  : touchedDown
                    ? 'recovery'
                    : null
    }
    const closedUp = kind === 'limitUp' || kind === 'floorToCeiling'
    const closedDown = kind === 'limitDown' || kind === 'ceilingToFloor'
    ups = closedUp ? ups + 1 : 0
    downs = closedDown ? downs + 1 : 0
    out.push({ percent: limits ? percent : null, up: limits?.up ?? null, down: limits?.down ?? null, kind, ups, downs })
  }
  return out
}

/**
 * 这个指标写在图上的字（英文默认；宿主按 `study.limit-board.text.<键>` 给当前语言，见 StudyDef.notes）。
 * 徽标上的短字放得下才写；verdict* 是读数与悬停第一行；upPrice / downPrice 是悬停里的涨跌停价与判定价，bar 是这一根的高低收。
 */
const TEXTS = {
  dailyOnly: 'Daily bars only',
  noLimits: 'No price limits for this symbol',
  first: 'Limit up',
  boards: '{n} boards',
  down: 'Limit down',
  downs: '{n} limit-downs',
  broken: 'Broken',
  recovery: 'Pried',
  floorToCeiling: 'Floor→ceiling',
  ceilingToFloor: 'Ceiling→floor',
  verdictUp: 'Limit up · board {n}',
  verdictDown: 'Limit down · {n} in a row',
  verdictBroken: 'Broken: touched limit up, closed below',
  verdictRecovery: 'Pried: touched limit down, closed above',
  verdictFloorToCeiling: 'Floor to ceiling · board {n}',
  verdictCeilingToFloor: 'Ceiling to floor · {n} in a row',
  upPrice: 'Limit up {price} (close ≥ {at})',
  downPrice: 'Limit down {price} (close ≤ {at}) · ±{percent}%',
  bar: 'High {high} · low {low} · close {close}',
} as const
type TextKey = keyof typeof TEXTS
type Values = Readonly<Record<string, string | number>>

/** 一句字：英文默认填好占位符（宿主没给翻译时就写它），id 与 values 留给宿主换语言。 */
function say(key: TextKey, values?: Values): MarkText & { key: TextKey } {
  const text = TEXTS[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ''))
  return { key, text, id: `study.limit-board.text.${key}`, ...(values ? { values } : {}) }
}

/** 徽标上的字（短，放得下才写，见 MarkBadge）。 */
function badgeText(day: LimitDay) {
  switch (day.kind) {
    case 'limitUp':
      return day.ups >= 2 ? say('boards', { n: day.ups }) : say('first')
    case 'limitDown':
      return day.downs >= 2 ? say('downs', { n: day.downs }) : say('down')
    case 'broken':
      return say('broken')
    case 'recovery':
      return say('recovery')
    case 'floorToCeiling':
      return say('floorToCeiling')
    default:
      return say('ceilingToFloor')
  }
}

/** 读数与悬停第一行：这一根算什么、第几板。 */
function verdict(day: LimitDay) {
  switch (day.kind) {
    case 'limitUp':
      return say('verdictUp', { n: day.ups })
    case 'limitDown':
      return say('verdictDown', { n: day.downs })
    case 'broken':
      return say('verdictBroken')
    case 'recovery':
      return say('verdictRecovery')
    case 'floorToCeiling':
      return say('verdictFloorToCeiling', { n: day.ups })
    default:
      return say('verdictCeilingToFloor', { n: day.downs })
  }
}

const UP_SIDE: ReadonlySet<LimitKind> = new Set(['limitUp', 'broken', 'floorToCeiling'])
const SOLID: ReadonlySet<LimitKind> = new Set(['limitUp', 'limitDown', 'floorToCeiling', 'ceilingToFloor'])
/**
 * 文字放不下时谁先占位：地天 / 天地最少见、最先；收在板上的（连板越多越先）次之；炸板、翘板最后。
 * 数是排序用的，只比大小。
 */
function rankOf(day: LimitDay): number {
  if (day.kind === 'floorToCeiling' || day.kind === 'ceilingToFloor') return 1000
  if (day.kind === 'limitUp') return 100 + day.ups
  if (day.kind === 'limitDown') return 100 + day.downs
  return day.kind === 'broken' ? 20 : 10
}

const strip = ({ key: _, ...text }: ReturnType<typeof say>): MarkText => text
const note = ({ key, text, values }: ReturnType<typeof say>): StudyNote => ({
  key,
  text,
  ...(values ? { values } : {}),
})
const DAILY_ONLY = note(say('dailyOnly'))
const NO_LIMITS = note(say('noLimits'))

export const LIMIT_BOARD: StudyDef = {
  id: 'limit-board',
  title: 'Limit up / down marks',
  short: 'Limits',
  overlay: true,
  precision: 0,
  notes: Object.entries(TEXTS),
  inputs: [
    { key: 'downSide', label: 'Mark limit-downs', type: 'bool', default: true, legend: false },
    { key: 'opened', label: 'Mark broken and pried boards', type: 'bool', default: true, legend: false },
  ],
  compute: (bars, inputs, env) => {
    const daily = env.intervalMs === undefined || env.intervalMs === DAY
    if (!daily) return { ...emptyOutput(), notes: bars.map(() => DAILY_ONLY) }
    const market = env.market
    const hasLimits = market
      ? (market.priceLimits ?? [{ percent: market.priceLimitPercent }]).some((span) => span.percent !== null)
      : false
    if (!hasLimits) return { ...emptyOutput(), notes: bars.map(() => NO_LIMITS) }
    const { up, down } = upDown(env)
    const days = limitDays(bars, market)
    const tick = market?.tickSize && market.tickSize > 0 ? market.tickSize : DEFAULT_TICK
    const places = decimals(tick)
    const badges: MarkBadge[] = []
    const notes: (StudyNote | null)[] = days.map((day, index) => {
      if (day.kind === null) return null
      const upSide = UP_SIDE.has(day.kind)
      if (!upSide && !inputs.downSide) return null
      if ((day.kind === 'broken' || day.kind === 'recovery') && !inputs.opened) return null
      const head = verdict(day)
      const bar = bars[index]
      const lines = [
        head,
        say('upPrice', { price: day.up!.toFixed(places), at: (day.up! - tick / 2).toFixed(places + 1) }),
        say('downPrice', {
          price: day.down!.toFixed(places),
          at: (day.down! + tick / 2).toFixed(places + 1),
          percent: day.percent!,
        }),
        say('bar', { high: bar.high.toFixed(places), low: bar.low.toFixed(places), close: bar.close.toFixed(places) }),
      ]
      const solid = SOLID.has(day.kind)
      const closedUp = day.kind === 'limitUp' || day.kind === 'floorToCeiling' || day.kind === 'broken'
      badges.push({
        index,
        position: upSide ? 'above' : 'below',
        text: strip(badgeText(day)),
        color: closedUp ? up : down,
        style: solid ? 'solid' : 'outline',
        rank: rankOf(day),
        id: `${index}`,
        tooltip: lines.map(strip),
        value: upSide ? bar.high : bar.low,
      })
      return note(head)
    })
    return { ...emptyOutput(), marks: { badges }, notes }
  },
}
