// SPDX-License-Identifier: AGPL-3.0-only

// 哪些通道的帧可以按设置压缩（#2926）：分时（秒、分钟、小时周期的 K 线与分时数据集）和日 K（日线、周线、月线、年线）。
// 只有这两类有开关，别的通道（逐笔、盘口、行情推送）不压：帧小而密，压缩只多耗 CPU。
// 周期 id 的写法见 frames.ts 的 parseFrame；这里只看单位（wire 目录不引市场包别的目录）。

export const COMPRESS_KINDS = ['intraday', 'daily'] as const
export type CompressKind = (typeof COMPRESS_KINDS)[number]

const INTRADAY_FRAME = /^(?:S|M|H)[1-9]\d*$/
const DAILY_FRAME = /^(?:D|W|MN)(?:[1-9]\d*)?$|^Y$/
const INTRADAY_DATASETS: ReadonlySet<string> = new Set(['cn.intraday'])

/** 这条通道的帧算哪一类；不属于这两类是 null。op 与参数是开通道时那一帧的。 */
export function compressKindOf(op: string, params: { interval?: unknown; dataset?: unknown }): CompressKind | null {
  if (op === 'bars.get' || op === 'bars.subscribe') {
    const { interval } = params
    if (typeof interval !== 'string') return null
    if (INTRADAY_FRAME.test(interval)) return 'intraday'
    return DAILY_FRAME.test(interval) ? 'daily' : null
  }
  if (op === 'query.get' && typeof params.dataset === 'string' && INTRADAY_DATASETS.has(params.dataset))
    return 'intraday'
  return null
}
