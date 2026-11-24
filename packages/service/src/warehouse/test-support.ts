// SPDX-License-Identifier: AGPL-3.0-only
import { OHLCV_INTERVAL_NS, RTYPE, type OhlcvSchemaName, type RecordOf } from '@katanaview/market/wire/standard/records'

// 仓库测试用的合成数据：固定种子的伪随机（mulberry32，同 #1621 的基准），不联网、不含任何真实行情。

export const MS = 1_000_000n
export const DAY_MS = 86_400_000

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** n 根连续的 K 线，从 startMs 起每根一个周期，价格是随机游走（A 股的分：整数分 × 1e7），成交量是整数股。 */
export function makeBars(
  schema: OhlcvSchemaName,
  instrument: string,
  startMs: number,
  count: number,
  seed = 1,
  volumeScale = 1_000_000_000n,
  withBuy = false,
): RecordOf<OhlcvSchemaName>[] {
  const random = mulberry32(seed)
  const step = OHLCV_INTERVAL_NS[schema]
  const first = BigInt(startMs) * MS
  let price = 1_000_000n
  const out: RecordOf<OhlcvSchemaName>[] = []
  for (let i = 0; i < count; i++) {
    const move = BigInt(Math.round((random() - 0.5) * 200))
    const open = price
    const close = price + move > 1n ? price + move : 1n
    const high = (open > close ? open : close) + BigInt(Math.floor(random() * 50))
    const low = (open < close ? open : close) - BigInt(Math.floor(random() * 50)) || 1n
    price = close
    out.push({
      hd: { rtype: RTYPE[schema], ts_event: first + step * BigInt(i), instrument },
      open: open * 10_000_000n,
      high: high * 10_000_000n,
      low: (low > 0n ? low : 1n) * 10_000_000n,
      close: close * 10_000_000n,
      volume: BigInt(Math.floor(random() * 100_000) + 1) * volumeScale,
    } as RecordOf<OhlcvSchemaName>)
    const bar = out[out.length - 1]
    // 主动买入量：成交量的一部分（0 到整根成交量，含两头）
    if (withBuy) bar.x_buy_volume = BigInt(Math.floor(random() * (Number(bar.volume / volumeScale) + 1))) * volumeScale
  }
  return out
}
