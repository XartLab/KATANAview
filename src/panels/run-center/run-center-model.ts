// SPDX-License-Identifier: AGPL-3.0-only
// 运行中心（#409）的纯逻辑：把引擎桥的一帧快照拆成界面要的几张表。不碰 React。

import { t } from '@lingui/core/macro'
import type {
  EngineCatalogEntry,
  EngineFill,
  EngineIntervention,
  EngineOrder,
  EngineSnapshot,
  EngineStrategy,
} from '@katanaview/market/wire'

/** Nautilus 的终态订单状态（OrderStatus）：这些不再是「挂着的单」。 */
const FINISHED = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'DENIED'])

export const isWorking = (order: EngineOrder) => !FINISHED.has(order.orderStatus)

/** 订单在计划里是哪一腿（引擎给单打的 role 标签）；认不得的原样写。 */
export function roleName(role: string): string {
  switch (role) {
    case 'entry':
      return t`入场`
    case 'stop':
      return t`止损`
    case 'tp':
      return t`止盈`
    case 'exit':
      return t`平仓`
    default:
      return role
  }
}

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
    // 等信号中的策略没有计划，不认领任何单（没打 plan 标签的单 planId 也是 null）。
    const mine = strategy.planId === null ? [] : snapshot.orders.filter((order) => order.planId === strategy.planId)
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

/** 方向：计划的 long / short（等信号的策略是 flat），订单的 BUY / SELL，持仓的 LONG / SHORT / FLAT（Nautilus 的枚举名）；认不得的原样写。 */
export function sideName(side: string): string {
  switch (side) {
    case 'long':
    case 'LONG':
      return t`多`
    case 'short':
    case 'SHORT':
      return t`空`
    case 'BUY':
      return t`买`
    case 'SELL':
      return t`卖`
    case 'FLAT':
    case 'flat':
      return t`平`
    default:
      return side
  }
}

/** 策略状态（Nautilus ComponentState）；认不得的原样写。 */
export function stateName(state: string): string {
  switch (state) {
    case 'RUNNING':
      return t`运行中`
    case 'STOPPED':
      return t`已停止`
    case 'STOPPING':
      return t`正在停`
    case 'STARTING':
      return t`正在启动`
    case 'READY':
      return t`就绪`
    case 'DEGRADED':
      return t`降级`
    case 'FAULTED':
      return t`出错`
    case 'DISPOSED':
      return t`已释放`
    default:
      return state
  }
}

export type CatalogRow = {
  entry: EngineCatalogEntry
  /** 引擎里正在跑这个策略的实例（经 catalogId 对上）；没在跑是空。 */
  running: EngineStrategy[]
}

/** 策略库（k-atana #197）：每个策略一行，标出引擎里正在跑的实例。顺序照引擎发来的（按编号排好的）。 */
export function catalogRows(snapshot: EngineSnapshot): CatalogRow[] {
  return snapshot.catalog.map((entry) => ({
    entry,
    running: snapshot.strategies.filter((strategy) => strategy.catalogId === entry.id),
  }))
}

/** 策略在哪一档（strategy.toml 的 status）；认不得的原样写。 */
export function catalogStatusName(status: string): string {
  switch (status) {
    case 'research':
      return t`研究`
    case 'paper':
      return t`模拟盘`
    case 'live':
      return t`实盘`
    case 'retired':
      return t`退役`
    default:
      return status
  }
}

/** 默认参数照「键 = 值」写，值是字符串就原样写，其余按 JSON 写。 */
export function paramText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * 人工干预记录（#708），最近的在前；引擎没带这个字段是 null（界面写「引擎未提供」，不在面板一侧自己造）。
 * 引擎按发生顺序追加（干预日志只追加），所以倒过来就是最近的在前；时间读不出的也不丢。
 */
export function recentInterventions(snapshot: EngineSnapshot, limit = 50): EngineIntervention[] | null {
  return snapshot.interventions === null ? null : snapshot.interventions.slice(-limit).reverse()
}

/** 干预的动作（k-atana engine_node/interventions.py 的 action）；认不得的原样写。 */
export function interventionActionName(action: string): string {
  switch (action) {
    case 'stop':
      return t`停止`
    case 'resume':
      return t`解除停止`
    case 'strategy_resumed':
      return t`策略恢复`
    case 'config_change':
      return t`改配置`
    case 'params_change':
      return t`改参数`
    case 'limits_tightened':
      return t`收紧限额`
    case 'limits_loosen_requested':
      return t`申请放宽限额`
    case 'limits_confirmed':
      return t`确认放宽限额`
    case 'limits_request_withdrawn':
      return t`撤回放宽申请`
    default:
      return action
  }
}

/** 干预从哪来（panel 面板、cli 本机命令行）；认不得的原样写。 */
export function interventionSourceName(source: string): string {
  switch (source) {
    case 'panel':
      return t`面板`
    case 'cli':
      return t`命令行`
    default:
      return source
  }
}
