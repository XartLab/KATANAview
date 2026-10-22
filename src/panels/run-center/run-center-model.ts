// SPDX-License-Identifier: AGPL-3.0-only
// 运行中心（#409）的纯逻辑：把引擎桥的一帧快照拆成界面要的几张表。不碰 React。

import type { EngineFill, EngineOrder, EngineSnapshot, EngineStrategy } from '@katanaview/market/wire'

/** Nautilus 的终态订单状态（OrderStatus）：这些不再是「挂着的单」。 */
const FINISHED = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'DENIED'])

export const isWorking = (order: EngineOrder) => !FINISHED.has(order.orderStatus)

/** 订单在计划里是哪一腿（引擎给单打的 role 标签）。 */
export const ROLE_NAMES: Record<string, string> = { entry: '入场', stop: '止损', tp: '止盈', exit: '平仓' }

export type PlanRow = {
  strategy: EngineStrategy
  /** 场所上那张止损单（挂着的）；没有就是 null。 */
  stopOrder: EngineOrder | null
  /** 止损从入场价起往有利方向挪了多少（价格单位，字符串照十进制写）；入场或止损没有是 null。 */
  locked: string | null
  /** 这个计划挂着几张单。 */
  working: number
}

const decimals = (text: string) => (text.includes('.') ? text.length - text.indexOf('.') - 1 : 0)

/** 十进制字符串按 places 位小数放大成整数（桥上的数是 Nautilus 写的十进制，形如 -12.30）。 */
const scaled = (text: string, places: number): bigint => {
  const [whole = '0', fraction = ''] = text.split('.')
  const negative = whole.startsWith('-')
  const digits = BigInt(`${negative ? whole.slice(1) : whole}${fraction.padEnd(places, '0')}`)
  return negative ? -digits : digits
}

/** 两个十进制字符串精确相减（BigInt，不经浮点），按两者里更多的小数位写。 */
export function subtract(a: string, b: string): string {
  const places = Math.max(decimals(a), decimals(b))
  const diff = scaled(a, places) - scaled(b, places)
  const sign = diff < 0n ? '-' : ''
  const digits = (diff < 0n ? -diff : diff).toString().padStart(places + 1, '0')
  return places === 0 ? `${sign}${digits}` : `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}`
}

export function planRows(snapshot: EngineSnapshot): PlanRow[] {
  return snapshot.strategies.map((strategy) => {
    const mine = snapshot.orders.filter((order) => order.planId === strategy.planId)
    const working = mine.filter(isWorking)
    const stopOrder = working.find((order) => order.role === 'stop') ?? null
    const locked =
      strategy.entryPrice && strategy.stopPrice
        ? strategy.side === 'long'
          ? subtract(strategy.stopPrice, strategy.entryPrice)
          : subtract(strategy.entryPrice, strategy.stopPrice)
        : null
    return { strategy, stopOrder, locked, working: working.length }
  })
}

/** 挂着的单，最近动过的在前。 */
export function workingOrders(snapshot: EngineSnapshot): EngineOrder[] {
  return snapshot.orders.filter(isWorking).sort((a, b) => (b.tsLast ?? 0) - (a.tsLast ?? 0))
}

/** 成交，最近的在前。 */
export function recentFills(snapshot: EngineSnapshot, limit = 50): EngineFill[] {
  return [...snapshot.fills].sort((a, b) => (b.tsEvent ?? 0) - (a.tsEvent ?? 0)).slice(0, limit)
}

/** 最近一次下单的时刻（#409「下单了吗」）：任一订单最后变化的时间。 */
export function lastOrderAt(snapshot: EngineSnapshot): number | null {
  let latest: number | null = null
  for (const order of snapshot.orders)
    if (order.tsLast !== null && (latest === null || order.tsLast > latest)) latest = order.tsLast
  return latest
}

export const SIDE_NAMES: Record<string, string> = {
  long: '多',
  short: '空',
  BUY: '买',
  SELL: '卖',
  LONG: '多',
  SHORT: '空',
  FLAT: '平',
}

/** 策略状态（Nautilus ComponentState）→ 中文。 */
export const STATE_NAMES: Record<string, string> = {
  RUNNING: '运行中',
  STOPPED: '已停止',
  STOPPING: '正在停',
  STARTING: '正在启动',
  READY: '就绪',
  DEGRADED: '降级',
  FAULTED: '出错',
  DISPOSED: '已释放',
}
