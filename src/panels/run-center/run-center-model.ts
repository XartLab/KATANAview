// SPDX-License-Identifier: AGPL-3.0-only
// 运行中心（#409）的纯逻辑：把引擎桥的一帧快照拆成界面要的几张表。不碰 React。

import { t } from '@lingui/core/macro'
import type { StrategyRunDraft } from '../kit/host'
import { checkParams } from '@katanaview/market/wire/engine-params'
import type { EngineState } from '../../connections/service/engine'
import { formatDate, formatDateTime } from '../../time/format'
import type { LedState } from '../../ui/Led'
import { compareDecimal, engineAmountSchema } from '@katanaview/market/wire/engine-amount'
import {
  AI_KEY_ENV_REFUSED,
  ENGINE_CAP_FIELDS,
  type EngineCapField,
  type EngineExitField,
  type EngineLimitField,
  type EngineOwnLimits,
  UNREADABLE_GATE,
} from '@katanaview/market/wire/engine'
import { exitFieldName, stepRows } from './exit-limits-model'
import { aiKeyNameError, aiKeyNameHelp } from './ai-params'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import type { EngineOrderCheck } from '@katanaview/market/wire/engine-orders'
import type {
  EngineAttachCatalog,
  EngineCatalogEntry,
  EngineInstance,
  EngineInstanceCommand,
  EngineInstanceState,
  EngineFill,
  EngineIntervention,
  EngineOrder,
  EnginePreview,
  EngineSnapshot,
  EngineLock,
  EngineDecision,
  EngineStrategy,
} from '@katanaview/market/wire/engine'
import type { ParamProperty, ParamsSchema } from '@katanaview/market/wire/engine-params'

/** Nautilus 的终态订单状态（OrderStatus）：这些不再是「挂着的单」。 */
const FINISHED = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'DENIED'])

export const isWorking = (order: EngineOrder) => !FINISHED.has(order.orderStatus)

/** 交易所接了单才算在场上：有场所单号，或状态已经是受理以后的。SUBMITTED 只是发出去了，改单、撤单中的也可能还没接。 */
export const isAtVenue = (order: EngineOrder) =>
  order.venueOrderId !== null || /^(ACCEPTED|TRIGGERED|PARTIALLY_FILLED)$/.test(order.orderStatus)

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
        ? strategy.side === 'unknown'
          ? null
          : strategy.side === 'long'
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

/** 最近一根 K 线为什么下单或没下单，只复述引擎给的数；不认得的原因原样显示代码。 */
export function decisionText(decision: EngineDecision | null): string {
  if (decision === null) return t`还没评估过 K 线`
  const { reason } = decision
  // 引擎按 28 位小数算目标仓位；显示到 8 位，够对得上最小下单量。
  const or = (value: string | number | undefined) =>
    typeof value === 'string' && /\.\d{9,}$/.test(value) ? String(Number(Number(value).toFixed(8))) : (value ?? '—')
  const [closes, needed, weight] = [or(decision.closes), or(decision.needed), or(decision.weight)]
  const [target, held] = [or(decision.target_qty), or(decision.position_qty)]
  const [close, upper, lower] = [or(decision.close), or(decision.upper), or(decision.lower)]
  const words: Record<string, () => string> = {
    signal_flat: () => t`没下单：信号权重 ${weight}，目标仓位 ${target}`,
    window_short: () => t`没下单：K 线不够，有 ${closes} 根收盘，要 ${needed} 根`,
    below_min: () => t`没下单：要调的量小于最小下单量（目标 ${target}，现有 ${held}）`,
    on_target: () => t`没下单：已经在目标仓位（目标 ${target}，现有 ${held}）`,
    ordered: () => t`已下单（目标 ${target}，下单前 ${held}）`,
    refused: () => t`没下单：下单被引擎拦下`,
    daily_loss_lock: () => t`当日亏损触线：目标仓位清零（有仓就发平仓单），锁到 UTC 日界线`,
    warming: () => t`没下单：指标还在预热`,
    no_breakout: () => t`没下单：没突破，收盘 ${close}，上轨 ${upper}，下轨 ${lower}`,
    holding: () => t`没下单：已有进行中的计划，不找新的入场`,
    stale_cancel_pending: () => t`没下单：等旧的挂单撤掉`,
    entry_submitted: () => t`已发入场单（收盘 ${close}，上轨 ${upper}，下轨 ${lower}）`,
    entry_refused: () => t`没下单：入场单被拒`,
    entry_deferred: () => t`没下单：入场推迟`,
    ai_buy: () => t`AI 说买`,
    ai_sell: () => t`AI 说卖`,
    ai_hold: () => t`AI 说观望`,
    ai_none: () => t`没拿到 AI 的回答`,
  }
  return words[reason]?.() ?? reason
}

/**
 * 实例卡上的止损和「为什么没下单」：引擎没给就是 null，不推算。
 * 止损只认场上挂着的那张单：计划里的 stop_price 在只出信号的策略、已平仓的实例上也有，场上并没有单。
 */
export function instanceNotes(
  snapshot: EngineSnapshot,
  id: string,
): { stop: string | null; /** 有仓位、场上却没有确认的止损单。 */ stopMissing: boolean; why: string | null } {
  const strategy = snapshot.strategies.find((row) => row.strategyId === id)
  const stops = snapshot.orders.filter((order) => order.strategyId === id && order.role === 'stop' && isWorking(order))
  const stopOrder = stops.find(isAtVenue)
  const stopPrice = stopOrder ? (stopOrder.triggerPrice ?? stopOrder.price) : null
  const held = snapshot.positions.some((position) => position.strategyId === id && Number(position.quantity) !== 0)
  const decision = strategy?.decision
  const bar = decision ? `${formatDateTime(decision.bar_ts, 'utc')} UTC · ` : ''
  return {
    stop: stopOrder
      ? stopPrice
        ? t`止损价 ${stopPrice}`
        : t`止损单挂在场上`
      : stops.length > 0
        ? t`止损已发出，等交易所确认`
        : held
          ? t`这笔持仓场上没有止损单`
          : null,
    stopMissing: !stopOrder,
    why: decision === undefined ? null : `${bar}${decisionText(decision)}`,
  }
}

export type PlanLevels = NonNullable<EngineStrategy['planLevels']>

