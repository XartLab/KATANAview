// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// A 股监控规则的数据形状、默认值与校验（#2169）。
// 移植自 TSP（shy3130/tick-stock-panel，MIT，commit e9dd27d，2026-11-27 读）的 backend/app/api/monitor_rules.py（RuleModel）与
// backend/app/strategy/monitor_rules.py（normalize、validate、date_rule_in_window）；Python 译成 TypeScript，字段名改成驼峰，
// 判定在 ashare-judge.ts，推送文字在服务里（服务端目前只有中文一版）。
// 原许可证（上游 LICENSE 原文）：
//   MIT License
//   Copyright (c) 2026 tick-stock-panel contributors
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
//   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the following conditions:
//   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
//   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
//   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// 跟 TSP 不一样的地方（我们的表达，数据源与架构不同）：
// - 类型少了 strategy、signal：策略引擎不做（2026-11-25），指标与策略条件走 Pine 脚本条件的告警（#2382，packages/alerts 的 bars.ts）；
//   多出 ladder 的「封单额」口径（封单量要五档，等数据包）。TSP 的 abnormal 是交易所的偏离值异动（多日累计偏离，要全市场多日日线），
//   这里没有，我们的 abnormal 是盘中异动（cn.changes 的 22 类加回封），对应 TSP 的 build_intraday 与「市场异动」。
// - 板块范围（scope=sector）：TSP 没做完（validate 里 fail-closed 拒绝），这里用新浪板块成分（cn.boardMembers）做出来了。
// - 字段是 cn.snapshot 与涨停池的列（百分比写 3.66 表示 3.66%，金额是元），不是 TSP 的 enriched 指标列。

import type { Message } from './types.ts'

export const ASHARE_RULE_TYPES = ['price', 'market', 'abnormal', 'sector', 'ladder', 'volume_delta', 'date'] as const
export type AshareRuleType = (typeof ASHARE_RULE_TYPES)[number]
export const ASHARE_SCOPES = ['symbols', 'watchlist_group', 'sector', 'all'] as const
export type AshareScope = (typeof ASHARE_SCOPES)[number]
export const ASHARE_SEVERITIES = ['info', 'warn', 'critical'] as const
export type AshareSeverity = (typeof ASHARE_SEVERITIES)[number]
export const ASHARE_LOGICS = ['and', 'or'] as const
export type AshareLogic = (typeof ASHARE_LOGICS)[number]
export const ASHARE_OPS = ['>', '>=', '<', '<=', '==', '!='] as const
export type AshareOp = (typeof ASHARE_OPS)[number] | 'truth'

/** 数值条件能用的列：cn.snapshot 的行情列，加涨停池、跌停池的封单额（不在池里的票是空，条件不成立）。 */
export const ASHARE_NUMBER_FIELDS = [
  'last',
  'changePercent',
  'amount',
  'volume',
  'turnoverRate',
  'volumeRatio',
  'marketCap',
  'floatMarketCap',
  'sealAmount',
] as const
/** 布尔条件（op 写 truth）：在涨停池、炸板池、跌停池里。 */
export const ASHARE_FLAG_FIELDS = ['limitUp', 'broken', 'limitDown'] as const
export type AshareNumberField = (typeof ASHARE_NUMBER_FIELDS)[number]
export type AshareFlagField = (typeof ASHARE_FLAG_FIELDS)[number]
export type AshareCondition =
  | { field: AshareNumberField; op: Exclude<AshareOp, 'truth'>; value: number }
  | { field: AshareFlagField; op: 'truth' }

