// SPDX-License-Identifier: AGPL-3.0-only
import { isMessage, normalize, parseDec } from '@katanaview/ledger'
import type { Message } from '../types.ts'
import { isLoosening, relaxPhase, relaxWindow, sameLimit } from './relax.ts'
import {
  keyOf,
  LIMIT_INFO,
  LIMIT_KINDS,
  limitKey,
  type Limit,
  type LimitAction,
  type LimitKind,
  type PendingChange,
  type RiskData,
} from './types.ts'

// 限额的改动（决策记录 0021，照 0010 的 applyWatchlistAction：校验只写在这一处的纯函数里）。
// 设限额要确认（confirmed: true，界面在确认对话框里点了才带上）；收紧与新增确认后立即生效，
// 放宽进「待生效」：旧限额继续管用，冷却 24 小时后再确认一次才换，7 天内不确认就作废。

export type RiskAction =
  | { type: 'limit.set'; limit: Limit; confirmed: boolean }
  | { type: 'limit.delete'; accountId: string; kind: LimitKind; confirmed: boolean }
  | { type: 'pending.confirm'; id: string }
  | { type: 'pending.cancel'; id: string }

export type RiskActionCode = 'invalid' | 'confirm' | 'unknown' | 'cooldown' | 'expired' | 'nochange'

/** applied：立即生效；pending：放宽，待生效；removed：待生效被取消或作废。 */
export type RiskActionResult =
  | { ok: true; data: RiskData; effect: 'applied' | 'pending' | 'removed'; message: Message; pending?: PendingChange }
  | { ok: false; code: RiskActionCode; message: Message }

const fail = (code: RiskActionCode, message: Message): RiskActionResult => ({ ok: false, code, message })
const COUNT = /^[1-9]\d{0,8}$/

/** 校验并规范化一条限额；不合法返回原因。 */
export function checkLimit(input: unknown): Limit | Message {
  if (typeof input !== 'object' || input === null)
    return /*i18n*/ { id: 'execution.risk.limitNotObject', message: '限额不是对象' }
  const raw = input as Record<string, unknown>
  const kind = raw.kind as LimitKind
  if (!LIMIT_KINDS.includes(kind)) return /*i18n*/ { id: 'execution.risk.unknownKind', message: '不认得这种限额' }
  const info = LIMIT_INFO[kind]
  if (typeof raw.accountId !== 'string' || raw.accountId === '')
    return /*i18n*/ { id: 'execution.risk.missingAccount', message: '缺账户' }
  const action = raw.action as LimitAction
  if (!info.actions.includes(action))
    return /*i18n*/ { id: 'execution.risk.noSuchAction', message: '{name}没有这个动作', values: { name: info.name } }
  const value = normalize(raw.value)
  if (value === null)
    return /*i18n*/ { id: 'execution.risk.notDecimal', message: '{name}要是十进制数', values: { name: info.name } }
  if (info.unit === 'count' && !COUNT.test(value))
    return /*i18n*/ { id: 'execution.risk.notCount', message: '{name}要是不小于 1 的整数', values: { name: info.name } }
  if (info.unit === 'money' && !parseDec(value)!.gt(0))
    return /*i18n*/ { id: 'execution.risk.mustBePositive', message: '{name}要大于 0', values: { name: info.name } }
  if (info.unit === 'percent' && (!parseDec(value)!.gt(0) || parseDec(value)!.gt(100)))
    return /*i18n*/ {
      id: 'execution.risk.badPercent',
      message: '{name}要在 0 到 100 之间（不含 0）',
      values: { name: info.name },
    }
  let lossThreshold: string | null = null
  if (kind === 'consecutiveLosses') {
    lossThreshold = normalize(raw.lossThreshold ?? '0')
    if (lossThreshold === null || parseDec(lossThreshold)!.lt(0))
      return /*i18n*/ { id: 'execution.risk.badLossThreshold', message: '亏损阈值要是不小于 0 的十进制数' }
  } else if (raw.lossThreshold !== undefined && raw.lossThreshold !== null)
    return /*i18n*/ { id: 'execution.risk.noLossThreshold', message: '{name}没有亏损阈值', values: { name: info.name } }
  return { kind, accountId: raw.accountId, value, action, lossThreshold }
}

const without = (list: PendingChange[], key: string) => list.filter((item) => item.key !== key)

/** 取出还没作废的待生效，作废的清掉。 */
export function livePending(data: RiskData, now: number): RiskData {
  const alive = data.pending.filter((item) => item.expiresAt > now)
  return alive.length === data.pending.length ? data : { ...data, pending: alive }
}

/** 这次改动落地会怎样：界面做确认对话框用（不改数据）。 */
export type ChangePreview = {
  /** new 新增 · tighten 收紧 · loosen 放宽 · delete 删除（放宽） · same 没变 */
  change: 'new' | 'tighten' | 'loosen' | 'delete' | 'same'
  immediate: boolean
  before: Limit | null
  after: Limit | null
}