/** 计划持仓的止损、止盈价：引擎挂在 strategies 里同一个实例号的那一行上（k-atana#4132），不在实例行。 */
export const planLevelsOf = (snapshot: EngineSnapshot, id: string): PlanLevels | undefined =>
  snapshot.strategies.find((row) => row.strategyId === id)?.planLevels

/** 只看一个实例：计划、订单、成交、仓位按 strategy_id（引擎里就是实例号）筛；null 是全部。 */
export function scopedTo(snapshot: EngineSnapshot, id: string | null): EngineSnapshot {
  if (id === null) return snapshot
  const mine = <T extends { strategyId: string }>(items: readonly T[]) => items.filter((item) => item.strategyId === id)
  return {
    ...snapshot,
    strategies: mine(snapshot.strategies),
    orders: mine(snapshot.orders),
    fills: mine(snapshot.fills),
    positions: mine(snapshot.positions),
  }
}

/** 全部订单（含已结束的），最近动过的在前。 */
export function allOrders(snapshot: EngineSnapshot, limit = 50): EngineOrder[] {
  return [...snapshot.orders].sort((a, b) => (b.tsLast ?? 0) - (a.tsLast ?? 0)).slice(0, limit)
}

/** 成交均价按品种的最小变动价的小数位显示（均价是多笔成交的加权，小数位比价格多）；不知道最小变动价就原样。只用于显示。 */
export function onTick(value: string, tick: string | null): string {
  if (tick === null) return value
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(decimals(tick)) : value
}