/** 盘中异动能选的：cn.changes 的 22 类（市场包 wire/cn/changes.ts 的 CN_CHANGE_TYPES，这里不引用它，包之间不互相依赖），加派生的「回封」。 */
export const ASHARE_ABNORMAL_EVENTS = [
  'rocket_launch',
  'quick_rebound',
  'large_buy',
  'limit_up_seal',
  'limit_down_open',
  'big_buy_order',
  'auction_up',
  'high_open_5d',
  'gap_up',
  'high_60d',
  'surge_60d',
  'accelerate_down',
  'high_dive',
  'large_sell',
  'limit_down_seal',
  'limit_up_open',
  'big_sell_order',
  'auction_down',
  'low_open_5d',
  'gap_down',
  'low_60d',
  'drop_60d',
  'resealed',
] as const
export type AshareAbnormalEvent = (typeof ASHARE_ABNORMAL_EVENTS)[number]

export const ASHARE_DIRECTIONS = ['up', 'down', 'both'] as const
export type AshareDirection = (typeof ASHARE_DIRECTIONS)[number]
export const ASHARE_SECTOR_TRIGGERS = ['changePct', 'momentum'] as const
export type AshareSectorTrigger = (typeof ASHARE_SECTOR_TRIGGERS)[number]
/** 板块异动的窗口（分钟），照 TSP SECTOR_WINDOWS。 */
export const ASHARE_SECTOR_WINDOWS: readonly number[] = [1, 3, 5, 10, 15]
export const ASHARE_VOLUME_METRICS = ['volume', 'amount'] as const
export type AshareVolumeMetric = (typeof ASHARE_VOLUME_METRICS)[number]

/** 轮询放量的基础过滤：null 是不过滤。默认值照 TSP VD_BASIC_FILTER_DEFAULTS（价格 3 到 300 元、总市值 10 亿、当日成交额 2000 万、剔除 ST）。 */
export type AshareBasicFilter = {
  priceMin: number | null
  priceMax: number | null
  marketCapMin: number | null
  floatCapMin: number | null
  floatCapMax: number | null
  amountMin: number | null
  excludeSt: boolean
}
export const ASHARE_BASIC_FILTER_DEFAULTS: AshareBasicFilter = {
  priceMin: 3,
  priceMax: 300,
  marketCapMin: 10e8,
  floatCapMin: null,
  floatCapMax: null,
  amountMin: 0.2e8,
  excludeSt: true,
}

/** 条件最多 8 条、板块对象最多 20 个：照 TSP validate。 */
export const MAX_ASHARE_CONDITIONS = 8
export const MAX_ASHARE_TARGETS = 20
/** 冷却期默认：照 TSP normalize（一小时；轮询放量 5 分钟：持续放量会连着多轮达标，一小时只提醒一次太迟钝；日期提醒一天）。 */
export const DEFAULT_COOLDOWN_SECONDS = 3600
export const VOLUME_DELTA_COOLDOWN_SECONDS = 300
export const DATE_COOLDOWN_SECONDS = 86_400
/** 轮询放量的默认阈值：单轮增量 9000 手、或 100 万元，照 TSP RuleModel 的默认。 */
export const DEFAULT_THRESHOLD_VOLUME = 9000
export const DEFAULT_THRESHOLD_AMOUNT = 1e6
/** 规则条数、一条规则盯的品种数、规则名与消息的长度：起步值，待定（#2018，没有实测）。 */
export const MAX_ASHARE_RULES = 50
export const MAX_ASHARE_SYMBOLS = 500
export const MAX_ASHARE_NAME = 60
export const MAX_ASHARE_MESSAGE = 500

export type AshareTarget = { code: string; name: string }
export type AshareGroup = { id: string; name: string }

