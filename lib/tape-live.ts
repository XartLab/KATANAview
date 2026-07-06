// Tape 实盘态数据层（P3）：把 /api/atrade 返回的 TDX 真分笔（TdxTick[]）映射进面板既有的
// TradePrint 渲染管线，使其可直接喂给 lib/smart-tape.ts 的聚合/过滤/大单分级/tick方向纯函数——
// 面板侧不必分叉一套平行渲染逻辑。
//
// direction 语义（tdxcli-rs serve /trade）：1=主动买 / -1=主动卖 / 0=中性（无法判定主动方）。
// TradePrint.side 只有 'buy'|'sell' 两态（聚合/买卖力量指示器等下游逻辑的既有契约，不改动），
// 中性笔按 tape 惯例回退：与上一笔价格比较，平价则延续上一笔方向（避免把中性笔都硬归买方）。
// 原始 direction 通过 TapeLiveRow.dir 原样透出，供面板渲染"中性"视觉态（不摊平进 side）。
//
// 轮询增量：/api/atrade 每次返回服务器侧最近 ~300 笔快照（非增量），本模块按 (time,price,volume,dir)
// 组合 key 去重，只把真正新出现的笔追加进滚动缓冲——避免每次轮询把整批 300 笔重新当作"新成交"打入。

import type { TradePrint } from './orderflow-data'
import type { TdxTick } from './tdx-serve'

/** A股符号判定：600519.SS / 000001.SZ / 830799.BJ 后缀。非 A 股一律不接实盘 tape。 */
export function isAShareSymbol(symbol: string): boolean {
  return /\.(SS|SZ|BJ)$/.test(symbol)
}

/**
 * 单笔 TdxTick → TradePrint。prevSide 用于中性笔（dir=0）回退方向；首笔（无 prevSide）默认 buy。
 * id 用 time+price+volume+dir 拼接哈希，跨轮询稳定（同一笔多次出现 id 相同 → 去重 key 复用）。
 */
export function mapTdxTickToTradePrint(
  tick: TdxTick,
  index: number,
  prevSide: 'buy' | 'sell' = 'buy',
): TradePrint {
  const side: 'buy' | 'sell' = tick.direction > 0 ? 'buy' : tick.direction < 0 ? 'sell' : prevSide
  return {
    id: tapeTickKey(tick) * 1000 + (index % 1000),
    time: tick.time,
    price: tick.price,
    size: tick.volume,
    side,
  }
}

/** 简单确定性数值哈希，作为去重 Set 的 key 与 TradePrint.id 基底（同一笔跨轮询产出同一值）。 */
export function tapeTickKey(tick: TdxTick): number {
  const str = `${tick.time}|${tick.price}|${tick.volume}|${tick.direction}`
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export type TapeLiveRow = TradePrint & {
  /** 原始 direction 透传（1/-1/0），供面板渲染中性视觉态；side 已按上方回退规则摊平为 buy/sell */
  dir: 1 | -1 | 0
}

/**
 * 把 serve 返回的最新快照（服务器侧时间序，通常最旧在前）映射为「最新在前」的 TapeLiveRow[]，
 * 且只保留 knownKeys 中尚未见过的新笔（增量）。返回值本身按「最新在前」排列，
 * 与面板滚动缓冲（prints state）的既有顺序约定一致，可直接 unshift 进现有数组。
 */
export function diffNewTicks(
  ticks: readonly TdxTick[],
  knownKeys: ReadonlySet<number>,
): { rows: TapeLiveRow[]; keys: number[] } {
  const rows: TapeLiveRow[] = []
  const keys: number[] = []
  let prevSide: 'buy' | 'sell' = 'buy'
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i]
    const key = tapeTickKey(tick)
    const print = mapTdxTickToTradePrint(tick, i, prevSide)
    prevSide = print.side
    if (knownKeys.has(key)) continue
    rows.push({ ...print, dir: tick.direction > 0 ? 1 : tick.direction < 0 ? -1 : 0 })
    keys.push(key)
  }
  // ticks 服务器侧通常最旧在前；新笔子集同序 → 反转成最新在前，匹配面板缓冲顺序
  rows.reverse()
  keys.reverse()
  return { rows, keys }
}

/** GET /api/atrade?symbol= 响应体（见 app/api/atrade/route.ts）。 */
export type AtradeResponse = { ticks: TdxTick[]; symbol: string; source?: string; error?: string }

/** 拉取一次实盘逐笔快照。网络/服务端异常统一转为空 ticks（调用方据此判定 STALE，不抛出中断轮询）。 */
export async function fetchAtrade(symbol: string): Promise<AtradeResponse> {
  const res = await fetch(`/api/atrade?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' })
  const data = (await res.json()) as AtradeResponse
  if (!res.ok) throw new Error(data.error ?? `atrade ${res.status}`)
  return data
}