/** 盈亏的颜色：正涨色、负跌色，零和没有不上色。 */
export function pnlTone(value: string | null): 'up' | 'down' | null {
  if (value === null) return null
  const n = Number(value)
  return n > 0 ? 'up' : n < 0 ? 'down' : null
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
    case 'unknown':
      return t`方向不明`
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
    case 'instance.create':
      return t`挂载实例`
    case 'instance.stop':
      return t`停止实例`
    case 'instance.close_stop':
      return t`平仓并停止`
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

/** 干预的结果（#1261，k-atana #965 的 outcome）：成功、失败、已请求；认不得的原样写。 */
export function interventionOutcomeName(outcome: string): string {
  switch (outcome) {
    case 'succeeded':
      return t`成功`
    case 'failed':
      return t`失败`
    case 'requested':
      return t`已请求`
    default:
      return outcome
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

// ---- 实例（#1478，ADR 0042）：一行一个实例，按钮只给当下合法的，参数表单照 params_schema 生成 ----

/** 实例的状态名（英文照 Freqtrade、ATAS：Running、Paused、Entries stopped、Risk paused、Stopped、Error）。 */
export function instanceStateName(state: EngineInstanceState): string {
  switch (state) {
    case 'running':
      return t`运行中`
    case 'paused':
      return t`暂停`
    case 'entries_stopped':
      return t`只停开仓`
    case 'needs_setup':
      return t`待设置`
    case 'risk_paused':
      return t`风控暂停`
    case 'stopped':
      return t`已停止`
    case 'error':
      return t`出错`
    case 'unknown':
      return t`状态不明`
  }
}

/** 引擎报了界面不认识的状态时的说明；认识的是 null。 */
export const unknownStateNote = (instance: Pick<EngineInstance, 'state' | 'stateRaw'>): string | null =>
  instance.state === 'unknown' ? t`引擎报的状态「${instance.stateRaw ?? '—'}」这个版本不认识，按不能开仓处理。` : null

export const instanceLed = (state: EngineInstanceState): LedState =>
  state === 'running'
    ? 'ok'
    : state === 'paused' || state === 'entries_stopped' || state === 'needs_setup'
      ? 'warn'
      : state === 'stopped'
        ? 'off'
        : 'danger'

/** 实例菜单里的指令；认领仓位的两条只回答引擎问的那笔仓，不进菜单；「平仓并停止」从停止确认框里进。 */
export type InstanceAction = Exclude<EngineInstanceCommand, 'close_stop'>

/**
 * 每个状态下能发哪些指令（docs/architecture/trading/engines.md 桥 v2 的迁移表，界面只给合法的；
 * 引擎自己也会拒非法迁移）。风控暂停只由服务切进去，指令切不进，但能从它恢复或停止。
 */
const LEGAL: Record<EngineInstanceCommand, readonly EngineInstanceState[]> = {
  pause: ['running', 'entries_stopped', 'unknown'],
  stop_entries: ['running'],
  resume: ['paused', 'entries_stopped', 'risk_paused'],
  stop: ['running', 'paused', 'entries_stopped', 'needs_setup', 'risk_paused', 'error', 'unknown'],
  close_stop: ['running', 'paused', 'entries_stopped', 'needs_setup', 'error'],
  // 删：只删停了的（从面板挂上的；配置文件里的由引擎拒并写明去改配置）
  remove: ['stopped', 'error'],
}
const ORDER: readonly InstanceAction[] = ['pause', 'stop_entries', 'resume', 'stop', 'remove']

export const instanceActions = (state: EngineInstanceState): InstanceAction[] =>
  ORDER.filter((command) => LEGAL[command].includes(state))

/**
 * 「平仓并停止」眼下给不给：列得出要平哪些仓才给。unsupported 是引擎没报 own_positions（旧引擎），不猜；
 * stale 是快照过期，清单可能已经不对；这个状态停不了的是 null。
 */
export type CloseStopOffer =
  | { kind: 'ready'; positions: NonNullable<EngineInstance['ownPositions']> }
  | {
      kind: 'unconfirmed'
      unconfirmed: NonNullable<EngineInstance['unconfirmedPositions']>
      unclaimed: NonNullable<EngineInstance['unclaimed']>
    }
  | { kind: 'invalid' | 'unsupported' | 'stale' | 'none' }
  | null

export function closeStopOffer(
  instance:
    | Pick<EngineInstance, 'state' | 'ownPositions' | 'invalidClosePositions' | 'unconfirmedPositions' | 'unclaimed'>
    | undefined,
  current: boolean,
): CloseStopOffer {
  if (!instance) return null
  if (!LEGAL.close_stop.includes(instance.state)) return null
  if (instance.invalidClosePositions) return { kind: 'invalid' }
  if (!instance.ownPositions) return { kind: 'unsupported' }
  if (!current) return { kind: 'stale' }
  // 归属没认清、或等着认领的仓在，引擎整条拒（k-atana _begin_close）。
  const unconfirmed = instance.unconfirmedPositions ?? []
  const unclaimed = instance.unclaimed ?? []
  if (unconfirmed.length > 0 || unclaimed.length > 0) return { kind: 'unconfirmed', unconfirmed, unclaimed }
  return instance.ownPositions.length > 0 ? { kind: 'ready', positions: instance.ownPositions } : { kind: 'none' }
}

/**
 * 「平仓并停止」能不能确认：有要平的仓；或者上次没平完、仓后来已经没了（超时后策略自己平掉了），
 * 这时再发一次引擎撤掉剩下的挂单就停下，不点的话「上次没平完」一直挂着。
 */
export function canCloseStop(offer: CloseStopOffer, closeUnfinished: boolean | undefined): boolean {
  return offer?.kind === 'ready' || (offer?.kind === 'none' && !!closeUnfinished)
}

export function instanceActionName(command: EngineInstanceCommand): string {
  switch (command) {
    case 'pause':
      return t`暂停`
    case 'stop_entries':
      return t`只停开仓`
    case 'resume':
      return t`恢复`
    case 'stop':
      return t`停止`
    case 'remove':
      return t`删除`
    case 'close_stop':
      return t`平仓并停止`
  }
}

/** 版本是代码指纹时看不出新旧：有日期就写「日期 · 指纹前 7 位」，完整版本放悬停提示；没日期照原样。 */
export const versionLabel = (version: string, date?: string): string =>
  date ? `${date} · ${version.slice(0, 7)}` : version

export type InstanceRow = {
  instance: EngineInstance
  /** 策略库条目的名字和版本；库里找不到（版本对不上）就用编号。 */
  name: string
  version: string
  /** 那一版的提交日期；引擎没给就没有。 */
  versionDate?: string
  /** 库里有这个策略、但没有实例跑的那一版：代码改过，旧实例还在跑。 */
  outdated: boolean
  /** 这个实例那一版条目的参数 schema；找不到是 null（表单写明没有）。 */
  schema: ParamsSchema | null
}

/** 引擎按 UTC 日汇总成交和盈亏，切换显示时区不会改变统计区间。 */
export function instanceStatsDay(snapshot: EngineSnapshot): string {
  const { ts } = snapshot.engine
  return ts === null ? 'UTC' : `${formatDate(ts, 'utc')} UTC`
}

export function instanceRows(snapshot: EngineSnapshot): InstanceRow[] {
  return snapshot.instances.map((instance) => {
    const entry = snapshot.catalog.find(
      (item) => item.id === instance.catalogId && item.version === instance.catalogVersion,
    )
    return {
      instance,
      // 名字按编号取就行；参数 schema 只认同一版，别拿新版套旧实例
      name: entry?.name ?? snapshot.catalog.find((item) => item.id === instance.catalogId)?.name ?? instance.catalogId,
      outdated: !entry && snapshot.catalog.some((item) => item.id === instance.catalogId),
      version: instance.catalogVersion,
      ...(entry?.versionDate ? { versionDate: entry.versionDate } : {}),
      schema: entry?.paramsSchema ?? null,
    }
  })
}

// crypto_tsmom 的窗口按 K 线根数计算。引擎目录的天数说明只适用于单日线。
export function barCountParams(strategy: string | undefined, bar: ParamDraft | undefined): boolean {
  return strategy === 'crypto_tsmom' && typeof bar === 'string' && !!bar && !bar.startsWith('1-DAY-')
}

/** 参数的标签：引擎给的中文标题接单位；没有标题露出键名。 */
export function paramLabel(key: string, property: Pick<ParamProperty, 'title' | 'unit'>): string {
  const title = property.title ?? key
  return property.unit ? t`${title}（${property.unit}）` : title
}

/** 表单里一个属性的草稿：数字、字符串用文本（原样给人改），勾选用布尔。 */
export type ParamDraft = string | boolean

export function initialDraft(schema: ParamsSchema, params: Record<string, unknown>): Record<string, ParamDraft> {
  const draft: Record<string, ParamDraft> = {}
  for (const [key, property] of Object.entries(schema.properties)) {
    const value = params[key] ?? property.default
    draft[key] = property.type === 'boolean' ? value === true : value === undefined ? '' : paramText(value)
  }
  return draft
}

/** 把一个草稿换成要发的值；换不成（空、不是数字）返回错误文字。 */
export function draftValue(
  property: ParamProperty,
  draft: ParamDraft,
): { ok: true; value: number | string | boolean } | { ok: false; message: string } {
  if (property.type === 'boolean') return { ok: true, value: draft === true }
  const text = typeof draft === 'string' ? draft.trim() : ''
  if (property.type === 'string') return { ok: true, value: typeof draft === 'string' ? draft : '' }
  if (text === '' || !Number.isFinite(Number(text))) return { ok: false, message: t`要填一个数` }
  return { ok: true, value: Number(text) }
}

/** 草稿里跟现在的参数不一样的那几项（没改的不发）。 */
export function changedParams(
  schema: ParamsSchema,
  params: Record<string, unknown>,
  draft: Record<string, ParamDraft>,
): { values: Record<string, number | string | boolean>; errors: Record<string, string> } {
  const values: Record<string, number | string | boolean> = {}
  const errors: Record<string, string> = {}
  for (const [key, property] of Object.entries(schema.properties)) {
    const current = initialDraft(schema, params)[key]
    if (draft[key] === current) continue
    const parsed = draftValue(property, draft[key] ?? '')
    if (parsed.ok) values[key] = parsed.value
    else errors[key] = parsed.message
  }
  // 不合规的密钥变量名不进 values：预估和启动都因此不发
  const keyName = values.model_key_env
  const refused = typeof keyName === 'string' ? aiKeyNameError(keyName) : null
  if (refused) {
    delete values.model_key_env
    errors.model_key_env = refused
  }
  return { values, errors }
}

/** 服务的拒绝原因（英文，`键: 说明; 键: 说明`）拆回每个字段一条，翻成界面的话；认不得的原样写。 */
export function paramErrors(message: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of message.split('; ')) {
    const at = part.indexOf(': ')
    if (at <= 0) continue
    out[part.slice(0, at)] = paramErrorText(part.slice(at + 2))
  }
  return out
}

function paramErrorText(text: string): string {
  if (text === AI_KEY_ENV_REFUSED) return aiKeyNameHelp()
  const least = /^must be >= (.+)$/.exec(text)
  if (least) return t`不能小于 ${least[1]}`
  const most = /^must be <= (.+)$/.exec(text)
  if (most) return t`不能大于 ${most[1]}`
  if (text === 'must be an integer') return t`要是整数`
  if (text === 'must be a finite number') return t`要是数`
  if (text === 'must be a string') return t`要是文字`
  if (text === 'must be a boolean') return t`要勾选或不勾`
  if (text === 'unknown parameter') return t`这个策略没有这项参数`
  if (text.startsWith('must be one of')) return t`不在可选项里`
  return text
}

/** 指令对话框里的一句话：这个指令会让实例怎样。 */
export function instanceCommandHint(command: EngineInstanceCommand, id: string): string {
  switch (command) {
    case 'pause':
      return t`实例 ${id} 不再下新单，撤掉没成交的入场单；止损和止盈留着。`
    case 'stop_entries':
      return t`实例 ${id} 不再开新仓，已有的仓位按策略的规则走完。`
    case 'resume':
      return t`实例 ${id} 恢复运行。`
    case 'stop':
      return t`实例 ${id} 停下来，之后不能从这里恢复。`
    case 'remove':
      return t`实例 ${id} 从引擎里删掉，重启后也不再装；它的成交记录留在台账里。`
    case 'close_stop':
      return t`实例 ${id} 不再开仓，用只减仓的市价单平掉下面这些仓位；平完、挂单撤干净后停下。平不掉时不停，止损保留。`
  }
}

/** 引擎下单被拦在哪一道检查（EngineOrderCheck，#1490）。 */
export function orderCheckName(check: EngineOrderCheck): string {
  switch (check) {
    case 'lock':
      return t`交易锁`
    case 'account_limit':
      return t`账户限制`
    case 'max_position':
      return t`最大仓位`
    case 'max_order_notional':
      return t`单笔名义上限`
    case 'instance_state':
      return t`实例状态`
    case 'reduce_only':
      return t`只减仓`
    case 'instance':
      return t`实例`
    case 'venue':
      return t`场所`
    case 'margin':
      return t`保证金`
    case 'invalid':
      return t`帧格式`
    case 'unknown':
      return t`其他`
  }
}

/** 从回测启动的带着那份回测：什么策略、品种、参数，启动窗口里又改了哪几项。 */
export function launchRecord(
  schema: ParamsSchema,
  { strategyId, instrumentId, symbol, params, backtest }: StrategyRunDraft,
  draft: Record<string, ParamDraft>,
): LaunchRecord {
  const changed = changedParams(schema, params, draft).values
  return { strategyId, instrument: instrumentId, symbol, params, changed, backtest }
}

/**
 * 引擎现在报的参数跟启动时比。same 一样；changed 不一样；unknown 是引擎没报全，没法核对。
 * 引擎没报的那项按这一版的默认值比；启动时没有的项（引擎后来多的）改离了默认值也算改过。
 */
export function launchParams(
  { params, changed, instrument }: LaunchRecord,
  now: Record<string, unknown>,
  schema: ParamsSchema | null,
): 'same' | 'changed' | 'unknown' {
  if (Object.keys(now).length === 0) return 'unknown'
  const started: Record<string, unknown> = { ...params, ...changed }
  const known = (key: string) => schema?.properties[key]?.default
  const pairs = [...new Set([...Object.keys(started), ...Object.keys(now)])]
    // 引擎多报的，策略库没列的（实例名这类）和品种不算参数
    .filter((key) => key in started || (schema?.properties[key] && now[key] !== instrument))
    .map((key) => [started[key] ?? known(key), now[key] ?? known(key)] as const)
  const same = (a: unknown, b: unknown) =>
    String(a) === String(b) || (String(a).trim() !== '' && Number(a) === Number(b))
  const checked = pairs.filter(([then, value]) => then !== undefined && value !== undefined)
  if (checked.some(([then, value]) => !same(then, value))) return 'changed'
  return checked.length < pairs.length ? 'unknown' : 'same'
}

/** 引擎现在跑的策略版本跟启动时比；启动那会儿没记下就是 unknown。 */
export const launchVersion = ({ version }: LaunchRecord, now: string): 'same' | 'changed' | 'unknown' =>
  version === undefined ? 'unknown' : version === now ? 'same' : 'changed'

/** 还有几分钟冷却到点（至少 1）。 */
export const minutesUntil = (at: number, now: number): number => Math.max(1, Math.ceil((at - now) / 60_000))

/**
 * 没有引擎快照时的四种情况（#2358 审查：「本机服务没连上」「服务没配外部引擎」「引擎没在运行」「正在连」不混成一句，界面各写各的字）：
 * service-down 本机服务没连上（没有视图、也不是服务说没配）；not-configured 服务没配外部引擎（`KATANA_ENGINE_URL=off`）；
 * not-running 服务在连引擎桥、连不上（引擎没起）；connecting 服务在连、还没有回音也没报错。
 * 有快照、或协议不匹配（真故障，有自己的红灯）不算没引擎，返回 null。
 */
export type EngineIdle = 'service-down' | 'not-configured' | 'not-running' | 'connecting'
export function engineIdle(state: Pick<EngineState, 'view' | 'code'>): EngineIdle | null {
  const { view } = state
  if (!view) return state.code === 'unavailable' ? 'not-configured' : 'service-down'
  if (view.link === 'off') return 'not-configured'
  if (view.snapshot || view.protocolMismatch) return null
  return view.link === 'connecting' && view.message ? 'not-running' : 'connecting'
}

// ---- 实例的单笔与持仓名义上限（引擎的 instance.limits）和启动预估：引擎算、引擎守，这里只管填和显示 ----

export function capFieldName(field: EngineLimitField): string {
  switch (field) {
    case 'maxNotional':
      return t`单笔名义上限`
    case 'maxPositionNotional':
      return t`最大仓位（金额）`
    case 'drawdownStop':
      return t`回撤线`
    default:
      return exitFieldName(field)
  }
}

export type CapDraft = Record<EngineCapField, string>
export type CapValues = Partial<Record<EngineCapField, string>>

export const capDraftOf = (caps: Partial<Record<EngineCapField, string | null>> | undefined): CapDraft => ({
  maxNotional: caps?.maxNotional ?? '',
  maxPositionNotional: caps?.maxPositionNotional ?? '',
  drawdownStop: caps?.drawdownStop ?? '',
})

const isAmount = (text: string) => engineAmountSchema.safeParse(text).success

/** 启动和待设置时必填的两项名义上限；回撤线可以不设。 */
export const SIZE_FIELDS: readonly EngineCapField[] = ['maxNotional', 'maxPositionNotional']

/** required 里的项必须填；别的项空着就不带。填了的都要是大于 0 的数。 */
export function parseCapDraft(
  draft: CapDraft,
  required: readonly EngineCapField[] = SIZE_FIELDS,
): { ok: true; values: CapValues } | { ok: false; errors: CapValues } {
  const values: CapValues = {}
  const errors: CapValues = {}
  for (const field of ENGINE_CAP_FIELDS) {
    const text = draft[field].trim()
    if (text === '' && !required.includes(field)) continue
    if (isAmount(text)) values[field] = text
    else errors[field] = t`要填大于 0 的数`
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, values }
}

/** 跟现在的自身上限不一样的项（只发改了的）。 */
export function changedCaps(values: CapValues, own: EngineInstance['ownLimits']): CapValues {
  return Object.fromEntries(
    ENGINE_CAP_FIELDS.flatMap((field) => {
      const next = values[field]
      const old = own?.[field]
      return next === undefined || (old != null && compareDecimal(next, old) === 0) ? [] : [[field, next]]
    }),
  )
}

/** 放宽确认时带给引擎的现值：用户眼下看到的实例自身上限。 */
export function expectedCaps(
  fields: readonly EngineLimitField[],
  own: EngineInstance['ownLimits'],
): Partial<Record<EngineLimitField, string>> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = own?.[field]
      return value == null ? [] : [[field, value]]
    }),
  )
}

