// SPDX-License-Identifier: AGPL-3.0-only
// 复权因子数据集 cn.adjustFactors（#462，给复权开关 #460 用；标准定义在市场包 wire/cn/market.ts）：新浪 hfq.js，按需逐只取。
// 新浪限频很严（sina.ts），所以每只一天只问一次：缓存到北京时间换日，同时来的请求共用一次，失败的不留。
// 只有股票问上游；指数没有除权，直接回空表；ETF 明说不支持（见 query）。取不到的原因照这个连接器别处的写法用中文。

import { CN_ADJUST_FACTORS } from '@katanaview/market/wire/cn/market'
import { describeDataset, type DatasetSpec, type DatasetTable } from '@katanaview/market/wire/dataset'
import { WireError } from '@katanaview/market/wire/protocol'
import { UpstreamError } from '../http.ts'
import { beijingDate } from './periods.ts'
import type { Sina } from './sina.ts'
import { kindOf, parseRef, refOf } from './symbols.ts'

export const factorsSpec = (): DatasetSpec =>
  describeDataset(CN_ADJUST_FACTORS, {
    refresh: { kind: 'once' },
    origin: {
      provider: 'sina',
      official: false,
      note: 'Sina Finance adjustment factors (public web data, not an official API; strict rate limit)',
    },
  })

export type FactorsOptions = { sina: Sina; now?: () => number }

type Entry = { day: string; table: Promise<DatasetTable> }

export function createFactors(options: FactorsOptions) {
  const now = options.now ?? Date.now
  const cache = new Map<string, Entry>()

  async function load(ref: string): Promise<DatasetTable> {
    const symbol = parseRef(ref)!
    const factors = kindOf(symbol)?.kind === 'stock' ? await options.sina.factors(symbol) : []
    const fetchedAt = now()
    return {
      dataset: CN_ADJUST_FACTORS.id,
      asOf: fetchedAt,
      availableAt: fetchedAt,
      source: { provider: 'sina', fallback: false },
      rows: factors.map(({ time, factor }) => ({ date: time, factor })),
    }
  }

  return {
    async query(params: Record<string, unknown>): Promise<DatasetTable> {
      const parsed = CN_ADJUST_FACTORS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      const symbol = parseRef(parsed.data.symbol)!
      const kind = kindOf(symbol)?.kind
      // ETF 的 hfq.js 是另一套口径：f 恒为 1，份额拆分在 s（乘），现金分红在 u（累计、加减），不是一个比例因子（2026-10-23 实测
      // 510500、510300、159915）。合成公式还没拿真 K 线核对，先明说不支持，不回一列 1 冒充「没有除权」。
      if (kind !== 'stock' && kind !== 'index') {
        // 原因写在 new …Error 里（决策记录 0034 只放行这里的中文）。
        const { message } = new Error(
          `A 股公开数据的复权因子这一版只有股票，${parsed.data.symbol} 不是股票（ETF 的复权口径不同，还没接）`,
        )
        throw new WireError('source_error', message, { code: 'source_unsupported', text: message })
      }
      const ref = refOf(symbol)
      const day = beijingDate(now())
      let entry = cache.get(ref)
      if (!entry || entry.day !== day) {
        for (const [key, old] of cache) if (old.day !== day) cache.delete(key)
        const created: Entry = { day, table: load(ref) }
        entry = created
        cache.set(ref, created)
        created.table.catch(() => {
          if (cache.get(ref) === created) cache.delete(ref)
        })
      }
      try {
        return await entry.table
      } catch (error) {
        if (!(error instanceof UpstreamError)) throw error
        throw new WireError('source_error', error.message, { code: error.failure, text: error.message })
      }
    },
  }
}
