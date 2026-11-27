// SPDX-License-Identifier: AGPL-3.0-only
import {
  ASHARE_NUMBER_FIELDS,
  type AshareAbnormalEvent,
  type AshareCondition,
  type AshareDirection,
  type AshareLogic,
  type AshareRule,
  type AshareRuleType,
  type AshareScope,
  type AshareSectorTrigger,
  type AshareSeverity,
  type AshareVolumeMetric,
} from '@katanaview/alerts'
import { t } from '@lingui/core/macro'
import type { Watchlist } from '../kit/watchlists'

// A 股监控规则的表单（#2169）：界面上的写法（分钟、万元、逗号隔开的代码）与交给服务的字段（秒、元、数组）互转。
// 校验以服务为准（packages/alerts/src/ashare-rules.ts 的 readAshareRule，原话回给界面），这里只管把输入转成服务认的形状，转不了的写原因。

export type ConditionForm = { field: string; op: string; value: string }

export type AshareForm = {
  name: string
  type: AshareRuleType
  scope: AshareScope
  /** scope=symbols：逗号、空格、换行隔开的代码；6 位纯数字的补上交易所。 */
  symbols: string
  /** scope=watchlist_group：自选列表的 id。 */
  list: string
  /** scope=sector：板块名（或新浪板块代码）。 */
  board: string
  conditions: ConditionForm[]
  logic: AshareLogic
  cooldownMinutes: string
  severity: AshareSeverity
  message: string
  /** 勾的渠道；空是不点（重要级别推全部、普通与警告只进通知中心）。 */
  to: string[]
  // 板块异动
  targets: string
  sectorTrigger: AshareSectorTrigger
  thresholdPct: string
  windowMinutes: string
  direction: AshareDirection
  // 盘中异动
  events: AshareAbnormalEvent[]
  // 封单预警：万元
  sealWan: string
  // 轮询放量
  metric: AshareVolumeMetric
  thresholdVolume: string
  amountWan: string
  // 日期提醒
  remindDate: string
  leadDays: string
}

/** 条件能比的数值列的叫法。 */
export const numberFieldNames = (): Record<(typeof ASHARE_NUMBER_FIELDS)[number], string> => ({
  last: t`现价`,
  changePercent: t`涨跌幅（%）`,
  amount: t`成交额（元）`,
  volume: t`成交量（股）`,
  turnoverRate: t`换手率（%）`,
  volumeRatio: t`量比`,
  marketCap: t`总市值（元）`,
  floatMarketCap: t`流通市值（元）`,
  sealAmount: t`封单额（元）`,
})

/** 布尔条件的叫法（命中就是「在这个池子里」）。 */
export const flagFieldNames = (): Record<'limitUp' | 'broken' | 'limitDown', string> => ({
  limitUp: t`在涨停池`,
  broken: t`在炸板池`,
  limitDown: t`在跌停池`,
})

export const typeNames = (): Record<AshareRuleType, string> => ({
  price: t`价格条件`,
  market: t`市场条件`,
  abnormal: t`盘中异动`,
  sector: t`板块异动`,
  ladder: t`封单预警`,
  volume_delta: t`轮询放量`,
  date: t`日期提醒`,
})

export const abnormalNames = (): Record<AshareAbnormalEvent, string> => ({
  rocket_launch: t`火箭发射`,
  quick_rebound: t`快速反弹`,
  large_buy: t`大笔买入`,
  limit_up_seal: t`封涨停板`,
  limit_down_open: t`打开跌停板`,
  big_buy_order: t`有大买盘`,
  auction_up: t`竞价上涨`,
  high_open_5d: t`高开 5 日线`,
  gap_up: t`向上缺口`,
  high_60d: t`60 日新高`,
  surge_60d: t`60 日大幅上涨`,
  accelerate_down: t`加速下跌`,
  high_dive: t`高台跳水`,
  large_sell: t`大笔卖出`,
  limit_down_seal: t`封跌停板`,
  limit_up_open: t`打开涨停板`,
  big_sell_order: t`有大卖盘`,
  auction_down: t`竞价下跌`,
  low_open_5d: t`低开 5 日线`,
  gap_down: t`向下缺口`,
  low_60d: t`60 日新低`,
  drop_60d: t`60 日大幅下跌`,
  resealed: t`回封`,
})

