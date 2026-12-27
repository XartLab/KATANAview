// SPDX-License-Identifier: AGPL-3.0-only
import { type LedgerData } from '../data.ts'
import { isMessage } from '../message.ts'
import { normalize, parseDec } from '../num.ts'
import {
  INTENT_BYS,
  INTENT_VERDICTS,
  type AccountSnapshot,
  type Arrival,
  type Intent,
  type Message,
  type IntentBy,
  type IntentPlan,
  type IntentRequest,
  type IntentVerdict,
  type OrderType,
  type ReconcileRun,
  type StrategyVersion,
} from '../types.ts'
import {
  MAX_NAME,
  MAX_NOTE,
  MAX_ID,
  FUTURE_SKEW,
} from './types.ts'
import {
  within,
  isTime,
  isRecord,
  text,
} from './helpers.ts'

export type ProvKind = 'intents' | 'strategyVersions' | 'accountSnapshots' | 'reconcileRuns'
export type ProvRecord = Intent | StrategyVersion | AccountSnapshot | ReconcileRun
export type ProvBase = 'accountId' | 'batchId' | 'origin' | 'rev' | 'deletedAt'

export const PROV_LABEL: Record<ProvKind, Message> = {
  intents: /*i18n*/ { id: 'ledger.prov.intents', message: '意图' },
  strategyVersions: /*i18n*/ { id: 'ledger.prov.strategyVersions', message: '策略版本' },
  accountSnapshots: /*i18n*/ { id: 'ledger.prov.accountSnapshots', message: '账户快照' },
  reconcileRuns: /*i18n*/ { id: 'ledger.prov.reconcileRuns', message: '对账记录' },
}
/** 意图 id 同时是发给交易所的客户端委托号（OKX clOrdId：大小写字母数字，最长 32 位，读自账单接口的说明，下单页待核对）。 */
export const INTENT_ID = /^[A-Za-z0-9]{1,32}$/
export const MAX_STRATEGY_ID = 48
export const MAX_PARAMS = 100
export const MAX_RULES = 50
export const MAX_DIFFS = 10_000
export const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export const optDecimal = (value: unknown): string | null | undefined =>
  value === undefined || value === null ? null : (normalize(value) ?? undefined)

export function arrivalFrom(value: unknown, now: number): Arrival | null | Message {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.arrivalNotObject', message: 'arrival 要是对象或 null' }
  const bid = optDecimal(value.bid)
  const ask = optDecimal(value.ask)
  const last = optDecimal(value.last)
  const mark = optDecimal(value.mark)
  const source = text(value.source, 32)
  const dataTime = value.dataTime === undefined || value.dataTime === null ? null : value.dataTime
  if (!isTime(value.time) || value.time > now + FUTURE_SKEW)
    return /*i18n*/ { id: 'ledger.intent.arrivalBadTime', message: 'arrival.time 要是 UTC 毫秒，不在未来' }
  if (dataTime !== null && (!isTime(dataTime) || dataTime > value.time))
    return /*i18n*/ {
      id: 'ledger.intent.arrivalBadDataTime',
      message: 'arrival.dataTime 要是 UTC 毫秒，不晚于 arrival.time',
    }
  if (bid === undefined || ask === undefined || last === undefined || mark === undefined || !source)
    return /*i18n*/ {
      id: 'ledger.intent.arrivalBadPrices',
      message: 'arrival 的 bid、ask、last、mark 是十进制字符串或 null，source 非空',
    }
  if ((bid === null) !== (ask === null))
    return /*i18n*/ { id: 'ledger.intent.arrivalQuotePair', message: 'arrival 的买一卖一要么都有，要么都没有' }
  for (const price of [bid, ask, last, mark])
    if (price !== null && !parseDec(price)!.gt(0))
      return /*i18n*/ { id: 'ledger.intent.arrivalBadPrice', message: 'arrival 的价格要大于 0' }
  return { time: value.time, bid, ask, last, source, mark, dataTime }
}

