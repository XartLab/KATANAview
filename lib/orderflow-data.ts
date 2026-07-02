// ATAS 风格订单流数据：盘口阶梯（DOM）+ 逐笔成交（Tape）
// 确定性种子生成，保证 SSR 与客户端首帧一致；跳动逻辑只在客户端 setInterval 内运行。

import { mulberry32 } from './market-data'

export type TradePrint = {
  id: number
  time: string // HH:MM:SS
  price: number
  size: number
  side: 'buy' | 'sell' // 主动方向：buy = 打在卖一(主动买)，sell = 打在买一(主动卖)
}

function hashSeed(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 依据价格量级推断最小报价单位（tick），使阶梯档距美观可读 */
export function inferTick(price: number): number {
  if (price >= 10000) return 1
  if (price >= 1000) return 0.1
  if (price >= 100) return 0.02
  if (price >= 10) return 0.01
  return 0.005
}

/** 将价格对齐到 tick 网格 */
export function alignToTick(price: number, tick: number): number {
  return Math.round(price / tick) * tick
}

/**
 * 生成某一侧 N 档的初始挂单量：越靠近盘口越厚，向外衰减，并随机插入"大单墙"。
 * 返回整数手数数组，index 0 = 盘口第一档。
 */
export function seedSizes(seedKey: string, levels: number): number[] {
  const rand = mulberry32(hashSeed(seedKey))
  const base = 120 + Math.floor(rand() * 380) // 该标的的基准挂单厚度
  const out: number[] = new Array(levels)
  for (let i = 0; i < levels; i++) {
    const decay = Math.pow(0.86, i)
    let size = base * decay * (0.45 + rand() * 1.1)
    if (rand() < 0.14) size *= 2.6 + rand() * 2.4 // 大单墙
    out[i] = Math.max(1, Math.round(size))
  }
  return out
}

/** 挂单量随机游走：侵蚀/补充，偶发撤墙或新墙，保持整数与非负 */
export function walkSizes(sizes: number[], seed: number): number[] {
  const rand = mulberry32(seed)
  return sizes.map((s) => {
    let next = s * (0.82 + rand() * 0.4)
    if (rand() < 0.05) next = 20 + rand() * 900 // 突发挂撤
    return Math.max(1, Math.round(next))
  })
}

/**
 * 生成成交量分布（Volume Profile）直方图：围绕某个"价值中枢(POC)"呈钟形，
 * 覆盖 asks(levels) + 盘口 + bids(levels) 全部价位，index 0 = 最高价档。
 */
export function seedProfile(seedKey: string, rows: number): number[] {
  const rand = mulberry32(hashSeed(seedKey + ':profile'))
  const poc = Math.floor(rows * (0.35 + rand() * 0.3)) // POC 所在行
  const width = rows * (0.22 + rand() * 0.14)
  const out: number[] = new Array(rows)
  for (let i = 0; i < rows; i++) {
    const d = (i - poc) / width
    const bell = Math.exp(-0.5 * d * d)
    out[i] = Math.max(1, Math.round(bell * (600 + rand() * 400) * (0.7 + rand() * 0.6)))
  }
  return out
}

/**
 * 生成一批逐笔成交：价格贴近盘口(买一/卖一)，含少量深穿与大宗，
 * 方向带一点动量惯性，看起来更像真实的 Tape。
 */
export function genTrades(
  seedKey: string,
  mid: number,
  tick: number,
  seqStart: number,
  count: number,
  bias: number, // -1..1 近期买卖倾向
): TradePrint[] {
  const rand = mulberry32(hashSeed(seedKey) ^ (seqStart * 2654435761))
  const now = new Date()
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes(),
  ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`
  const base = alignToTick(mid, tick)
  const out: TradePrint[] = []
  for (let i = 0; i < count; i++) {
    const buy = rand() < 0.5 + bias * 0.28
    // 主动买多打在卖一及以上，主动卖打在买一及以下；偶尔深穿几档
    const depth = rand() < 0.82 ? 0 : Math.floor(rand() * 3)
    const price = buy ? base + tick * (1 + depth) : base - tick * depth
    let size = 1 + Math.floor(rand() * 24)
    if (rand() < 0.06) size = 120 + Math.floor(rand() * 680) // 大宗
    out.push({
      id: seqStart + i,
      time,
      price: +price.toFixed(tick < 0.01 ? 3 : tick < 1 ? 2 : 0),
      size,
      side: buy ? 'buy' : 'sell',
    })
  }
  return out
}
