// SPDX-License-Identifier: AGPL-3.0-only
// 异动边缘（cn.abnormalEdge）的真实源。个股日线读全市场盘后包存档（day-bars.ts），一只都不逐只请求；
// 上游请求只有基准指数日 K：最多 7 个（交易所规定的 5 个加回退），每个矩阵取一次，失败的下次再取。

import { abnormalRows } from '@katanaview/market/cn-abnormal'
import { DEVIATION_BENCHMARKS } from '@katanaview/market/rules-cn'
import { CN_ABNORMAL_EDGE } from '@katanaview/market/wire/cn/cycle'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import type { Matrix } from './day-bars-calc.ts'
import { closeOf } from './pools.ts'

/** 够盖住整份日线存档（260 个交易日）再多几根。 */
export const ABNORMAL_INDEX_BARS = 300

export const abnormalEdgeSpec = (): DatasetSpec =>
  describeDataset(CN_ABNORMAL_EDGE, {
    refresh: { kind: 'once' },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 数据集的来源说明，跟别的 A 股数据集一样写给接入方看
    origin: { provider: 'tdx', official: false, note: '通达信盘后包日线与指数日 K，按交易所公式自算' },
  })

export function createAbnormalEdge(options: {
  matrixAt: (date: string | undefined) => Promise<{ matrix: Matrix; end: number }>
  /** 一个指数的日涨跌幅（小数）：日期 → 涨跌幅。取不到抛错。 */
  indexChanges: (ref: string) => Promise<ReadonlyMap<string, number>>
  now?: () => number
  log?: (message: string, error?: unknown) => void
}) {
  const now = options.now ?? Date.now
  const cache = new WeakMap<Matrix, Map<string, Promise<ReadonlyMap<string, number> | null>>>()

  async function benchmarksOf(matrix: Matrix) {
    let pending = cache.get(matrix)
    if (!pending) cache.set(matrix, (pending = new Map()))
    const out = new Map<string, ReadonlyMap<string, number>>()
    await Promise.all(
      DEVIATION_BENCHMARKS.map(async (ref) => {
        let request = pending.get(ref)
        if (!request) {
          request = options.indexChanges(ref).catch((error: unknown) => {
            options.log?.(`异动边缘：基准指数 ${ref} 的日线取不到`, error)
            pending.delete(ref)
            return null
          })
          pending.set(ref, request)
        }
        const changes = await request
        if (changes) out.set(ref, changes)
      }),
    )
    return out
  }

  return {
    async query(date: string | undefined): Promise<DatasetTable> {
      const { matrix, end } = await options.matrixAt(date)
      const { rows, computed } = abnormalRows({
        calendar: matrix.calendar,
        stored: matrix.stored,
        end,
        series: matrix.series,
        benchmarks: await benchmarksOf(matrix),
      })
      // 一只都算不了（指数全取不到、存档太短）：写原因，不回一张全是判不了的表。
      if (computed === 0)
        throw new WireError(
          'source_error',
          `到 ${matrix.calendar[end]} 一只票都算不出偏离值：基准指数日线取不到，或日线存档太短`,
          { code: 'not_ready', text: '日线或指数数据不够' },
        )
      return {
        dataset: CN_ABNORMAL_EDGE.id,
        asOf: closeOf(matrix.calendar[end]!),
        availableAt: now(),
        source: { provider: 'tdx', fallback: false },
        rows,
      }
    },
  }
}