/** 引擎给了新的建议值：人改过的项留着，别的换成建议值；没有建议就清空（上一个品种的建议不能留下）。 */
export function fillSuggested(old: CapDraft, typed: readonly EngineCapField[], suggested: CapValues | null): CapDraft {
  const next = { ...old }
  for (const field of ENGINE_CAP_FIELDS) if (!typed.includes(field)) next[field] = suggested?.[field] ?? ''
  return next
}

/** 是不是真钱：引擎说了照它的；没说的按执行模式认（k-atana node.REAL_MONEY_EXEC）；都认不出是 null，界面写分不清。 */
export const isRealMoney = (engine: { realMoney?: boolean; exec: string }): boolean | null => {
  if (engine.realMoney !== undefined) return engine.realMoney
  if (engine.exec === 'okx-live' || engine.exec === 'gateway') return true
  return engine.exec === 'sandbox' || engine.exec === 'replay' || engine.exec === 'okx-demo' ? false : null
}

/** 还剩多久，写到分钟（不足 1 分钟按 1 分钟）。 */
export function timeLeft(at: number, now: number): string {
  const total = minutesUntil(at, now)
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const minutes = total % 60
  if (days > 0) return t`${days} 天 ${hours} 小时`
  return hours > 0 ? t`${hours} 小时 ${minutes} 分钟` : t`${minutes} 分钟`
}