export type AshareRule = {
  id: string
  name: string
  enabled: boolean
  type: AshareRuleType
  scope: AshareScope
  /** scope=symbols 是盯的品种；scope=watchlist_group 是分组成员在页面上次同步时的样子（成员随分组增删，由页面同步）。 */
  symbols: string[]
  group: AshareGroup | null
  /** scope=sector：成分取这个新浪板块里的票。 */
  board: AshareTarget | null
  /** price、market 的条件。 */
  conditions: AshareCondition[]
  logic: AshareLogic
  cooldownSeconds: number
  severity: AshareSeverity
  /** 自己写的消息；不写用默认的。 */
  message: string
  /** 推到哪几个渠道（渠道 id）；不写是所有开着的渠道，空数组是一个都不推。 */
  to?: string[]
  /** sector：盯的板块（新浪板块代码，来自 cn.fundFlow）。 */
  targets: AshareTarget[]
  sectorTrigger: AshareSectorTrigger
  thresholdPct: number
  windowMinutes: number
  /** sector、abnormal 的方向；ladder 只有 up（涨停封单）与 down（跌停封单）。 */
  direction: AshareDirection
  /** abnormal：挂哪几类异动。 */
  events: AshareAbnormalEvent[]
  /** ladder：封单额（元）不高于它就报。 */
  threshold: number
  /** volume_delta */
  metric: AshareVolumeMetric
  thresholdVolume: number
  thresholdAmount: number
  basicFilter: AshareBasicFilter
  /** date */
  remindDate: string | null
  leadDays: number
  createdAt: number
  /** 从这一刻起看（新建、编辑、恢复的那一刻）：异动类只认这之后发生的。 */
  armedAt: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.trim().length <= max ? value.trim() : null
const oneOf = <T extends string>(options: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (options as readonly string[]).includes(value)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** 'YYYY-MM-DD' 是真有的日子。 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}
const DAY = 86_400_000
const dayIndex = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY)

/**
 * 提醒窗口 [remindDate - leadDays, remindDate] 包含 today（都是 YYYY-MM-DD）：照 TSP date_rule_in_window。
 * 只判自然日；是不是交易时段由调用方定。到期落在休市日不顺延，要靠提前天数盖住。不合法的输入一律 false。
 */
export function dateRuleInWindow(remindDate: string, leadDays: number, today: string): boolean {
  if (!isIsoDate(remindDate) || !isIsoDate(today)) return false
  const lead = Math.max(0, Math.trunc(Number.isFinite(leadDays) ? leadDays : 0))
  const remind = dayIndex(remindDate)
  const now = dayIndex(today)
  return remind - lead <= now && now <= remind
}

/** 今天离到期还有几天（过了是负数）；日期不合法是 null。 */
export function daysUntil(remindDate: string, today: string): number | null {
  return isIsoDate(remindDate) && isIsoDate(today) ? dayIndex(remindDate) - dayIndex(today) : null
}

function readCondition(value: unknown): AshareCondition | null {
  if (!isRecord(value)) return null
  const { field, op } = value
  if (op === 'truth') return oneOf(ASHARE_FLAG_FIELDS, field) ? { field, op } : null
  if (!oneOf(ASHARE_OPS, op) || !oneOf(ASHARE_NUMBER_FIELDS, field) || !finite(value.value)) return null
  return { field, op, value: value.value }
}

function readTargets(value: unknown): AshareTarget[] {
  return list(value).flatMap((item) => {
    if (!isRecord(item)) return []
    const code = text(item.code, 64)
    const name = text(item.name, 100)
    return code && name ? [{ code, name }] : []
  })
}

function readBasicFilter(value: unknown): AshareBasicFilter | null {
  const merged: Record<string, unknown> = { ...ASHARE_BASIC_FILTER_DEFAULTS, ...(isRecord(value) ? value : {}) }
  const out = { ...ASHARE_BASIC_FILTER_DEFAULTS }
  if (isRecord(value)) {
    // 不认识的键不收（TSP：basic_filter 不支持字段就是错）。
    for (const key of Object.keys(value)) if (!(key in ASHARE_BASIC_FILTER_DEFAULTS)) return null
  }
  if (typeof merged.excludeSt !== 'boolean') return null
  out.excludeSt = merged.excludeSt
  for (const key of ['priceMin', 'priceMax', 'marketCapMin', 'floatCapMin', 'floatCapMax', 'amountMin'] as const) {
    const given = merged[key]
    if (given === null || given === undefined) out[key] = null
    // 正数或 null（TSP：必须是正数字或 null）
    else if (finite(given) && given > 0) out[key] = given
    else return null
  }
  return out
}

