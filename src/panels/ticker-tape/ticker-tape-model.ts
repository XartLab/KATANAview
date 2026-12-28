// SPDX-License-Identifier: AGPL-3.0-only
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import type { TickerItem } from '@katana-ui/react/quotes'
import { formatPrice, watchRow } from '../kit/symbol/watchlist-model'

// 跑马灯（#707）的纯逻辑：一条里每个品种写什么、往哪个方向着色，滚多快。

export type TapeItem = TickerItem & { ref: string; price: string }

export function tapeItems(
  refs: readonly string[],
  instrument: (ref: string) => Instrument | undefined,
  quote: (ref: string) => Quote24h | null,
): TapeItem[] {
  return refs.map((ref) => {
    const row = watchRow(ref, instrument(ref), quote(ref))
    const last = row.data?.last ?? Number.NaN
    const changePct = row.data?.changePercent ?? Number.NaN
    return {
      id: ref,
      ref,
      symbol: row.code,
      name: row.name,
      last,
      price: Number.isFinite(last) ? formatPrice(last, row.precision) : '—',
      changePct,
      change: changePct > -100 ? last - last / (1 + changePct / 100) : Number.NaN,
    }
  })
}

/** 速度档：每个品种走过去用几秒（一条越长转一圈越久，单个品种的速度不变）。 */
export const SPEEDS = ['slow', 'normal', 'fast'] as const
export type Speed = (typeof SPEEDS)[number]
const SECONDS_PER_ITEM: Record<Speed, number> = { slow: 6, normal: 4, fast: 2 }

export const speedOf = (value: unknown): Speed => (SPEEDS.includes(value as Speed) ? (value as Speed) : 'normal')

/**
 * 一圈的时长（秒）：一圈走过一份列表（轨道左移一份的宽度，下一份正好接上）。跟接了几份无关，
 * 拖宽拖窄面板、份数变了时时长不变，动画不跳。
 */
export const loopSeconds = (items: number, speed: Speed) => Math.max(1, items) * SECONDS_PER_ITEM[speed]

/** 一份列表比条窄时要接几份才铺满：轨道放两倍这么多份，左移一份的宽度时后面仍然铺满条。 */
export const copiesToFill = (stripWidth: number, groupWidth: number) =>
  groupWidth <= 0 ? 1 : Math.max(1, Math.ceil(stripWidth / groupWidth))