// ---- 挂策略（k-atana attach.py）：表单的纯逻辑 ----

/**
 * 图表的品种（我们的写法，BTCUSDT-PERP.OKX / BTCUSDT.OKX）换成引擎认的那个（BTC-USDT-SWAP.OKX / BTC-USDT.OKX），
 * 只在引擎给的品种里找（不猜基础币与计价币怎么切）；不是 OKX 或找不到是 null。
 */
export function engineInstrumentFor(ref: string | null, instruments: readonly string[]): string | null {
  if (!ref) return null
  // A 股两边是同一种写法（600519.XSHG）
  if (instruments.includes(ref)) return ref
  const dot = ref.lastIndexOf('.')
  if (dot <= 0 || ref.slice(dot + 1) !== 'OKX') return null
  const code = ref.slice(0, dot)
  const perp = code.endsWith('-PERP')
  const raw = perp ? code.slice(0, -'-PERP'.length) : code
  return (
    instruments.find((id) => {
      if (!id.endsWith('.OKX')) return false
      const parts = id.slice(0, -'.OKX'.length).split('-')
      const shape = perp ? parts.length === 3 && parts[2] === 'SWAP' : parts.length === 2
      return shape && `${parts[0]}${parts[1]}` === raw
    }) ?? null
  )
}

