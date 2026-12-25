// SPDX-License-Identifier: AGPL-3.0-only
// 连板梯队每只票另带的三样（#2463、#3124）：题材与涨停原因来自涨停原因表（同花顺），分时小图来自「快要封板的票」存的每分钟价格。
// 封过板的票当天最高价一定到过涨停价，所以都在那张表里，不另外取分时。
// 这三样不等：那张表第一次要补齐一百来只的分时（约 20 秒），梯队先出来，下一轮刷新（60 秒）再带上；取不到的那样空着，不连累梯队。

import { nearSpark, readNearTrail } from '@katanaview/market/cn-near-limit'
import { cnThemeRows, themesOfReasons } from '@katanaview/market/cn-themes'
import type { LadderExtras } from '@katanaview/market/cn-pools-derived'
import type { DatasetTable } from '@katanaview/market/wire/dataset'

const PATIENCE = 1500

export function createLadderExtras(options: {
  reasons: (date: string) => Promise<DatasetTable>
  trails: (date: string) => Promise<DatasetTable>
  /** 最多等多久（毫秒）。 */
  patience?: number
  log?: (message: string, error?: unknown) => void
}): (date: string) => Promise<LadderExtras & { missing: readonly string[] }> {
  const patience = options.patience ?? PATIENCE
  const soon = async (name: string, load: () => Promise<DatasetTable>): Promise<DatasetTable | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const table = load().catch((error: unknown) => {
      options.log?.(`连板梯队：${name} 没取到，那一列空着`, error)
      return null
    })
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), patience)
    })
    return Promise.race([table, late]).finally(() => clearTimeout(timer))
  }
  return async (date) => {
    const [reasons, trails] = await Promise.all([
      soon('reasons', () => options.reasons(date)),
      soon('trails', () => options.trails(date)),
    ])
    // 一只票写着几个题材时，题材列取今天涨停最多的那个（同数取写在前面的），这样同一个题材的票写的是同一个词。
    const counts = new Map(cnThemeRows(reasons?.rows ?? []).map((row) => [row.theme, Number(row.count)]))
    const themes = new Map<string, string>()
    const texts = new Map<string, string>()
    for (const row of reasons?.rows ?? []) {
      const [first, ...rest] = themesOfReasons(row.reasons)
      if (first === undefined) continue
      texts.set(String(row.symbol), String(row.reasons))
      const main = rest.reduce(
        (best, theme) => ((counts.get(theme) ?? 0) > (counts.get(best) ?? 0) ? theme : best),
        first,
      )
      themes.set(String(row.symbol), main)
    }
    const sparks = new Map<string, readonly number[]>()
    const paths = (trails?.rows ?? []).map((row) => ({ row, trail: readNearTrail(row.trail) }))
    const end = Math.max(0, ...paths.map(({ trail }) => trail.at(-1)?.[0] ?? 0))
    for (const { row, trail } of paths) {
      const spark = nearSpark(trail, Number(row.limitPercent), end)
      if (spark.length > 1) sparks.set(String(row.symbol), spark)
    }
    // 没等到的写进来源的「不全」（pools.ts），格头的 ⓘ 变色，不让空列看着像没有这个功能。
    const missing = [...(reasons ? [] : ['themes and reasons']), ...(trails ? [] : ['intraday lines'])]
    return { themes, reasons: texts, sparks, missing }
  }
}
