// SPDX-License-Identifier: AGPL-3.0-only
// 偏离异动 cn.deviation（#2659，标准定义在 market wire/cn/deviation.ts，算法在市场包 cn-deviation.ts，口径照 tick-stock-panel 的异动监控「偏移异动」）：
// - 个股：全市场日线存档（day-bars.ts）里的收盘与交易所口径的昨收；往日就是存档里那一天，同一套算法回算。
// - 基准：规则表里的几个指数（DEVIATION_BENCHMARKS）的日线，走 A 股行情源的日线（有块缓存），一份存档矩阵取一次；
//   单个指数取不到时那只指数缺，规则里的回退指数顶上（同 TSP 的回退）；全取不到写原因，不当 0。
// - 盘中不叠加今天的实时涨跌（TSP 会叠）：存档是收盘后的盘后包，今天的要 17:30 之后才有；盘中看「明日触发所需」那一列，等价于问今天收盘要多少。

import { deviationRows } from '@katanaview/market/cn-deviation'
import { DEVIATION_BENCHMARKS } from '@katanaview/market/rules-cn'
import { CN_DEVIATION } from '@katanaview/market/wire/cn/deviation'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { Matrix } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

export const deviationSpec = (): DatasetSpec =>
  describeDataset(CN_DEVIATION, {
    refresh: { kind: 'interval', seconds: 600 },
    origin: {
      provider: 'local-archive',
      official: false,
      note: 'Computed from this machine’s archive of daily bars and benchmark index daily bars with the exchanges’ abnormal-fluctuation deviation rules; not an exchange announcement',
    },
  })

export type DeviationOptions = {
  /** 全市场日线矩阵与终点下标（index.ts 的 matrixAt：date 不写是存档最后一天）。 */
  matrixAt: (date: string | undefined) => Promise<{ matrix: Matrix; end: number }>
  /** 一个指数的日涨跌幅（%）：日期 → 涨跌幅。取不到抛错。 */
  indexChanges: (ref: string) => Promise<Map<string, number>>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}

export function createDeviation(options: DeviationOptions) {
  const now = options.now ?? Date.now
  /** 一份矩阵取一次基准（矩阵换了，即存档多了一天，才重取）。 */
  const benchmarks = new WeakMap<Matrix, Promise<Map<string, Map<string, number>>>>()

  function benchmarksOf(matrix: Matrix) {
    let pending = benchmarks.get(matrix)
    if (!pending) {
      pending = (async () => {
        const out = new Map<string, Map<string, number>>()
        const failures: string[] = []
        await Promise.all(
          DEVIATION_BENCHMARKS.map(async (ref) => {
            try {
              out.set(ref, await options.indexChanges(ref))
            } catch (error) {
              failures.push(ref)
              options.log?.(`偏离异动：基准指数 ${ref} 的日线取不到`, error)
            }
          }),
        )
        if (out.size === 0) {
          benchmarks.delete(matrix)
          throw new WireError('source_error', `偏离值要的基准指数日线都取不到（${failures.join('、')}），稍后再试`, {
            code: 'error',
            text: '基准指数日线取不到',
          })
        }
        return out
      })()
      benchmarks.set(matrix, pending)
    }
    return pending
  }

  async function query(date: string | undefined): Promise<DatasetTable> {
    const { matrix, end } = await options.matrixAt(date)
    const changes = await benchmarksOf(matrix)
    const { rows, computed } = deviationRows({
      calendar: matrix.calendar,
      stored: matrix.stored,
      end,
      series: matrix.series,
      benchmarks: changes,
    })
    if (computed === 0)
      throw new WireError(
        'source_error',
        `日线存档里到 ${matrix.calendar[end]} 还凑不齐 3 个连续存档的交易日（或基准指数那几天没数），算不了偏离值`,
        { code: 'not_ready', text: '日线存档不够' },
      )
    return {
      dataset: CN_DEVIATION.id,
      asOf: closeOf(matrix.calendar[end]!),
      availableAt: now(),
      source: { provider: 'tdx', fallback: false },
      rows,
    }
  }

  return { query }
}
