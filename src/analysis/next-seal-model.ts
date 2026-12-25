// SPDX-License-Identifier: AGPL-3.0-only
import { themesOfReasons } from '@katanaview/market/cn-themes'
import stats from './next-seal.stats.json'
import type { TableRow } from './table-rows'

// 内置工具「明天谁容易接上」（#3124）的纯计算：今天封住的票按「几点封的、封单占流通多少」摆在一张格子图上，
// 框一块，数出过去一年落在这一块的票第二天又封住的有几成；每只票再给一个估计。
// 样例 examples/a-share-board 的「盘后 · 明天轮到谁」画的是「A 板块涨完 B 板块跟」，拿真实板块日线算过站不住（见
// docs/user/ashare-metrics.md），所以换成票，数是同花顺一年的涨停池数出来的（packages/market/scripts/cn_next_seal_stats.py）。

/** 横轴的格：第 0 格是集合竞价就封的，往后每格从 TIMES[n-1] 开始。 */
export const TIMES: readonly number[] = stats.times
export const COLUMNS = TIMES.length + 1
/** 纵轴的格：第 n 格从 RATIOS[n] 开始，最上面一格不封顶。 */
export const RATIOS: readonly number[] = stats.ratios
export const ROWS = RATIOS.length
const dayOf = (compact: string) => `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6)}`
/** 数的是哪一段（含两头）。 */
export const PAST = { from: dayOf(stats.from), to: dayOf(stats.to) }

export type NextStock = {
  code: string
  name: string
  tier: number
  /** 首封是从零点数的第几分钟。 */
  minute: number
  /** 封单额占流通市值。 */
  ratio: number
  /** 涨幅限制是 20% 的（创业板、科创板）。 */
  wide: boolean
  topics: readonly string[]
  /** 过去一年像它这样封的票，第二天又封住的估计。 */
  chance: number
  /** 第二天又封住没有；还没到第二天是 null。 */
  again: boolean | null
}

/** 框的一块：开盘后到第 until 格（含）之间封上、封单占流通不低于第 least 格的。tier 0 是全部，3 是 3 板以上。 */
export type SealPick = { until: number; least: number; tier: 0 | 1 | 2 | 3; wide: boolean; auction: boolean }
/** 起始：10 点前封上、封单占流通 1% 以上，待定。 */
export const PICK: SealPick = { until: 4, least: 5, tier: 0, wide: false, auction: false }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export const columnOf = (minute: number): number => TIMES.filter((edge) => edge <= minute).length
export const rowOf = (ratio: number): number => Math.max(0, RATIOS.filter((edge) => edge <= ratio).length - 1)
/** 几板归哪一组：1、2、3 板以上。 */
export const groupOf = (tier: number): 1 | 2 | 3 => (tier >= 3 ? 3 : tier === 2 ? 2 : 1)
/** 20% 涨幅限制的：创业板 30 开头，科创板 68 开头。 */
export const isWide = (symbol: string): boolean => /(?:^|\D)(?:30|68)\d{4}(?:\D|$)/.test(symbol)

export function chanceOf(stock: Pick<NextStock, 'tier' | 'minute' | 'ratio' | 'wide'>): number {
  const { base, time, ratio, tier, wide } = stats.weights
  const sum =
    base +
    time[columnOf(stock.minute)]! +
    ratio[rowOf(stock.ratio)]! +
    tier[groupOf(stock.tier) - 1]! +
    wide[stock.wide ? 1 : 0]!
  return 1 / (1 + Math.exp(-sum))
}

/** cn.ladder 里封住的票；缺首封时刻、封单额或流通市值的摆不了，不要；北交所 30% 的那年没数过，也不要。after 是第二个交易日的梯队，没有就传 null。 */
export function nextStocks(
  ladder: readonly TableRow[],
  reasons: readonly TableRow[],
  after: readonly TableRow[] | null,
): NextStock[] {
  const topics = new Map(
    reasons.map((row) => [
      row.symbol,
      themesOfReasons(typeof row.reasons === 'string' && row.reasons ? row.reasons : undefined),
    ]),
  )
  const again = after && new Set(after.filter((row) => row.status === 'sealed').map((row) => row.symbol))
  return ladder
    .flatMap((row): NextStock[] => {
      const [sealedAt, amount, cap] = [num(row.firstSealedAt), num(row.sealAmount), num(row.floatMarketCap)]
      if (row.status !== 'sealed' || typeof row.symbol !== 'string' || row.symbol.endsWith('.BJSE')) return []
      if (sealedAt === null || amount === null || !cap) return []
      const at = new Date(sealedAt + 8 * 3_600_000)
      const stock = {
        code: row.symbol,
        name: typeof row.name === 'string' ? row.name : row.symbol,
        tier: num(row.tier) ?? 1,
        minute: at.getUTCHours() * 60 + at.getUTCMinutes(),
        ratio: amount / cap,
        wide: isWide(row.symbol),
        topics: topics.get(row.symbol) ?? [],
      }
      return [{ ...stock, chance: chanceOf(stock), again: again ? again.has(row.symbol) : null }]
    })
    .sort((a, b) => b.chance - a.chance)
}

const inTime = (column: number, pick: SealPick) => (column === 0 ? pick.auction : column <= pick.until)
/** 跟框无关的筛选：几板、要不要 20% 的、要不要竞价就封的。 */
export const counted = (stock: NextStock, pick: SealPick): boolean =>
  (pick.tier === 0 || groupOf(stock.tier) === pick.tier) &&
  (pick.wide || !stock.wide) &&
  (pick.auction || columnOf(stock.minute) > 0)
