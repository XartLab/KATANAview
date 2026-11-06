// SPDX-License-Identifier: AGPL-3.0-only
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote } from './sim-market'
import { CN_SNAPSHOT } from '../wire/cn/market'
import { describeDataset, type DatasetRow, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟 A 股的全市场快照（cn.snapshot，#464）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 和真实源同样的编号与字段（market wire/cn/market.ts）；模拟 A 股品种各一行，行情取模拟行情的最新一天（simQuote），同一时刻取两次逐项相等。
// 换手率按品种的种子算一个固定值；模拟行情没有开盘价，快照也不给（跟真实的腾讯快照一样，日内、跳空榜因此写缺什么）。
// 品种是「代码.场所」（600519.XSHG 这样的，跟模拟的涨停池一样），点它能在模拟的图上打开。

const PROVIDER = 'sim'

export const simCnSnapshotSpecs = (): DatasetSpec[] => [
  describeDataset(CN_SNAPSHOT, {
    refresh: { kind: 'interval', seconds: 60 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

export const isSimCnSnapshot = (dataset: string): boolean => dataset === CN_SNAPSHOT.id

/** 取模拟快照；参数不对抛 invalid_request。venue 只留那个交易所的模拟 A 股。 */
export async function querySimCnSnapshot(
  clock: Pick<SimClock, 'now'>,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  const parsed = CN_SNAPSHOT.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const { venue } = parsed.data as { venue?: string }
  const now = clock.now()
  const rows: DatasetRow[] = SIM_INSTRUMENTS.flatMap((instrument) => {
    if (instrument.quote !== 'CNY' || !instrument.board || (venue && instrument.venue !== venue)) return []
    const quote = simQuote(instrument, now)
    return [
      {
        symbol: instrument.ref,
        name: instrument.name ?? instrument.code,
        board: instrument.board,
        last: quote?.last ?? null,
        changePercent: quote?.changePercent ?? null,
        amount: quote?.quoteVolume ?? null,
        volume: quote ? Math.round(quote.quoteVolume / quote.last) : null,
        turnoverRate: Math.round((1 + (instrument.sim.seed % 97) / 10) * 100) / 100,
        volumeRatio: 1,
        marketCap: quote ? Math.round(quote.last * 2e9) : null,
        floatMarketCap: quote ? Math.round(quote.last * 1e9) : null,
      },
    ]
  })
  return { dataset: CN_SNAPSHOT.id, asOf: now, availableAt: now, source: { provider: PROVIDER, fallback: false }, rows }
}