// 引擎创建接口按编号选策略、只接受首个执行账户。研究结果必须逐项对上这个实际目标。
// 版本以引擎的清单为准（#3198）：对不上的硬条件（没有这个策略、参数不认）不给启动并写下一步；
// 能启动但跟回测有差别的（引擎多了参数、改了策略说明或参数的含义）列进 differences，由表单等人确认。
// 清单里能认出引擎跑哪套规则的只有版本号，它是代码指纹（k-atana#3775）：核对过规则一样的不提；
// 规则不一样的、没核对过认不出的，都要人确认（#3220）。
export function researchPrefill(catalog: EngineAttachCatalog, draft: StrategyRunDraft, exec: string) {
  const venue = catalog.venues[0]
  if (!venue?.account || venue.exec !== exec || (exec !== 'sandbox' && exec !== 'okx-demo'))
    return { ok: false, message: t`请先连接与研究合约匹配的模拟账户` } as const
  const entry = catalog.strategies.find((row) => row.id === draft.strategyId)
  if (!entry)
    return {
      ok: false,
      message: t`引擎的策略清单里没有 ${draft.strategyId}。更新 k-atana 到带这个策略的版本并重启引擎，再回来点「启动」。`,
    } as const
  if (!entry.attachable) {
    const reason = entry.reason ?? t`引擎没有说原因`
    return {
      ok: false,
      message: t`引擎现在不能启动 ${draft.strategyId}：${reason}。换到能跑它的执行端并重启引擎，再回来点「启动」。`,
    } as const
  }
  if (!entry.instrumentParam || engineInstrumentFor(draft.symbol, venue.instruments) !== draft.instrumentId)
    return { ok: false, message: t`研究合约与执行端的可交易品种不匹配` } as const
  const checked = checkParams(entry.paramsSchema, draft.params)
  if (!checked.ok || Object.hasOwn(draft.params, entry.instrumentParam)) {
    const problems = checked.ok ? { [entry.instrumentParam]: t`品种要单独给` } : paramErrors(checked.errors.join('; '))
    const list = Object.entries(problems)
      .map(([key, problem]) => {
        const property = entry.paramsSchema.properties[key]
        const value = String(draft.params[key])
        return t`${property ? paramLabel(key, property) : key}填 ${value}，${problem}`
      })
      .join(t`；`)
    return {
      ok: false,
      message: t`引擎里的策略（版本 ${entry.version}）不认回测用的参数，没有启动。${list}。这版引擎的规则跟回测对不上，要先更新工作台；也可以关掉这个窗口，从「启动策略」按引擎自己的参数新建。`,
    } as const
  }
  const added = Object.entries(entry.paramsSchema.properties).filter(
    ([key]) => key !== entry.instrumentParam && !Object.hasOwn(draft.params, key),
  )
  const differences = added.map(([key, property]) => {
    const value = property.default === undefined ? '—' : String(property.default)
    return t`引擎多了参数「${paramLabel(key, property)}」，默认 ${value}，回测没有算它`
  })
  const { declared, versions, change } = draft.checked
  // 指纹以前的版本号写成 1.0.x，那时还是旧规则。
  if (versions.different.includes(entry.version) || !/^[0-9a-f]{12}$/.test(entry.version))
    differences.push(t`引擎（版本 ${entry.version}）的规则跟回测不同。${change}。`)
  else if (!versions.same.includes(entry.version))
    differences.push(
      t`认不出引擎（版本 ${entry.version}）用哪套规则，这份代码没跟回测核对过。可能不同的地方：${change}。`,
    )
  if (entry.summary !== declared.summary)
    differences.push(t`引擎改了策略说明，现在是「${entry.summary}」，核对时是「${declared.summary}」`)
  for (const [key, before] of Object.entries(declared.params)) {
    const { title = '', unit = '', description = '' } = entry.paramsSchema.properties[key] ?? {}
    const text = (parts: readonly string[]) => parts.filter(Boolean).join(' · ') || '—'
    const [now, then] = [text([title, unit, description]), text(before)]
    if (now !== then) differences.push(t`参数 ${key} 的说明改了，现在是「${now}」，核对时是「${then}」`)
  }
  return {
    ok: true,
    instrument: draft.instrumentId,
    params: initialDraft(entry.paramsSchema, checked.params),
    differences,
  } as const
}

/** 实例名的建议：策略编号每段的首字母 + 基础币（trend_donchian + BTC-USDT-SWAP.OKX → td_btc），重了加序号。 */
export function suggestInstanceName(catalogId: string, instrument: string | null, taken: readonly string[]): string {
  const initials = catalogId
    .split('_')
    .map((part) => part[0] ?? '')
    .join('')
  const base =
    instrument
      ?.split(/[-.]/)[0]
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '') ?? ''
  const stem = (base ? `${initials}_${base}` : catalogId).slice(0, 17)
  const used = new Set(taken)
  if (!used.has(stem)) return stem
  for (let index = 2; ; index++) if (!used.has(`${stem}_${index}`)) return `${stem}_${index}`
}

/** 实例编号里的实例名（引擎的编号是 <策略类>-<实例名>，如 Trend-td_btc）。 */
export const instanceNameOf = (id: string): string => id.slice(id.indexOf('-') + 1)

/** 挂策略的字段错误（服务回的英文，按字段）翻成界面的话；参数的照 paramErrors 的译法。 */
export function attachFieldError(field: string, text: string): string {
  if (field === 'name') return t`只能用字母、数字、下划线，1–20 个`
  if (field === 'instrument') return text === 'pick an instrument' ? t`选一个品种` : t`引擎的品种里没有它`
  if (field === 'account') return t`引擎只有一个账户`
  return paramErrorText(text)
}

export type EngineProcessPhase = 'off' | 'starting' | 'running' | 'restarting' | 'failed' | 'worker' | 'unknown'

/** 引擎进程这一行怎么写：连接没连着就是关着；连着的以服务看护层的 link 为准，还没问到算启动中。 */
export function engineProcessPhase(on: boolean, row: { link: string } | null): EngineProcessPhase {
  if (row?.link === 'worker' || row?.link === 'unknown') return row.link
  if (!on) return row?.link === 'stopped' || row?.link === 'idle' ? 'off' : 'unknown'
  return row?.link === 'running' || row?.link === 'failed' || row?.link === 'restarting' ? row.link : 'starting'
}

/** 锁的叫法；引擎新加的、界面还不认识的写通用的话，带上引擎的原词。 */
export function lockName(lock: string): string {
  switch (lock) {
    case 'drawdown':
      return t`实例回撤锁`
    case 'halt':
      return t`停止记号`
    case 'daily_loss':
      return t`当日亏损锁`
    case 'loss_streak':
      return t`连亏暂停`
    default:
      return t`引擎锁（${lock}）`
  }
}

/** 引擎不认识限额（预估、单笔与持仓上限）时的话：不能启动，也改不了限额。 */
/** 启动指令发出去了、没等到引擎回话。 */
export const createUnanswered = (): string =>
  t`没等到引擎回话，策略可能已经启动。先到运行中心看有没有它，核对限额、回撤线和出场设置，不对就停掉，再决定要不要重新启动。`

export const engineTooOld = (): string => t`引擎版本太旧，不支持限额，请先升级`

export const exitsTooOld = (missing: readonly EngineExitField[]): string => {
  const names = missing.map(exitFieldName).join(t`、`)
  return t`引擎版本旧，不支持这几项：${names}。没有启动：先升级引擎，或清空这几项再启动。`
}

/** 挂上了但引擎没按要的限额执行：写清引擎报的是什么、服务停下它没有、接着做什么。 */
export function limitsNotApplied(result: {
  id: string
  paused: boolean
  message: string
  applied: EngineOwnLimits | null
  missing?: EngineExitField[] | undefined
}): string {
  const { id, message } = result
  const names = result.missing?.map(exitFieldName).join(t`、`)
  const lost = names ? t`引擎没照记下的出场设置：${names}。` : ''
  const applied = result.applied
    ? ENGINE_CAP_FIELDS.map(
        (field) =>
          `${capFieldName(field)} ${result.applied?.[field] ?? (field === 'drawdownStop' ? t`没设` : t`不设上限`)}`,
      ).join(' · ')
    : t`没有报限额`
  return result.paused
    ? lost +
        t`${id} 已经挂上，但引擎没按你填的限额执行（引擎报的：${applied}）。已替你暂停它，没有核对清楚前别恢复；不要就停止并删除，再升级引擎。`
    : lost +
        t`${id} 已经挂上，但引擎没按你填的限额执行（引擎报的：${applied}），替你暂停也没成功：${message}。请马上在实例列表里停止它。`
}

