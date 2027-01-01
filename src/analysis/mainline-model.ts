// SPDX-License-Identifier: AGPL-3.0-only
import { cellAt, type ReplayStock } from './ladder-replay-model'

// 「主线」图（盘中页的主角）的分行：一只票只画一次，归进它最强的那个题材，几个名字不同、票却相同的题材不会重复占地方。

export type MainLane = { name: string; stocks: readonly ReplayStock[] }

const firstOf = (stock: ReplayStock): number => stock.marks[0]?.m ?? Number.POSITIVE_INFINITY

/** 高板在前；同板先封的在前。 */
export const byStrength = (a: ReplayStock, b: ReplayStock): number =>
  Number(b.sealed) - Number(a.sealed) ||
  b.tier - a.tier ||
  firstOf(a) - firstOf(b) ||
  (b.sealAmount ?? 0) - (a.sealAmount ?? 0) ||
  a.code.localeCompare(b.code)

/** 反复挑剩下的票里封住最多的题材；不到 least 只的不成一条线。 */
export function mainLanes(stocks: readonly ReplayStock[], least = 2): MainLane[] {
  let left = stocks.filter((stock) => stock.marks.length > 0)
  const lanes: MainLane[] = []
  for (;;) {
    const groups = new Map<string, ReplayStock[]>()
    for (const stock of left) {
      for (const name of new Set(stock.topics)) {
        const group = groups.get(name)
        if (group) group.push(stock)
        else groups.set(name, [stock])
      }
    }
    const score = ([, group]: [string, ReplayStock[]]): number[] => [
      group.filter((stock) => stock.sealed).length,
      Math.max(...group.map((stock) => stock.tier)),
      group.reduce((sum, stock) => sum + (stock.sealAmount ?? 0), 0),
    ]
    const best = [...groups].sort((a, b) => {
      const [left, right] = [score(a), score(b)]
      return right[0]! - left[0]! || right[1]! - left[1]! || right[2]! - left[2]! || a[0].localeCompare(b[0])
    })[0]
    if (!best || best[1].filter((stock) => stock.sealed).length < least) return lanes
    lanes.push({ name: best[0], stocks: [...best[1]].sort(byStrength) })
    const used = new Set(best[1])
    left = left.filter((stock) => !used.has(stock))
  }
}

export type Trail = { from: number; to: number; sealed: boolean }

/** 一只票从首封到 m 的一段段：封着、开着。 */
export function trailOf(stock: ReplayStock, m: number): Trail[] {
  const marks = stock.marks.filter((mark) => mark.m <= m)
  return marks.map((mark, index) => ({ from: mark.m, to: marks[index + 1]?.m ?? m, sealed: mark.sealed }))
}

/** 不成线的票归在最后一组；名字是空串。 */
export function stageLanes(stocks: readonly ReplayStock[]): MainLane[] {
  const lanes = mainLanes(stocks)
  const used = new Set(lanes.flatMap((lane) => lane.stocks))
  const rest = stocks.filter((stock) => stock.marks.length > 0 && !used.has(stock)).sort(byStrength)
  return rest.length > 0 ? [...lanes, { name: '', stocks: rest }] : lanes
}

export type Stage = {
  /** 每组的标题在哪、那一刻封住几只；那一刻一只都没碰过板的组不在里面。 */
  heads: Map<string, { top: number; sealed: number }>
  /** 每只票的行在哪；那一刻还没碰过板的不在里面。 */
  rows: Map<string, number>
  height: number
}

export const ROW = 30
export const HEAD = 44
export const OPEN = 176

/** m 那一刻的台面：封得多的题材在上，组里封着的在上，点开的那只行高一些。theme 非空只留那一组。 */
export function stageAt(
  lanes: readonly MainLane[],
  m: number,
  end: number,
  { open = null, theme = '' }: { open?: string | null; theme?: string } = {},
): Stage {
  const stage: Stage = { heads: new Map(), rows: new Map(), height: 0 }
  const now = lanes
    .filter((lane) => theme === '' || lane.name === theme)
    .map((lane) => {
      const cells = lane.stocks.map((stock) => cellAt(stock, m, end)).filter((cell) => cell.state !== 'wait')
      return { lane, cells, sealed: cells.filter((cell) => cell.state === 'sealed').length }
    })
    .filter(({ cells }) => cells.length > 0)
    .sort((a, b) => Number(a.lane.name === '') - Number(b.lane.name === '') || b.sealed - a.sealed)
  for (const { lane, cells, sealed } of now) {
    stage.heads.set(lane.name, { top: stage.height, sealed })
    stage.height += HEAD
    cells.sort((a, b) => Number(b.state === 'sealed') - Number(a.state === 'sealed') || byStrength(a.stock, b.stock))
    for (const { stock } of cells) {
      stage.rows.set(stock.code, stage.height)
      stage.height += stock.code === open ? OPEN : ROW
    }
    stage.height += 20
  }
  return stage
}

/** 午休时下午先看的两组，各最多五只：炸开没回封的（涨得多的在前），封着但封单最薄的。 */
export function noonLists(stocks: readonly ReplayStock[]): { broken: ReplayStock[]; thin: ReplayStock[] } {
  const broken = stocks.filter((stock) => !stock.sealed).sort((a, b) => (b.change ?? -100) - (a.change ?? -100))
  const thin = stocks
    .filter((stock) => stock.sealed && stock.sealAmount !== null)
    .sort((a, b) => a.sealAmount! - b.sealAmount!)
  return { broken: broken.slice(0, 5), thin: thin.slice(0, 5) }
}