export function planFrom(value: unknown): IntentPlan | null | Message {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.planNotObject', message: 'plan 要是对象或 null' }
  const reason = typeof value.reason === 'string' && value.reason.length <= MAX_NOTE ? value.reason : null
  const entry = optDecimal(value.entry)
  const stop = optDecimal(value.stop)
  const target = optDecimal(value.target)
  const initialRisk = optDecimal(value.initialRisk)
  if (reason === null)
    return /*i18n*/ {
      id: 'ledger.intent.planBadReason',
      message: 'plan.reason 要是不超过 {MAX_NOTE} 字的字符串',
      values: { MAX_NOTE },
    }
  if (entry === undefined || stop === undefined || target === undefined || initialRisk === undefined)
    return /*i18n*/ {
      id: 'ledger.intent.planBadPrices',
      message: 'plan 的 entry、stop、target、initialRisk 是十进制字符串或 null',
    }
  if (initialRisk !== null && !parseDec(initialRisk)!.gt(0))
    return /*i18n*/ {
      id: 'ledger.intent.planBadRisk',
      message: 'plan.initialRisk 要大于 0（缺就写 null，R 倍数显示不可计算）',
    }
  return { reason, entry, stop, target, initialRisk }
}

export function requestFrom(value: unknown): IntentRequest | Message {
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.intent.requestNotObject', message: 'request 要是对象' }
  if (value.side !== 'buy' && value.side !== 'sell')
    return /*i18n*/ { id: 'ledger.intent.requestBadSide', message: 'request.side 是 buy 或 sell' }
  if (!['market', 'limit', 'stop', 'stop_limit'].includes(value.type as string))
    return /*i18n*/ { id: 'ledger.intent.requestBadType', message: 'request.type 不合法' }
  const qty = normalize(value.qty)
  const price = optDecimal(value.price)
  const stopPrice = optDecimal(value.stopPrice)
  if (qty === null || !parseDec(qty)!.gt(0))
    return /*i18n*/ { id: 'ledger.intent.requestBadQty', message: 'request.qty 要大于 0' }
  if (price === undefined || stopPrice === undefined)
    return /*i18n*/ { id: 'ledger.intent.requestBadPrices', message: 'request.price、stopPrice 是十进制字符串或 null' }
  if (typeof value.reduceOnly !== 'boolean')
    return /*i18n*/ { id: 'ledger.intent.requestBadReduceOnly', message: 'request.reduceOnly 要是布尔值' }
  return { side: value.side, type: value.type as OrderType, qty, price, stopPrice, reduceOnly: value.reduceOnly }
}

export type IntentFields = Omit<Intent, 'id' | ProvBase>

/** 谁决定、批准、策略这几组字段互相对得上。 */
export function intentConsistency(fields: IntentFields, data: LedgerData): Message | null {
  if (!INTENT_BYS.includes(fields.by))
    return /*i18n*/ { id: 'ledger.intent.badBy', message: 'by 是 {list}', values: { list: INTENT_BYS.join(', ') } }
  if (!INTENT_VERDICTS.includes(fields.verdict))
    return /*i18n*/ {
      id: 'ledger.intent.badVerdict',
      message: 'verdict 是 {list}',
      values: { list: INTENT_VERDICTS.join(', ') },
    }
  const assistant = fields.by === 'assistant_approved'
  if (assistant && !fields.agent)
    return /*i18n*/ { id: 'ledger.intent.needsAgent', message: 'assistant_approved 的意图要写是哪个助手提的（agent）' }
  if (!assistant && (fields.agent || fields.approvedBy || fields.approvedAt !== null))
    return /*i18n*/ {
      id: 'ledger.intent.agentFieldsOnly',
      message: 'agent、approvedBy、approvedAt 只属于 assistant_approved',
    }
  if ((fields.approvedBy === null) !== (fields.approvedAt === null))
    return /*i18n*/ { id: 'ledger.intent.approvalPair', message: '批准人和批准时间要么都写，要么都不写' }
  if (fields.verdict === 'approved' && (!assistant || fields.approvedBy === null))
    return /*i18n*/ {
      id: 'ledger.intent.approvedNeedsAssistant',
      message: 'verdict 是 approved 的意图要是 assistant_approved，并写批准人和时间',
    }
  if (fields.by === 'strategy') {
    if (!fields.strategyId)
      return /*i18n*/ { id: 'ledger.intent.strategyNeedsId', message: 'strategy 的意图要写策略编号（strategyId）' }
    if (fields.strategyVersionId !== null) {
      const version = data.strategyVersions.get(fields.strategyVersionId)
      if (!version)
        return /*i18n*/ {
          id: 'ledger.intent.unknownVersion',
          message: '没有这个策略版本（{strategyVersionId}），先 strategyVersion.add',
          values: { strategyVersionId: fields.strategyVersionId },
        }
      if (version.strategyId !== fields.strategyId)
        return /*i18n*/ { id: 'ledger.intent.versionMismatch', message: '策略版本不属于这个策略编号' }
    }
  } else if (fields.strategyId !== null || fields.strategyVersionId !== null)
    return /*i18n*/ {
      id: 'ledger.intent.strategyOnly',
      message: '策略编号和版本只属于 strategy 的意图（人工单明写没有策略）',
    }
  return null
}

