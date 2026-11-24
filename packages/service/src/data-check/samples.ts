// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { OHLCV_INTERVAL_NS, type OhlcvSchemaName } from '@katanaview/market/wire/standard/records'
import { instrumentIdSchema } from '@katanaview/market/wire/standard/venue'

// 样本清单（决策记录 0046）：体检对哪些品种、哪几个 schema、取多长一段。写在一个 JSON 文件里（默认 samples.json，--samples 换文件），
// 用户可以改。这里的数（取多少根、至少要几根）都是配置，不是阈值：默认值只是一个起点，足够让逐日的不变量（涨跌幅、交易日历）碰到几十个样本，
// 又不把上游一次问太多；要改就改文件。
// 窗口是相对「现在」的：终点取到「现在减去结算余量」再对齐到周期（最近这根可能还没走完，不进体检），起点往前数 bars 根。

export const SAMPLES_VERSION = 1

const ohlcvName = z.enum(['ohlcv-1s', 'ohlcv-1m', 'ohlcv-1h', 'ohlcv-1d'])

const historySchema = z
  .object({
    schema: ohlcvName,
    /** 取最近多少根。 */
    bars: z.number().int().positive(),
    /** 至少要有几根，不够算失败（不让「上游回空」也算过）；不写是 1。 */
    minRecords: z.number().int().positive().optional(),
  })
  .strict()

const sampleSchema = z
  .object({
    /** 数据源编号：binance、okx、ashare。 */
    source: z.string().min(1),
    /** 标准品种 id（代码.场所）。 */
    instrument: instrumentIdSchema,
    /** 给人看的说明（报告里不用，只在文件里写清这一条是什么）。 */
    label: z.string().optional(),
    history: z.array(historySchema).min(1),
  })
  .strict()

export const samplesFileSchema = z
  .object({
    version: z.literal(SAMPLES_VERSION),
    /** 仓库体检里，每个序列的契约检查取最近多少根（按序列自己的周期）。 */
    warehouse: z.object({ bars: z.number().int().positive() }).strict(),
    samples: z.array(sampleSchema).min(1),
  })
  .strict()

export type SamplesFile = z.infer<typeof samplesFileSchema>
export type Sample = SamplesFile['samples'][number]

/** 读样本清单；格式不对就抛，原因写清哪一项（体检不带着一份读不懂的清单往下跑）。 */
export function parseSamples(text: string): SamplesFile {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new Error(`样本清单不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
  const parsed = samplesFileSchema.safeParse(json)
  if (!parsed.success)
    throw new Error(
      `样本清单格式不对：${parsed.error.issues.map((i) => `${i.path.join('.')}：${i.message}`).join('；')}`,
    )
  return parsed.data
}

/** 窗口 [start, end)（纳秒）：终点是「现在减结算余量」对齐到周期，起点往前 bars 根。 */
export function windowOf(
  schema: OhlcvSchemaName,
  bars: number,
  nowMs: number,
  settleMs: number,
): { start: bigint; end: bigint } {
  const interval = OHLCV_INTERVAL_NS[schema]
  const settled = BigInt(Math.floor(nowMs - settleMs)) * 1_000_000n
  const end = (settled / interval) * interval
  return { start: end - interval * BigInt(bars), end }
}