export function previewChange(
  data: RiskData,
  next: Limit | null,
  target: { accountId: string; kind: LimitKind },
): ChangePreview {
  const key = limitKey(target.kind, target.accountId)
  const before = data.limits.find((item) => keyOf(item) === key) ?? null
  if (next === null)
    return { change: before === null ? 'same' : 'delete', immediate: before === null, before, after: null }
  if (before === null) return { change: 'new', immediate: true, before, after: next }
  if (sameLimit(before, next)) return { change: 'same', immediate: true, before, after: next }
  return isLoosening(before, next)
    ? { change: 'loosen', immediate: false, before, after: next }
    : { change: 'tighten', immediate: true, before, after: next }
}

/** 把一条限额放进（或换掉）生效列表；next 为 null 是删除。 */
function applyNow(data: RiskData, key: string, next: Limit | null): RiskData {
  const rest = data.limits.filter((item) => keyOf(item) !== key)
  return { ...data, limits: next === null ? rest : [...rest, next], pending: without(data.pending, key) }
}

export function applyRiskAction(
  input: RiskData,
  action: RiskAction,
  wall: number,
  newId: () => string,
): RiskActionResult {
  const data = livePending(input, wall)
  switch (action.type) {
    case 'limit.set':
    case 'limit.delete': {
      if (action.confirmed !== true)
        return fail('confirm', /*i18n*/ { id: 'execution.risk.needsConfirm', message: '设限额要先确认' })
      const limit = action.type === 'limit.set' ? checkLimit(action.limit) : null
      if (isMessage(limit)) return fail('invalid', limit)
      const target = limit ?? {
        accountId: (action as { accountId: string }).accountId,
        kind: (action as { kind: LimitKind }).kind,
      }
      if (!LIMIT_KINDS.includes(target.kind) || typeof target.accountId !== 'string' || target.accountId === '')
        return fail('invalid', /*i18n*/ { id: 'execution.risk.missingAccountOrKind', message: '缺账户或限额类型' })
      const key = limitKey(target.kind, target.accountId)
      const preview = previewChange(data, limit, target)
      if (preview.change === 'same') {
        // 没变，但如果有待生效的放宽，这次等于把它取消
        return data.pending.some((item) => item.key === key)
          ? {
              ok: true,
              data: { ...data, pending: without(data.pending, key) },
              effect: 'removed',
              message: /*i18n*/ { id: 'execution.risk.pendingCancelled', message: '待生效的放宽已取消' },
            }
          : fail('nochange', /*i18n*/ { id: 'execution.risk.nochange', message: '和现在的限额一样，没有改动' })
      }
      if (preview.immediate)
        return {
          ok: true,
          data: applyNow(data, key, limit),
          effect: 'applied',
          message:
            preview.change === 'new'
              ? /*i18n*/ { id: 'execution.risk.applied', message: '限额已生效' }
              : /*i18n*/ { id: 'execution.risk.tightenApplied', message: '收紧的限额已生效' },
        }
      // 放宽：进待生效，旧限额继续管用；同一条再放宽，旧的待生效作废、冷却重新计时
      const pending: PendingChange = {
        id: `r-${newId()}`,
        key,
        accountId: target.accountId,
        kind: target.kind,
        proposed: limit,
        createdAt: wall,
        ...relaxWindow(wall),
      }
      return {
        ok: true,
        data: { ...data, pending: [...without(data.pending, key), pending] },
        effect: 'pending',
        pending,
        message: /*i18n*/ {
          id: 'execution.risk.cooling',
          message: '放宽要冷却 24 小时：期间旧限额继续管用，到点后再确认一次才生效',
        },
      }
    }
    case 'pending.cancel': {
      const found = data.pending.find((item) => item.id === action.id)
      if (!found)
        return fail(
          'unknown',
          /*i18n*/ { id: 'execution.risk.noPending', message: '没有这条待生效的放宽（也许已经作废）' },
        )
      return {
        ok: true,
        data: { ...data, pending: data.pending.filter((item) => item.id !== action.id) },
        effect: 'removed',
        message: /*i18n*/ { id: 'execution.risk.cancelled', message: '已取消' },
      }
    }
    case 'pending.confirm': {
      const found = input.pending.find((item) => item.id === action.id)
      if (!found)
        return fail('unknown', /*i18n*/ { id: 'execution.risk.noPendingShort', message: '没有这条待生效的放宽' })
      const phase = relaxPhase(found, wall)
      if (phase === 'expired')
        return fail('expired', /*i18n*/ { id: 'execution.risk.relaxVoided', message: '这条放宽已经作废，重新设一次' })
      if (phase === 'cooling')
        return fail('cooldown', /*i18n*/ { id: 'execution.risk.cooldownNotOver', message: '冷却还没到' })
      return {
        ok: true,
        data: applyNow(data, found.key, found.proposed),
        effect: 'applied',
        message: /*i18n*/ { id: 'execution.risk.relaxApplied', message: '放宽已生效' },
      }
    }
    default:
      return fail('invalid', /*i18n*/ { id: 'execution.risk.unknownOp', message: '不认得的操作' })
  }
}