/**
 * 读一条规则（建、改、读存档都走它）：先补默认值（TSP normalize），再校验（TSP validate）；不合格返回第一条问题。
 * id、createdAt、armedAt 由调用方给：这里不取时钟、不造 id。
 */
export function readAshareRule(
  input: unknown,
  stamp: { id: string; createdAt: number; armedAt: number },
): { rule: AshareRule } | { problem: Message } {
  if (!isRecord(input)) return { problem: /*i18n*/ { id: 'alerts.ashare.notObject', message: '规则的格式不对' } }
  const type = input.type
  if (!oneOf(ASHARE_RULE_TYPES, type))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badType', message: '规则类型不认识' } }
  const name = text(input.name, MAX_ASHARE_NAME)
  if (!name) return { problem: /*i18n*/ { id: 'alerts.ashare.noName', message: '规则要有名字（最多 60 个字）' } }

  // 板块监控自己就是全市场的板块表，范围不看；别的类型默认指定标的，全市场类（放量、板块）默认全市场（TSP normalize）。
  const defaultScope: AshareScope =
    type === 'sector' || type === 'volume_delta' || type === 'abnormal' ? 'all' : 'symbols'
  const scopeGiven = input.scope ?? defaultScope
  if (!oneOf(ASHARE_SCOPES, scopeGiven))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badScope', message: '范围只能是指定标的、自选分组、板块或全市场' } }
  const scope: AshareScope = type === 'sector' ? 'all' : scopeGiven

  const symbols = [...new Set(list(input.symbols).flatMap((item) => text(item, 32) ?? []))]
  const groupInput = isRecord(input.group) ? input.group : null
  const groupId = groupInput ? text(groupInput.id, 64) : null
  const groupName = groupInput ? text(groupInput.name, 100) : null
  const group = groupId && groupName ? { id: groupId, name: groupName } : null
  const boardInput = isRecord(input.board) ? readTargets([input.board])[0] : undefined
  const board = boardInput ?? null

  if (scope === 'symbols' && symbols.length === 0)
    return { problem: /*i18n*/ { id: 'alerts.ashare.noSymbols', message: '指定标的时至少要有一只' } }
  if (symbols.length > MAX_ASHARE_SYMBOLS)
    return { problem: /*i18n*/ { id: 'alerts.ashare.tooManySymbols', message: '盯的品种太多（最多 500 只）' } }
  if (scope === 'watchlist_group' && !group)
    return { problem: /*i18n*/ { id: 'alerts.ashare.noGroup', message: '自选分组范围要选一个分组' } }
  if (scope === 'sector' && !board)
    return { problem: /*i18n*/ { id: 'alerts.ashare.noBoard', message: '板块范围要选一个板块' } }

  // 公共字段
  const severity = input.severity ?? 'info'
  if (!oneOf(ASHARE_SEVERITIES, severity))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badSeverity', message: '严重级别只能是普通、警告或重要' } }
  const defaultCooldown =
    type === 'volume_delta'
      ? VOLUME_DELTA_COOLDOWN_SECONDS
      : type === 'date'
        ? DATE_COOLDOWN_SECONDS
        : DEFAULT_COOLDOWN_SECONDS
  // 日期提醒每天至多一次，冷却期固定一天（TSP normalize 强制写 86400）。
  const cooldownSeconds = type === 'date' ? DATE_COOLDOWN_SECONDS : (input.cooldownSeconds ?? defaultCooldown)
  if (typeof cooldownSeconds !== 'number' || !Number.isInteger(cooldownSeconds) || cooldownSeconds < 0)
    return { problem: /*i18n*/ { id: 'alerts.ashare.badCooldown', message: '冷却期要是不小于 0 的整数秒' } }
  const message = typeof input.message === 'string' ? input.message.trim() : ''
  if (message.length > MAX_ASHARE_MESSAGE)
    return { problem: /*i18n*/ { id: 'alerts.ashare.messageTooLong', message: '消息太长了（最多 500 个字）' } }
  let to: string[] | undefined
  if (input.to !== undefined) {
    if (!Array.isArray(input.to) || input.to.some((item) => typeof item !== 'string' || item === ''))
      return { problem: /*i18n*/ { id: 'alerts.ashare.badChannels', message: '推送渠道的格式不对' } }
    to = [...new Set(input.to as string[])]
    if (to.length > 10)
      return { problem: /*i18n*/ { id: 'alerts.ashare.tooManyChannels', message: '推送渠道最多 10 个' } }
  }

  // 类型专属
  let conditions: AshareCondition[] = []
  const logic = input.logic ?? 'and'
  if (!oneOf(ASHARE_LOGICS, logic))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badLogic', message: '条件的组合只能是全部满足或任一满足' } }
  if (type === 'price' || type === 'market') {
    const given = list(input.conditions)
    if (given.length === 0) return { problem: /*i18n*/ { id: 'alerts.ashare.noConditions', message: '条件不能为空' } }
    if (given.length > MAX_ASHARE_CONDITIONS)
      return { problem: /*i18n*/ { id: 'alerts.ashare.tooManyConditions', message: '条件最多 8 条' } }
    const read = given.map(readCondition)
    if (read.some((item) => item === null))
      return {
        problem: /*i18n*/ { id: 'alerts.ashare.badCondition', message: '有条件不合规：列不认识，或比较条件缺数字' },
      }
    conditions = read as AshareCondition[]
  }

  const direction = input.direction ?? (type === 'ladder' || type === 'sector' ? 'up' : 'both')
  if (!oneOf(ASHARE_DIRECTIONS, direction))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badDirection', message: '方向不认识' } }
  if ((type === 'ladder' || type === 'sector') && direction === 'both')
    return { problem: /*i18n*/ { id: 'alerts.ashare.directionUpDown', message: '这一类只能选涨或跌' } }

  const targets = readTargets(input.targets)
  const sectorTrigger = input.sectorTrigger ?? 'changePct'
  if (!oneOf(ASHARE_SECTOR_TRIGGERS, sectorTrigger))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badSectorTrigger', message: '板块的触发方式不认识' } }
  const thresholdPct = input.thresholdPct ?? 1
  const windowMinutes = input.windowMinutes ?? 5
  if (type === 'sector') {
    if (targets.length === 0)
      return { problem: /*i18n*/ { id: 'alerts.ashare.noTargets', message: '板块监控至少选一个板块' } }
    if (targets.length > MAX_ASHARE_TARGETS)
      return { problem: /*i18n*/ { id: 'alerts.ashare.tooManyTargets', message: '板块监控最多 20 个板块' } }
    // 板块涨幅线：大于 0、不超过 20%（TSP validate）。
    if (!finite(thresholdPct) || !(thresholdPct > 0 && thresholdPct <= 20))
      return {
        problem: /*i18n*/ { id: 'alerts.ashare.badSectorThreshold', message: '板块监控的线要大于 0、不超过 20%' },
      }
    if (sectorTrigger === 'momentum' && !ASHARE_SECTOR_WINDOWS.includes(windowMinutes as number))
      return {
        problem: /*i18n*/ { id: 'alerts.ashare.badSectorWindow', message: '板块异动的窗口只能是 1、3、5、10、15 分钟' },
      }
  }

  const events = [...new Set(list(input.events))]
  if (type === 'abnormal') {
    if (events.length === 0)
      return { problem: /*i18n*/ { id: 'alerts.ashare.noEvents', message: '异动监控至少选一类异动' } }
    if (events.some((item) => !oneOf(ASHARE_ABNORMAL_EVENTS, item)))
      return { problem: /*i18n*/ { id: 'alerts.ashare.badEvent', message: '有异动类型不认识' } }
  }

  const threshold = input.threshold ?? 0
  if (type === 'ladder' && (!finite(threshold) || threshold < 0))
    return {
      problem: /*i18n*/ { id: 'alerts.ashare.badSealThreshold', message: '封单额的线要是不小于 0 的数字（元）' },
    }

  const metric = input.metric ?? 'volume'
  if (!oneOf(ASHARE_VOLUME_METRICS, metric))
    return { problem: /*i18n*/ { id: 'alerts.ashare.badMetric', message: '放量的口径只能是手数或金额' } }
  const thresholdVolume = input.thresholdVolume ?? DEFAULT_THRESHOLD_VOLUME
  const thresholdAmount = input.thresholdAmount ?? DEFAULT_THRESHOLD_AMOUNT
  let basicFilter = ASHARE_BASIC_FILTER_DEFAULTS
  if (type === 'volume_delta') {
    // 阈值至少 1（TSP validate）；口径是金额看金额线，否则看手数线。
    const line = metric === 'amount' ? thresholdAmount : thresholdVolume
    if (!finite(line) || line < 1)
      return {
        problem:
          metric === 'amount'
            ? /*i18n*/ { id: 'alerts.ashare.badVolumeAmount', message: '放量的金额线要不小于 1（元）' }
            : /*i18n*/ { id: 'alerts.ashare.badVolumeLots', message: '放量的手数线要不小于 1（手）' },
      }
    const filter = readBasicFilter(input.basicFilter)
    if (!filter)
      return { problem: /*i18n*/ { id: 'alerts.ashare.badFilter', message: '基础过滤的字段不对：要是正数或空' } }
    basicFilter = filter
  }

  let remindDate: string | null = null
  let leadDays = 0
  if (type === 'date') {
    if (!isIsoDate(input.remindDate))
      return { problem: /*i18n*/ { id: 'alerts.ashare.badRemindDate', message: '提醒日期要写成 YYYY-MM-DD' } }
    remindDate = input.remindDate
    leadDays = input.leadDays === undefined ? 0 : (input.leadDays as number)
    if (!Number.isInteger(leadDays) || leadDays < 0)
      return { problem: /*i18n*/ { id: 'alerts.ashare.badLeadDays', message: '提前天数要是不小于 0 的整数' } }
  }

  return {
    rule: {
      id: stamp.id,
      name,
      enabled: input.enabled !== false,
      type,
      scope,
      symbols: scope === 'symbols' || scope === 'watchlist_group' ? symbols : [],
      group: scope === 'watchlist_group' ? group : null,
      board: scope === 'sector' ? board : null,
      conditions,
      logic,
      cooldownSeconds,
      severity,
      message,
      ...(to ? { to } : {}),
      targets: type === 'sector' ? targets : [],
      sectorTrigger,
      thresholdPct: finite(thresholdPct) ? thresholdPct : 1,
      windowMinutes: finite(windowMinutes) ? windowMinutes : 5,
      direction,
      events: type === 'abnormal' ? (events as AshareAbnormalEvent[]) : [],
      threshold: finite(threshold) ? threshold : 0,
      metric,
      thresholdVolume: finite(thresholdVolume) ? thresholdVolume : DEFAULT_THRESHOLD_VOLUME,
      thresholdAmount: finite(thresholdAmount) ? thresholdAmount : DEFAULT_THRESHOLD_AMOUNT,
      basicFilter,
      remindDate,
      leadDays,
      createdAt: stamp.createdAt,
      armedAt: stamp.armedAt,
    },
  }
}

/** 读存档里的规则（id、createdAt、armedAt 都在记录里）；读不出来的丢掉。 */
export function decodeAshareRules(value: unknown, onDropped?: (id: string, problem: string) => void): AshareRule[] {
  return list(value).flatMap((item) => {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id === '') return []
    const createdAt = finite(item.createdAt) ? item.createdAt : 0
    const armedAt = finite(item.armedAt) ? item.armedAt : createdAt
    const read = readAshareRule(item, { id: item.id, createdAt, armedAt })
    if ('rule' in read) return [read.rule]
    // 读不出来的规则不能悄悄丢：交给调用方记一句（规则 id 与问题编号，不带规则内容）。
    onDropped?.(item.id, read.problem.id)
    return []
  })
}
