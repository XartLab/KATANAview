// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { FetchFreshness, FetchSummary } from '../../analysis/fetching'
import { isBlank, MAIN_TABLE } from './tile-answer'

// 一格叠着几个页签时，默认的那个这天没有数就先看下一个有数的（#3124）。只在这次会话里换，不改布局；人点过页签就听他的。

type Ask = NonNullable<FetchFreshness['ask']>
export type Skips = {
  /** 记的是哪一天的：换了日期重来。 */
  day: string
  /** 这天没有数的工具，和再问一次它那几张表的办法。 */
  none: ReadonlyMap<string, readonly { dataset: string; ask: Ask }[]>
  /** 人点过页签。 */
  touched: boolean
}
const NONE: Skips['none'] = new Map()
export const NOTHING_SKIPPED: Skips = { day: '', none: NONE, touched: false }

/** 换了日期就当没记过。 */
export const skipsOf = (skips: Skips, day: string): Skips =>
  skips.day === day ? skips : { day, none: NONE, touched: false }

/** 现在画哪个页签；passed 是跳过了前面没有数的。 */
export function shownTab(
  skips: Skips,
  tools: readonly string[],
  active: number,
  free: boolean,
): { shown: number; passed: boolean } {
  const next = tools.findIndex((id) => !skips.none.has(id))
  const passed = free && !skips.touched && active === 0 && next > 0
  return { shown: passed ? next : active, passed }
}

/**
 * 这个工具这天没有数：一行都没取到、起码一张是本来就没有、别的也都取完了没取坏（没选板块时的成分是空表）；
 * 或少了主表；或取到的表说的就是没有（blank）。
 */
export const hasNothing = (
  tool: string,
  summary: Pick<FetchSummary, 'rows' | 'queries'> | null,
  blank: boolean,
): boolean => {
  const { rows, queries } = summary ?? { rows: 0, queries: [] }
  const gone = queries.filter((query) => query.absent === true)
  const done = queries.every((query) => query.absent === true || (query.lastSuccessAt !== null && !query.lastError))
  return blank || (gone.length > 0 && rows === 0 && done) || gone.some((query) => query.dataset === MAIN_TABLE[tool])
}

/** 记下这个工具这天没有数；已经记过的原样返回。 */
export function skipTool(skips: Skips, tool: string, queries: readonly FetchFreshness[]): Skips {
  if (skips.none.has(tool)) return skips
  const asks = queries.flatMap(({ dataset, ask }) => (dataset && ask ? [{ dataset, ask }] : []))
  return { ...skips, none: new Map([...skips.none, [tool, asks]]) }
}

/** 数来了就把页签还回来：再问一遍记着没有数的工具，有了的不再跳过。问不到的留着，下回再问。 */
export async function askSkipped(skips: Skips): Promise<readonly string[]> {
  const back: string[] = []
  for (const [tool, asks] of skips.none) {
    const main = MAIN_TABLE[tool]
    const wanted = main ? asks.filter((item) => item.dataset === main) : asks
    const got = await Promise.allSettled(wanted.map((item) => item.ask()))
    const tables = new Map<string, readonly DatasetRow[]>()
    got.forEach((result: PromiseSettledResult<DatasetTable>, at) => {
      if (result.status === 'fulfilled') tables.set(wanted[at].dataset, result.value.rows)
    })
    if ([...tables.values()].some((rows) => rows.length > 0) && !isBlank(tool, tables)) back.push(tool)
  }
  return back
}

export const unskip = (skips: Skips, tools: readonly string[]): Skips =>
  tools.length === 0 ? skips : { ...skips, none: new Map([...skips.none].filter(([tool]) => !tools.includes(tool))) }
