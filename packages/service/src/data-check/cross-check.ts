// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { fromFixed, msToNs } from '@katanaview/market/wire/standard/fixed'
import { type DataSource } from '@katanaview/market/wire/standard/source'
import { type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'
import { failureOf, type RowIdentity } from './audit-row.ts'
import type { CheckRow } from './report.ts'

// 跨口径检查（决策记录 0046，#1628 审查加）：同一个品种的两条路径说的是不是同一个量。
// K 线成交量（基础币数量或股数）× 每根的收盘价，加起来约等于 24 小时行情的计价币成交额（quoteVolume）。
// 口径错了（现货把计价币成交额当成交量、张数当币数、手当股）差的是 10 倍起步，所以：
// 比值在 [1/10, 10] 里算过。依据：两边都是近似，行情是滚动 24 小时、K 线按整点切（最多差一小时，约 4%），
// 用收盘价代替成交均价（一天里价格一般动几个百分点，极端行情也远不到一倍）；这些加起来远小于一个数量级，
// 而口径错误至少差一个数量级，所以一个数量级是「不会误报、也不漏报口径错」的边界。
// 前提是品种有单位价格：指数只有点位，成交额不等于「成交量 × 点位」（2026-11-06 真上游：沪深 300 差 163 倍、创业板指差 101 倍，
// 而股票与 ETF 的比值都是 1.00），所以指数不比，记未核对并写原因。
// 结果落在 [1/10, 10] 之外就失败，报告写出两边的数与比值。没有依据的更窄的界不收（#1628 审查：差在一个数量级内算过）。

/** 比值的允许范围：一个数量级。依据见上。 */
export const VOLUME_RATIO_MAX = 10
export const VOLUME_RATIO_BASIS =
  '行情是滚动 24 小时、K 线按整点切，且用收盘价代替成交均价，近似误差远小于一个数量级；口径错（计价币额当数量、张数当币数、手当股）至少差一个数量级'

const HOUR_NS = msToNs(3_600_000)
const DAY_NS = msToNs(86_400_000)

/** 用哪一档 K 线：有小时线就取最近 24 根（含还没走完的这一小时），只有日线就取最近的一根。 */
export function volumeWindow(schema: OhlcvSchemaName, nowMs: number): { start: bigint; end: bigint; keep: number } {
  const now = msToNs(nowMs)
  if (schema === 'ohlcv-1h') {
    const hour = (now / HOUR_NS) * HOUR_NS
    return { start: hour - 23n * HOUR_NS, end: now + 1n, keep: 24 }
  }
  const day = (now / DAY_NS) * DAY_NS
  return { start: day - 10n * DAY_NS, end: now + 1n, keep: 1 }
}

export type VolumeCrossInput = {
  source: DataSource
  identity: RowIdentity
  instrument: string
  schema: OhlcvSchemaName
  quote: Quote24h | undefined
  /** 这个品种不适用这条检查的原因（有就记未核对，不比）。 */
  notApplicable?: string
  /** 没有行情时写进未核对的原因。 */
  quoteMissing: string
  nowMs: number
}

export async function volumeCrossRow(input: VolumeCrossInput): Promise<CheckRow> {
  const { identity, quote } = input
  if (input.notApplicable) return { ...identity, status: 'skip', detail: input.notApplicable }
  if (!quote) return { ...identity, status: 'skip', detail: input.quoteMissing }
  if (!(quote.quoteVolume > 0))
    return { ...identity, status: 'skip', detail: '24 小时行情里没有成交额（为 0），没法比' }
  try {
    const { start, end, keep } = volumeWindow(input.schema, input.nowMs)
    const fetched = (await input.source.request!({
      schema: input.schema,
      instrument: input.instrument,
      start,
      end,
    })) as RecordOf<OhlcvSchemaName>[]
    const bars = fetched.slice(-keep)
    if (bars.length === 0) return { ...identity, status: 'skip', detail: '这个窗口里没有 K 线，没法比' }
    let notional = 0
    let volume = 0
    for (const bar of bars) {
      volume += fromFixed(bar.volume)
      notional += fromFixed(bar.volume) * fromFixed(bar.close)
    }
    if (!(notional > 0)) return { ...identity, status: 'skip', detail: `这 ${bars.length} 根 K 线没有成交，没法比` }
    const ratio = notional / quote.quoteVolume
    const text = `K 线成交量 ${fmt(volume)}（${bars.length} 根 ${input.schema}），乘收盘价约 ${fmt(notional)}；24 小时行情成交额 ${fmt(quote.quoteVolume)}；比值 ${ratio.toFixed(3)}`
    if (ratio > VOLUME_RATIO_MAX || ratio < 1 / VOLUME_RATIO_MAX)
      return {
        ...identity,
        status: 'fail',
        detail: `两边的量差了 ${(ratio >= 1 ? ratio : 1 / ratio).toFixed(1)} 倍，超出一个数量级：口径不是一回事`,
        examples: [text, `允许范围 [${1 / VOLUME_RATIO_MAX}, ${VOLUME_RATIO_MAX}]：${VOLUME_RATIO_BASIS}`],
      }
    return {
      ...identity,
      status: 'pass',
      detail: text,
      notes: [`允许范围 [${1 / VOLUME_RATIO_MAX}, ${VOLUME_RATIO_MAX}]：${VOLUME_RATIO_BASIS}`],
    }
  } catch (error) {
    return failureOf(identity, error)
  }
}

const fmt = (value: number) => (value >= 1e6 || value < 1e-3 ? value.toExponential(3) : value.toFixed(3))