export function intentFrom(
  input: unknown,
  where: Message,
  data: LedgerData,
  now: number,
): (IntentFields & { id: string | null }) | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const id = input.id === undefined || input.id === null ? null : text(input.id, 32)
  if (
    (input.id !== undefined && input.id !== null && (id === null || !INTENT_ID.test(id))) ||
    (id && data.usedIntentIds.has(id))
  )
    return /*i18n*/ {
      id: 'ledger.intent.badId',
      message: '{where}：id 要是 1 到 32 位字母数字（它同时是发给交易所的客户端订单号），而且没用过',
      values: { where },
    }
  const instrument = text(input.instrument, MAX_ID)
  if (!instrument)
    return /*i18n*/ { id: 'ledger.intent.noInstrument', message: '{where}：instrument 要有品种', values: { where } }
  if (!isTime(input.time) || input.time > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.parse.badPastTime',
      message: '{where}：time 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const request = requestFrom(input.request)
  if (isMessage(request)) return within(where, request)
  const arrival = arrivalFrom(input.arrival, now)
  if (isMessage(arrival)) return within(where, arrival)
  const plan = planFrom(input.plan)
  if (isMessage(plan)) return within(where, plan)
  const rules = input.rulesHit === undefined ? [] : input.rulesHit
  if (
    !Array.isArray(rules) ||
    rules.length > MAX_RULES ||
    rules.some((rule) => typeof rule !== 'string' || rule.length === 0 || rule.length > MAX_ID)
  )
    return /*i18n*/ {
      id: 'ledger.intent.badRulesHit',
      message: '{where}：rulesHit 要是不超过 {MAX_RULES} 条规则名的数组',
      values: { where, MAX_RULES },
    }
  const approvedAt = input.approvedAt === undefined || input.approvedAt === null ? null : input.approvedAt
  if (approvedAt !== null && !isTime(approvedAt))
    return /*i18n*/ {
      id: 'ledger.intent.badApprovedAt',
      message: '{where}：approvedAt 要是 UTC 毫秒或 null',
      values: { where },
    }
  const fields: IntentFields = {
    instrument,
    time: input.time,
    by: input.by as IntentBy,
    agent: input.agent === undefined || input.agent === null ? null : text(input.agent, MAX_ID),
    approvedBy: input.approvedBy === undefined || input.approvedBy === null ? null : text(input.approvedBy, MAX_NAME),
    approvedAt,
    strategyId:
      input.strategyId === undefined || input.strategyId === null ? null : text(input.strategyId, MAX_STRATEGY_ID),
    strategyVersionId:
      input.strategyVersionId === undefined || input.strategyVersionId === null
        ? null
        : text(input.strategyVersionId, MAX_ID),
    verdict: input.verdict as IntentVerdict,
    rulesHit: rules as string[],
    ...(isMessage(input.reason) ? { reason: input.reason } : {}),
    request,
    arrival,
    plan,
  }
  for (const key of ['agent', 'approvedBy', 'strategyId', 'strategyVersionId'] as const) {
    const given = input[key]
    if (given !== undefined && given !== null && fields[key] === null)
      return /*i18n*/ {
        id: 'ledger.intent.emptyField',
        message: '{where}：{key} 要是非空字符串',
        values: { where, key },
      }
  }
  const bad = intentConsistency(fields, data)
  return bad ? within(where, bad) : { ...fields, id }
}