/** 要求的限额存不下，没有启动。 */
export const limitsUnsaved = (message: string): string =>
  t`限额和回撤线存不下，策略没有启动。先修好或移走本机的额度档案、重启界面服务，再来启动。原因：${message}`

const maskNumbers = (text: string) => text.replace(/-?\d+(?:\.\d+)?/g, '#')

/**
 * 解锁、恢复这些确认框共用的判断：框开着时最新一帧里还是不是人看到的那一件。调用方按号找到 now。
 * 要能解、token 一样、fixed 里的话逐字一样；live 是引擎拿现价写的话，数字只用来显示，去掉数字后句子要一样
 * （「回撤到 X% 再停」换成「解除后马上又会停」算变了）。是就给最新那一行，不是给 null。引擎收到指令时仍核 token。
 */
export function sameConfirm<Row extends { token: string; releasable: boolean }>(
  seen: Row,
  now: Row | undefined,
  fixed: (row: Row) => readonly (string | null)[],
  live: (row: Row) => string,
): Row | null {
  if (!now?.releasable || now.token !== seen.token) return null
  const said = (row: Row) => JSON.stringify([...fixed(row), maskNumbers(live(row))])
  return said(now) === said(seen) ? now : null
}

/**
 * 实例回撤锁的 effect 带现价盈亏，它的 token 只跟锁上时刻和最低点走（k-atana instance_drawdown.token）。
 * 别的锁 effect 里没有现价数，而且日亏线改了 token 不换（engine_locks.daily_loss_lock），所以逐字对。
 */
export function sameLock(seen: EngineLock, latest: readonly EngineLock[] | undefined): EngineLock | null {
  const live = seen.lock === 'drawdown'
  return sameConfirm(
    seen,
    latest?.find((item) => item.lock === seen.lock && item.id === seen.id),
    (row) => (live ? [row.why] : [row.why, row.effect]),
    (row) => (live ? row.effect : ''),
  )
}

/** 没设回撤线的后果；accountStop 是账户总回撤线（百分数），没有这道闸是 null。 */
export const noLineText = (accountStop: string | null): string =>
  t`没有回撤线：这个策略亏损再大也不会因回撤而暂停。原来设的线不会带过来，请重新填。` +
  (accountStop === null ? '' : t`账户总回撤线 ${accountStop}% 仍在：碰线只挡加仓，不平仓。`)

/** 改限额时选「不设」回撤线的后果。 */
export const noLineDropText = (): string => t`不设回撤线：这个策略亏损再大也不会因回撤而暂停。`

/** 账户总回撤闸在管着时的线；有缺项（没有闸）或引擎没报是 null。已停止加仓时闸仍在管，缺项不算。 */
export const accountStopOf = (
  gate: { stopPct: string | null; missing: readonly string[]; status?: string | null | undefined } | undefined,
): string | null => (gate && (gate.missing.length === 0 || gate.status === 'stopped') ? gate.stopPct : null)

/** 到线会怎样。引擎只许减仓、撤加仓单；撤单那一步本机服务另外叫一次暂停兜着。 */
export const drawdownHelp = (): string =>
  t`回撤线填金额，不是百分数。实例盈亏从高点回落到它：引擎只许这个实例减仓、撤掉没成交的加仓单，服务同时叫它暂停。解锁后才能再加仓，暂停的还要点「恢复」。`

/** 策略参数里的方向值写成人话；不认识的照原样。 */
export function enumLabel(option: string): string {
  if (option === 'both') return t`多空都做`
  if (option === 'long') return t`只做多`
  if (option === 'short') return t`只做空`
  return option
}

/** `1-DAY-LAST-EXTERNAL` 这种 K 线写法读成「1 天」；认不出是 null。 */
export function barHint(value: string): string | null {
  const match = /^(\d+)-(MINUTE|HOUR|DAY)-LAST-(EXTERNAL|INTERNAL)$/.exec(value.trim())
  if (!match) return null
  const count = match[1]!
  const span = match[2] === 'MINUTE' ? t`${count} 分钟` : match[2] === 'HOUR' ? t`${count} 小时` : t`${count} 天`
  return match[3] === 'EXTERNAL' ? t`${span}一根，用交易所的 K 线` : t`${span}一根，引擎用成交价合成`
}

/** OKX 品种的计价币（SOL-USDT-SWAP.OKX → USDT）；别的写法不猜。 */
export const quoteCurrencyOf = (instrument: string | undefined): string | null =>
  /^[A-Z0-9]+-([A-Z]+)(?:-SWAP)?\.OKX$/.exec(instrument ?? '')?.[1] ?? null

/**
 * 引擎拒绝启动时的原话常常是整段调用栈：原因取最后一个异常自己的那句话（一个字不改），整段留给详情。
 * 不是调用栈返回 null；是调用栈但取不出原因，reason 是 null。
 */
export function startRefusal(message: string): { reason: string | null; detail: string } | null {
  if (!message.includes('Traceback (most recent call last)')) return null
  const last = [...message.matchAll(/(?:^|\s)[A-Za-z_][\w.]*(?:Error|Exception): /g)].at(-1)
  const reason = last ? message.slice(last.index + last[0].length).trim() : ''
  return { reason: reason || null, detail: message }
}

/** 原因里原样出现了哪个参数现在填的值，就指给人改哪一项；短值（数字）撞上的机会大，不算。 */
export function refusedParam(reason: string, draft: Record<string, unknown>): string | null {
  const hit = Object.entries(draft).find(
    ([, value]) => typeof value === 'string' && value.length >= 6 && reason.includes(value),
  )
  return hit?.[0] ?? null
}

/**
 * 引擎说没挂场上保护止损的品种，原因照原样带出。byDesign 是引擎明说「本来就不设」的，只算知会；其余要人处理。
 * 旧引擎不报：什么都不写，也不当作都有止损。
 */