export const emptyAshareForm = (type: AshareRuleType = 'price'): AshareForm => ({
  name: '',
  type,
  scope: type === 'sector' || type === 'volume_delta' ? 'all' : 'symbols',
  symbols: '',
  list: '',
  board: '',
  conditions: [{ field: 'limitUp', op: 'truth', value: '' }],
  logic: 'and',
  cooldownMinutes: type === 'volume_delta' ? '5' : '60',
  severity: 'info',
  message: '',
  to: [],
  targets: '',
  sectorTrigger: 'changePct',
  thresholdPct: '3',
  windowMinutes: '5',
  direction: 'up',
  events: ['limit_up_seal'],
  sealWan: '3000',
  metric: 'volume',
  thresholdVolume: '9000',
  amountWan: '100',
  remindDate: '',
  leadDays: '0',
})

/** 6 位纯数字补交易所：6、9 开头上海，0、3 开头深圳，4、8 开头北京（同 packages/market 的场所划分）；已经带场所的原样。 */
export function refOf(code: string): string {
  const value = code.trim().toUpperCase()
  if (!/^\d{6}$/.test(value)) return value
  const venue = /^[69]/.test(value) ? 'XSHG' : /^[03]/.test(value) ? 'XSHE' : 'BJSE'
  return `${value}.${venue}`
}

const words = (text: string) =>
  text
    .split(/[\s,，、;；]+/)
    .map((item) => item.trim())
    .filter(Boolean)

/** 自选列表里现在的品种（去重、保持次序）。 */
export const membersOf = (list: Watchlist | undefined): string[] => [
  ...new Set(list?.items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : [])) ?? []),
]

export type AshareRequest = { ok: true; body: Record<string, unknown> } | { ok: false; problem: string }

const toNumber = (text: string): number | null =>
  text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text)

/** 表单 → 交给服务的字段。 */
export function requestOf(form: AshareForm, watchlists: readonly Watchlist[]): AshareRequest {
  const cooldown = toNumber(form.cooldownMinutes)
  if (cooldown === null) return { ok: false, problem: t`冷却期要填分钟数` }
  const body: Record<string, unknown> = {
    name: form.name,
    type: form.type,
    severity: form.severity,
    message: form.message,
    cooldownSeconds: Math.round(cooldown * 60),
    ...(form.to.length > 0 ? { to: form.to } : {}),
  }
  if (form.type !== 'sector') {
    body.scope = form.scope
    if (form.scope === 'symbols') body.symbols = words(form.symbols).map(refOf)
    if (form.scope === 'watchlist_group') {
      const list = watchlists.find((item) => item.id === form.list)
      if (!list) return { ok: false, problem: t`选一张自选列表` }
      body.group = { id: list.id, name: list.name }
      body.symbols = membersOf(list)
    }
    if (form.scope === 'sector') body.board = { code: form.board.trim(), name: form.board.trim() }
  }
  switch (form.type) {
    case 'price':
    case 'market': {
      body.logic = form.logic
      const conditions: Record<string, unknown>[] = []
      for (const condition of form.conditions) {
        if (condition.op === 'truth') conditions.push({ field: condition.field, op: 'truth' })
        else {
          const value = toNumber(condition.value)
          if (value === null) return { ok: false, problem: t`比较条件要填数字` }
          conditions.push({ field: condition.field, op: condition.op, value })
        }
      }
      body.conditions = conditions
      break
    }
    case 'abnormal':
      body.events = form.events
      break
    case 'sector': {
      const threshold = toNumber(form.thresholdPct)
      if (threshold === null) return { ok: false, problem: t`板块的线要填数字（%）` }
      body.targets = words(form.targets).map((name) => ({ code: name, name }))
      body.sectorTrigger = form.sectorTrigger
      body.thresholdPct = threshold
      body.windowMinutes = Number(form.windowMinutes)
      body.direction = form.direction
      break
    }
    case 'ladder': {
      const wan = toNumber(form.sealWan)
      if (wan === null) return { ok: false, problem: t`封单额的线要填数字（万元）` }
      body.direction = form.direction
      body.threshold = Math.round(wan * 1e4)
      break
    }
    case 'volume_delta': {
      const volume = toNumber(form.thresholdVolume)
      const wan = toNumber(form.amountWan)
      if (volume === null || wan === null) return { ok: false, problem: t`放量的线要填数字` }
      body.metric = form.metric
      body.thresholdVolume = volume
      body.thresholdAmount = Math.round(wan * 1e4)
      break
    }
    case 'date': {
      const lead = toNumber(form.leadDays)
      if (lead === null) return { ok: false, problem: t`提前天数要填数字` }
      body.remindDate = form.remindDate
      body.leadDays = lead
      break
    }
  }
  return { ok: true, body }
}

