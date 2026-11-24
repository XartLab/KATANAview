// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { SimClock } from './sim-feed'
import { SIM_INSTRUMENTS, simQuote, simTicker24h } from './sim-market'
import { CRYPTO_TICKERS } from '../wire/crypto'
import { describeDataset, type DatasetDefinition, type DatasetSpec, type DatasetTable } from '../wire/dataset'
import { WireError } from '../wire/protocol'

// 模拟市场的数据集（#441）：只给开发与测试，是模拟，不是真实数据（决策记录 0009）。正式构建碰不到（依赖规则 no-sim-in-product）。
// 一张「涨跌排行」：模拟品种按 24 小时涨跌幅从大到小，数全由时钟算出来（simQuote），同一时刻取两次逐项相等，分析层与浏览器测试拿它当夹具。
// 要的日子在模拟时钟的今天之后时回 not_ready（数据还没出），之前的回 source_unsupported（模拟只有当天的），用来测「取不到」的原因传到前端。
// 加密的全市场行情 crypto.tickers（#705，标准数据集，筛选器用）：四个模拟加密品种，数也全由时钟算出来；模拟永续没有资金费率，那一列是空的。
// 名字与列名用英文（新文件不进 i18n 允许清单，决策记录 0034）；取不到的原因照服务现在的写法用中文，前端原样显示。

const DAY = 86_400_000
const PROVIDER = 'sim'

export const SIM_MOVERS: DatasetDefinition = {
  id: 'sim.movers',
  name: 'Simulated movers',
  shape: 'table',
  params: z
    .object({
      /** 取前几名；不写是全部。 */
      count: z.number().int().min(1).max(SIM_INSTRUMENTS.length).optional(),
      /** 总行数（压测用）：排行之后接着按次序循环补行，涨跌与最新价各按行号做确定的小偏移；不写是排行本身。 */
      rows: z.number().int().min(1).max(1_000_000).optional(),
      /** 哪一天（UTC，YYYY-MM-DD）；不写是今天。模拟只有今天的。 */
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/)
        .optional(),
    })
    .strict(),
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'last', label: 'Last', type: 'number', role: 'value' },
    { name: 'changePercent', label: 'Change', type: 'number', unit: '%', role: 'percent' },
  ],
}

/** 模拟行情的能力声明里写的那一项。 */
export const simDatasetSpecs = (): DatasetSpec[] => [
  describeDataset(SIM_MOVERS, {
    refresh: { kind: 'interval', seconds: 5 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
  describeDataset(CRYPTO_TICKERS, {
    refresh: { kind: 'interval', seconds: 10 },
    origin: { provider: PROVIDER, official: false, note: 'Deterministic simulated data, not a real market' },
  }),
]

/** 模拟的 crypto.tickers：四个模拟加密品种此刻的 24 小时行情，按数据源给的次序（不排序，排序是筛选器的事）。 */
function simTickers(now: number): DatasetTable {
  const rows = SIM_INSTRUMENTS.flatMap((instrument) => {
    const day = instrument.category === 'crypto' ? simTicker24h(instrument, now) : null
    return day
      ? [
          {
            symbol: instrument.ref,
            base: instrument.base,
            product: instrument.product,
            last: day.last,
            changePercent: day.changePercent,
            high: day.high,
            low: day.low,
            quoteVolume: day.quoteVolume,
            fundingRate: null,
          },
        ]
      : []
  })
  return {
    dataset: CRYPTO_TICKERS.id,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows,
  }
}

/** 排行补到 total 行（分析层的大散点测试用）：第 i 行取排行的第 i % n 行，涨跌（单位 %）与最新价按 i 做确定的偏移，点才不叠在一起。 */
function padRows<Row extends { last: number; changePercent: number }>(base: Row[], total: number): Row[] {
  if (base.length === 0) return []
  return Array.from({ length: total }, (_, i) => {
    const row = base[i % base.length]
    if (i < base.length) return row
    return {
      ...row,
      changePercent: row.changePercent + (((i * 7919) % 1000) - 500) / 100,
      last: row.last * (1 + (((i * 104_729) % 1000) - 500) / 5000),
    }
  })
}

/** 按数据集取模拟的表；参数不对抛 invalid_request，没有这个数据集抛 not_found。 */
export async function querySimDataset(
  clock: Pick<SimClock, 'now'>,
  dataset: string,
  params: Record<string, unknown>,
): Promise<DatasetTable> {
  if (dataset === CRYPTO_TICKERS.id) {
    if (!CRYPTO_TICKERS.params.safeParse(params).success) throw new WireError('invalid_request', '这个数据集不要参数')
    return simTickers(clock.now())
  }
  if (dataset !== SIM_MOVERS.id) throw new WireError('not_found', `模拟行情没有数据集 ${dataset}`)
  const parsed = SIM_MOVERS.params.safeParse(params)
  if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
  const { count, date, rows: total } = parsed.data as { count?: number; date?: string; rows?: number }
  const now = clock.now()
  const today = Math.floor(now / DAY) * DAY
  const day = date === undefined ? today : Date.parse(`${date}T00:00:00Z`)
  // 模拟只有今天的：今天之后的是还没出，今天之前的是没有（不拿今天的冒充那一天）。
  if (day > today)
    throw new WireError('source_error', `${date} 的数据还没出`, { code: 'not_ready', text: `${date} 的数据还没出` })
  if (day < today)
    throw new WireError('source_error', `模拟行情只有当天的排行，没有 ${date} 的`, {
      code: 'source_unsupported',
      text: `模拟行情只有当天的排行，没有 ${date} 的`,
    })
  const rows = SIM_INSTRUMENTS.flatMap((instrument) => {
    const quote = simQuote(instrument, now)
    return quote
      ? [
          {
            symbol: instrument.ref,
            name: instrument.name ?? instrument.code,
            last: quote.last,
            changePercent: quote.changePercent,
          },
        ]
      : []
  }).sort((a, b) => b.changePercent - a.changePercent)
  return {
    dataset,
    asOf: now,
    availableAt: now,
    source: { provider: PROVIDER, fallback: false },
    rows: total === undefined ? (count === undefined ? rows : rows.slice(0, count)) : padRows(rows, total),
  }
}