export function noStopLines(instance: EngineInstance): { instrumentId: string; byDesign: boolean; text: string }[] {
  return (instance.noStop ?? []).map(({ instrumentId, reason, byDesign }) => ({
    instrumentId,
    byDesign,
    text: byDesign
      ? t`${instrumentId}：这个策略本来就不设场上止损，${reason}`
      : t`${instrumentId}：没挂场上保护止损，${reason}`,
  }))
}

/** 引擎列了持仓、而且每一个都是「本来就不设」。 */
export const noStopAllByDesign = (instance: EngineInstance): boolean =>
  !!instance.noStop?.length && instance.noStop.every((item) => item.byDesign)

/** 引擎报的出场实时状态（k-atana#4071）；旧引擎不带就什么都不写。倒计时按引擎给的时刻算。 */
export function exitStateLines(instance: EngineInstance, limits: EngineStrategy['limits'], now: number): string[] {
  const { consecutiveLosses: losses, holdings = [], takeProfitSupported } = instance
  const lossSet = limits?.maxConsecutiveLosses != null
  const holdSet = limits?.maxHoldMinutes
  const steps = limits?.takeProfitSteps == null ? null : stepRows(limits.takeProfitSteps)
  const total = steps?.length
  return [
    ...(losses !== undefined && (lossSet || losses > 0) ? [t`现在连亏 ${losses} 笔`] : []),
    ...holdings.flatMap(({ instrumentId, maxHoldUntil, takeProfitDone: done }) => {
      const left = maxHoldUntil === null ? '' : timeLeft(maxHoldUntil, now)
      const hold =
        maxHoldUntil !== null
          ? maxHoldUntil > now
            ? t`${instrumentId}：还有 ${left} 到最长持仓时间`
            : t`${instrumentId}：已过最长持仓时间`
          : holdSet === null
            ? t`${instrumentId}：没设最长持仓时间`
            : holdSet === undefined
              ? null
              : t`${instrumentId}：开仓时间不明，算不出何时平`
      const taken =
        takeProfitSupported !== false && total !== undefined
          ? t`${instrumentId}：分批止盈走过 ${done} 档，共 ${total} 档`
          : null
      return [hold, taken].filter((line) => line !== null)
    }),
  ]
}

/** 启动预估里拿来预填的建议值。账户权益读不到时不预填回撤线：要人自己填数或选「不设」。 */
export const suggestedCaps = (preview: Pick<EnginePreview, 'equity' | 'suggested'> | null): CapValues | null => {
  const suggested = preview?.suggested ?? null
  if (!suggested || preview?.equity != null) return suggested
  const { drawdownStop: _, ...sizes } = suggested
  return sizes
}

/** 账户总回撤闸眼下在不在：它是总上限，实例的回撤线是第二道。线的数只用引擎报的。 */
export type AccountLine =
  | { kind: 'on'; warnPct: string | null; stopPct: string; stopped: boolean }
  /** 线配了，眼下没在起作用（拿不到账户权益等）。 */
  | { kind: 'idle'; stopPct: string; reasons: readonly string[] }
  | { kind: 'off'; reasons: readonly string[] }
  | { kind: 'unknown' }

export function accountLine(gate: EngineSnapshot['engine']['drawdownGate']): AccountLine {
  if (!gate || gate.missing.includes(UNREADABLE_GATE)) return { kind: 'unknown' }
  // 已停止加仓最要紧：到线后权益又读不到，引擎会同时报 stopped 和 missing。
  if (gate.stopPct !== null && gate.status === 'stopped')
    return { kind: 'on', warnPct: gate.warnPct, stopPct: gate.stopPct, stopped: true }
  if (gate.missing.length > 0)
    return gate.stopPct === null
      ? { kind: 'off', reasons: gate.missing }
      : { kind: 'idle', stopPct: gate.stopPct, reasons: gate.missing }
  // 引擎没报当前状态、或自己说判不出：不能当成开着。
  if (gate.stopPct === null || !['ok', 'warn'].includes(gate.status ?? '')) return { kind: 'unknown' }
  return { kind: 'on', warnPct: gate.warnPct, stopPct: gate.stopPct, stopped: false }
}

/** 金额占账户权益的百分之几（一位小数，只用来显示和提醒）；算不出是 null。 */
export function equityShare(amount: string, equity: string | null): number | null {
  const share = (Number(amount) / Number(equity ?? Number.NaN)) * 100
  return amount.trim() !== '' && Number.isFinite(share) && share >= 0 ? Math.round(share * 10) / 10 : null
}

/**
 * 别的实例已带的回撤线加上这一条。没有别的线是 null；有一条币种不同或不知道、或有一个数读不成金额，就不加（total 为 null）。
 */
export function lineSum(
  instances: readonly Pick<EngineInstance, 'state' | 'drawdown' | 'ownLimits'>[],
  own: string,
  currency: string | null,
): { total: string | null } | null {
  const others = instances.flatMap((item) => {
    const stop = item.state === 'stopped' ? null : (item.drawdown?.stop ?? item.ownLimits?.drawdownStop ?? null)
    return stop === null ? [] : [{ stop, currency: item.drawdown?.currency ?? null }]
  })
  if (others.length === 0) return null
  const amounts = [...others.map((item) => item.stop), ...(own.trim() === '' ? [] : [own.trim()])]
  const addable =
    currency !== null && others.every((item) => item.currency === currency) && amounts.every((a) => DECIMAL.test(a))
  return { total: addable ? amounts.reduce((sum, a) => subtract(sum, subtract('0', a)), '0') : null }
}

const DECIMAL = /^\d+(\.\d+)?$/

/** 停掉或出错、又占着填的某个品种的实例。`texts` 是品种框与各参数的原值，多品种的参数用逗号分开。 */
export function stoppedHolder<T extends { state: string; symbols: readonly string[] }>(
  instances: readonly T[],
  texts: readonly unknown[],
): T | null {
  const picked = texts.flatMap((text) =>
    typeof text === 'string' ? text.split(',').map((part) => part.trim().toUpperCase()) : [],
  )
  return (
    instances.find(
      (row) => (row.state === 'stopped' || row.state === 'error') && row.symbols.some((id) => picked.includes(id)),
    ) ?? null
  )
}