/** 服务里的规则 → 表单（编辑用）。 */
export function formOf(rule: AshareRule): AshareForm {
  const base = emptyAshareForm(rule.type)
  return {
    ...base,
    name: rule.name,
    scope: rule.scope,
    symbols: rule.scope === 'symbols' ? rule.symbols.join(', ') : '',
    list: rule.group?.id ?? '',
    board: rule.board?.name ?? '',
    conditions:
      rule.conditions.length > 0
        ? rule.conditions.map((condition) => ({
            field: condition.field,
            op: condition.op,
            value: condition.op === 'truth' ? '' : String(condition.value),
          }))
        : base.conditions,
    logic: rule.logic,
    cooldownMinutes: String(rule.cooldownSeconds / 60),
    severity: rule.severity,
    message: rule.message,
    to: rule.to ?? [],
    targets: rule.targets.map((target) => target.name).join(', '),
    sectorTrigger: rule.sectorTrigger,
    thresholdPct: String(rule.thresholdPct),
    windowMinutes: String(rule.windowMinutes),
    direction: rule.direction === 'both' ? 'up' : rule.direction,
    events: rule.events.length > 0 ? rule.events : base.events,
    sealWan: String(rule.threshold / 1e4),
    metric: rule.metric,
    thresholdVolume: String(rule.thresholdVolume),
    amountWan: String(rule.thresholdAmount / 1e4),
    remindDate: rule.remindDate ?? '',
    leadDays: String(rule.leadDays),
  }
}

const compare: Record<string, string> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠' }

/** 列表里的一句话：这条规则盯什么。 */
export function describeAshare(rule: AshareRule): string {
  const fields = { ...numberFieldNames(), ...flagFieldNames() }
  const where =
    rule.type === 'sector'
      ? rule.targets.map((target) => target.name).join(t`、`)
      : rule.scope === 'all'
        ? t`全市场`
        : rule.scope === 'sector'
          ? t`板块 ${rule.board?.name ?? ''}`
          : rule.scope === 'watchlist_group'
            ? t`自选 ${rule.group?.name ?? ''}`
            : rule.symbols.slice(0, 3).join(t`、`) + (rule.symbols.length > 3 ? t` 等 ${rule.symbols.length} 只` : '')
  const what = ((): string => {
    switch (rule.type) {
      case 'price':
      case 'market':
        return rule.conditions
          .map((condition: AshareCondition) =>
            condition.op === 'truth'
              ? fields[condition.field]
              : `${fields[condition.field]} ${compare[condition.op]} ${condition.value}`,
          )
          .join(rule.logic === 'and' ? t` 且 ` : t` 或 `)
      case 'abnormal':
        return rule.events.map((event) => abnormalNames()[event]).join(t`、`)
      case 'sector':
        if (rule.sectorTrigger === 'momentum')
          return rule.direction === 'up'
            ? t`${rule.windowMinutes} 分钟涨 ${rule.thresholdPct}%`
            : t`${rule.windowMinutes} 分钟跌 ${rule.thresholdPct}%`
        return rule.direction === 'up' ? t`涨幅到 ${rule.thresholdPct}%` : t`跌幅到 ${rule.thresholdPct}%`
      case 'ladder':
        return rule.direction === 'up'
          ? t`涨停封单额 ≤ ${rule.threshold / 1e4} 万元`
          : t`跌停封单额 ≤ ${rule.threshold / 1e4} 万元`
      case 'volume_delta':
        return rule.metric === 'amount'
          ? t`单轮增量 ≥ ${rule.thresholdAmount / 1e4} 万元`
          : t`单轮增量 ≥ ${rule.thresholdVolume} 手`
      case 'date':
        return t`${rule.remindDate ?? ''}（提前 ${rule.leadDays} 天）`
    }
  })()
  return `${where} · ${what}`
}