export const inside = (stock: NextStock, pick: SealPick): boolean =>
  counted(stock, pick) && inTime(columnOf(stock.minute), pick) && rowOf(stock.ratio) >= pick.least

export type Tally = { count: number; again: number }
/** 第二天赚亏：成本是涨停价。known 是有第二天日线的次数；开盘、收盘是涨跌合计（万分之一）；moves 是收盘落在跌 5% 以上、跌或平、涨、涨 5% 以上各几次。 */
export type Gain = { known: number; open: number; close: number; moves: [number, number, number, number] }
type Part = [number, number, number, number, number, number, number]
type Cell = [number, number, number, number, number, number, Part, Part]
const zeroGain = (): Gain => ({ known: 0, open: 0, close: 0, moves: [0, 0, 0, 0] })
const addPart = (gain: Gain, [known, open, close, ...moves]: Part) => {
  gain.known += known
  gain.open += open
  gain.close += close
  moves.forEach((count, index) => (gain.moves[index]! += count))
}
/** 过去一年：框里的、没接上的那些（也只看框里）、按同样筛选的全部涨停，第二天赚亏多少。 */
export function gainsOf(pick: SealPick): { box: Gain; miss: Gain; all: Gain } {
  const out = { box: zeroGain(), miss: zeroGain(), all: zeroGain() }
  for (const [tier, wide, column, row, , , missed, sealed] of stats.cells as Cell[]) {
    if ((pick.tier !== 0 && tier + 1 !== pick.tier) || (wide === 1 && !pick.wide)) continue
    if (column > 0 || pick.auction) for (const part of [missed, sealed]) addPart(out.all, part)
    if (!inTime(column, pick) || row < pick.least) continue
    for (const part of [missed, sealed]) addPart(out.box, part)
    addPart(out.miss, missed)
  }
  return out
}
/** 平均涨跌与四档各占几成；次数太少是 null。 */
export function gainText(gain: Gain): { open: number; close: number; shares: number[] } | null {
  if (gain.known < FEW) return null
  return {
    open: gain.open / gain.known / 1e4,
    close: gain.close / gain.known / 1e4,
    shares: gain.moves.map((count) => count / gain.known),
  }
}
/** 过去一年：框里的、按同样筛选的全部涨停、以及每一列（只看框的那几行）和每一行（只看框的那几列）各多少次、接上多少次。 */
export function pastOf(pick: SealPick): { box: Tally; all: Tally; columns: Tally[]; rows: Tally[] } {
  const zero = (): Tally => ({ count: 0, again: 0 })
  const out = {
    box: zero(),
    all: zero(),
    columns: Array.from({ length: COLUMNS }, zero),
    rows: Array.from({ length: ROWS }, zero),
  }
  const add = (tally: Tally, count: number, again: number) => {
    tally.count += count
    tally.again += again
  }
  for (const [tier, wide, column, row, count, again] of stats.cells as Cell[]) {
    if ((pick.tier !== 0 && tier + 1 !== pick.tier) || (wide === 1 && !pick.wide)) continue
    const [timeIn, ratioIn] = [inTime(column, pick), row >= pick.least]
    if (ratioIn) add(out.columns[column]!, count, again)
    if (timeIn) add(out.rows[row]!, count, again)
    if (timeIn && ratioIn) add(out.box, count, again)
    if (column > 0 || pick.auction) add(out.all, count, again)
  }
  return out
}

/** 少于这么多次的比例不写：十来次里碰巧几次说明不了什么。待定。 */
export const FEW = 30
export const rateOf = ({ count, again }: Tally): number | null => (count < FEW ? null : again / count)

/** 每一列从几点开始；午休并在 11:00 那一列里，画的时候那一列只算到 11:30。 */
const LUNCH = 690
const END = 900
/** 首封时刻、封单占流通 → 图上的位置（0 ~ 1，纵轴往上是大）。每格一样宽，格里按比例走。 */
export function spotOf(stock: Pick<NextStock, 'minute' | 'ratio'>): { x: number; y: number } {
  const column = columnOf(stock.minute)
  const row = rowOf(stock.ratio)
  const from = TIMES[column - 1] ?? 0
  const to = column === 0 ? 0 : Math.min(from < LUNCH ? LUNCH : END, TIMES[column] ?? END)
  const low = RATIOS[row]!
  const high = RATIOS[row + 1] ?? low * 3
  // 竞价就封的没有先后，站在格子中间；都离格边留一点。
  const across = column === 0 ? 0.5 : clamp((stock.minute + 0.5 - from) / (to - from), 0.08, 0.92)
  const up = clamp((stock.ratio - low) / (high - low), 0.08, 0.92)
  return { x: (column + across) / COLUMNS, y: (row + up) / ROWS }
}

/** 图上的位置 → 框的角：横着至少框一列，竖着至少框一行。 */
export const cornerAt = (x: number, y: number): Pick<SealPick, 'until' | 'least'> => ({
  until: clamp(Math.round(x * COLUMNS) - 1, 1, COLUMNS - 1),
  least: clamp(Math.round(y * ROWS), 0, ROWS - 1),
})

/** params 里存的（可能是旧的、手改的）→ 框。 */
export function pickOf(value: Record<string, unknown>): SealPick {
  const whole = (raw: unknown, low: number, high: number, fallback: number) =>
    typeof raw === 'number' && Number.isInteger(raw) && raw >= low && raw <= high ? raw : fallback
  return {
    until: whole(value.until, 1, COLUMNS - 1, PICK.until),
    least: whole(value.least, 0, ROWS - 1, PICK.least),
    tier: whole(value.tier, 0, 3, PICK.tier) as SealPick['tier'],
    wide: value.wide === true,
    auction: value.auction === true,
  }
}