export function versionFrom(
  input: unknown,
  where: Message,
  now: number,
  versionOf: (id: string) => StrategyVersion | undefined,
): (Omit<StrategyVersion, ProvBase> & { id: string }) | Message {
  if (!isRecord(input))
    return /*i18n*/ { id: 'ledger.parse.notObject', message: '{where}：不是对象', values: { where } }
  const strategyId = text(input.strategyId, MAX_STRATEGY_ID)
  const engine = text(input.engine, 32)
  const fingerprint = text(input.fingerprint, 128)
  if (!strategyId || !engine || !fingerprint)
    return /*i18n*/ {
      id: 'ledger.strategy.missingFields',
      message: '{where}：strategyId、engine、fingerprint 要非空',
      values: { where },
    }
  if (!isTime(input.firstSeenAt) || input.firstSeenAt > now + FUTURE_SKEW)
    return /*i18n*/ {
      id: 'ledger.strategy.badFirstSeen',
      message: '{where}：firstSeenAt 是 UTC 毫秒，不在未来',
      values: { where },
    }
  const params = paramsFrom(input.params)
  if (isMessage(params)) return within(where, params)
  const parentId = input.parentId === undefined || input.parentId === null ? null : text(input.parentId, MAX_ID)
  if (parentId === null && input.parentId !== undefined && input.parentId !== null)
    return /*i18n*/ {
      id: 'ledger.strategy.badParentId',
      message: '{where}：parentId 要是字符串或 null',
      values: { where },
    }
  if (parentId !== null) {
    const parent = versionOf(parentId)
    if (!parent)
      return /*i18n*/ {
        id: 'ledger.strategy.noParent',
        message: '{where}：没有上一个版本（{parentId}）',
        values: { where, parentId },
      }
    if (parent.strategyId !== strategyId)
      return /*i18n*/ {
        id: 'ledger.strategy.parentMismatch',
        message: '{where}：上一个版本不是同一个策略编号',
        values: { where },
      }
  }
  // id = 策略编号 + 指纹缩写（调研 #428 第 3.2 节）：同一份代码加配置只有一个版本，再登记一次会撞上
  return {
    id: `${strategyId}@${fingerprint.slice(0, 12)}`,
    strategyId,
    engine,
    fingerprint,
    params,
    parentId,
    firstSeenAt: input.firstSeenAt,
  }
}

export function paramsFrom(value: unknown): Record<string, string> | Message {
  if (value === undefined || value === null) return {}
  if (!isRecord(value)) return /*i18n*/ { id: 'ledger.strategy.paramsNotObject', message: 'params 要是键值对象' }
  const entries = Object.entries(value)
  if (entries.length > MAX_PARAMS)
    return /*i18n*/ {
      id: 'ledger.strategy.tooManyParams',
      message: 'params 最多 {MAX_PARAMS} 项',
      values: { MAX_PARAMS },
    }
  const out: Record<string, string> = {}
  for (const [key, item] of entries) {
    if (key.length === 0 || key.length > MAX_NAME || typeof item !== 'string' || item.length > MAX_NOTE)
      return /*i18n*/ {
        id: 'ledger.strategy.badParams',
        message: 'params 的键不超过 {MAX_NAME} 字，值是不超过 {MAX_NOTE} 字的字符串',
        values: { MAX_NAME, MAX_NOTE },
      }
    out[key] = item
  }
  return out
}

