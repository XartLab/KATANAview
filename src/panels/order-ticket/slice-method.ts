// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { dec, parseDec, twapPlan, type Account, type Side, type SliceMethod } from '@katanaview/ledger'
import type { TopOfBook } from '../kit/order/order-ticket-offset'

import { bboPrice } from './ticket-actions'

export type Iceberg = Extract<SliceMethod, { kind: 'smart_iceberg' }>
export type Trigger = NonNullable<Iceberg['triggerParams']>[number]

// OKX order-algo、ATAS TradingPanel（2026-12-29）。切换策略时不沿用另一种策略的同名参数。
export function newMethod(kind: SliceMethod['kind']): SliceMethod {
  switch (kind) {
    case 'twap':
      return { kind, szLimit: '', pxLimit: '', timeInterval: '', pxSpread: '' }
    case 'smart_iceberg':
      return { kind, szLimit: '', lmtOrderNumber: '', aggressiveness: 'conservative' }
    case 'chase':
      return { kind }
    case 'close_chase':
    case 'pullback':
      return { kind, offsetMode: 'ticks', offset: '' }
  }
}

export function methodNames() {
  return {
    twap: t`时间加权（TWAP）`,
    smart_iceberg: t`冰山`,
    chase: t`追单`,
    pullback: t`回撤单`,
    close_chase: t`追单平仓`,
  } satisfies Record<SliceMethod['kind'], string>
}

export function speeds() {
  return { conservative: t`买一卖一排队`, mid: t`兼顾价格和速度`, radical: t`优先成交` }
}

export function conditions() {
  return { cross_up: t`上穿`, cross_down: t`下穿`, above: t`高于`, below: t`低于`, cross: t`穿越` }
}

export function offsets() {
  return { ticks: t`跳数`, percent: t`百分比`, price: t`价差` }
}

export function slicePrice(method: SliceMethod, side: Side, book: TopOfBook | null, last: string | null) {
  if ('pxLimit' in method && method.pxLimit && parseDec(method.pxLimit)?.gt(0)) return method.pxLimit
  return bboPrice('queue', side, book) ?? last ?? ''
}

// 表单只检查缺项，数量步长、价格和参数范围由网关统一检查。
export function missingSliceField(method: SliceMethod): string | null {
  switch (method.kind) {
    case 'twap':
      if (!method.szLimit) return t`请填写平均每笔数量`
      if (!method.pxLimit) return t`请填写限价`
      if (!method.timeInterval) return t`请填写下单间隔`
      if ('pxVar' in method ? !method.pxVar : !method.pxSpread) return t`请填写浮动比例或价差`
      return null
    case 'smart_iceberg': {
      if (!method.szLimit) return t`请填写每笔最少数量`
      if (!method.lmtOrderNumber) return t`请填写限价单笔数`
      const trigger = method.triggerParams?.[0]
      if (trigger?.triggerStrategy === 'price' && !trigger.triggerPx) return t`请在「更多」中填写触发价`
      if (trigger?.triggerStrategy === 'rsi' && !trigger.thold) return t`请在「更多」中填写 RSI 阈值`
      return null
    }
    case 'chase':
      return method.maxChaseType && !method.maxChaseVal ? t`请在「更多」中填写最大追价幅度` : null
    case 'pullback':
    case 'close_chase':
      return method.offset ? null : t`请填写偏移量`
  }
}

/** 每笔加起来比总数量还大：说清是哪个数填大了。 */
export function oversizeSlice(method: SliceMethod, qty: string): string | null {
  if (method.kind === 'twap' && dec(method.szLimit).gt(qty)) return t`平均每笔数量不能大于总数量 ${qty}`
  if (method.kind === 'smart_iceberg' && dec(method.szLimit).times(method.lmtOrderNumber).gt(qty))
    return t`每笔最少数量乘以笔数不能大于总数量 ${qty}`
  return null
}

/** 原生 TWAP 的每片数量由场所决定，不能把模拟盘口的确切分配冒充委托承诺。 */
export function twapPreview(
  method: SliceMethod | null | undefined,
  qty: string,
  step: string,
  account: Pick<Account, 'source' | 'external'>,
) {
  if (method?.kind !== 'twap') return ''
  if (account.external?.provider === 'okx') return t`OKX 原生执行 · 每笔数量和时间以场所回报为准`
  const plan = twapPlan(qty, method.szLimit, step, method.timeInterval)
  const source = account.source === 'replay' ? t`回放撮合` : t`本机模拟撮合`
  if (!plan) return source
  const { count, size, tail, duration } = plan
  const seconds = duration / 1000
  return t`${source} · 计划 ${count} 片，常规每片 ${size}，末片 ${tail}，共 ${seconds} 秒。上一片未完成，下一片顺延。`
}

export function slicePreview(method: SliceMethod): string[] {
  const name = methodNames()[method.kind]
  switch (method.kind) {
    case 'twap':
      return [
        t`${name} · 每隔 ${method.timeInterval} 秒，平均每笔 ${method.szLimit}`,
        method.pxVar !== undefined ? t`价格浮动比例 ${method.pxVar}` : t`浮动价差 ${method.pxSpread ?? '—'}`,
        t`限价 ${method.pxLimit}`,
      ]
    case 'smart_iceberg': {
      const trigger = method.triggerParams?.[0]
      return [
        t`${name} · 每笔至少 ${method.szLimit}，拆为 ${method.lmtOrderNumber} 笔`,
        speeds()[method.aggressiveness],
        ...(method.pxLimit ? [t`限价 ${method.pxLimit}`] : []),
        trigger?.triggerStrategy === 'price'
          ? t`价格达到 ${trigger.triggerPx ?? '—'} 时开始`
          : trigger?.triggerStrategy === 'rsi'
            ? t`${trigger.timeframe ?? '—'} 的 RSI（14）${trigger.triggerCond ? conditions()[trigger.triggerCond] : ''} ${trigger.thold ?? '—'} 时开始`
            : t`立即开始`,
      ]
    }
    case 'chase':
      return [
        t`追单 · 只挂单，跟随买一或卖一，不能手动改价`,
        method.chaseType === 'ratio' ? t`偏移比例 ${method.chaseVal ?? '0'}` : t`偏移价差 ${method.chaseVal ?? '0'}`,
        ...(method.maxChaseVal
          ? [
              method.maxChaseType === 'ratio'
                ? t`最大追价比例 ${method.maxChaseVal}`
                : t`最大追价距离 ${method.maxChaseVal}`,
            ]
          : []),
      ]
    case 'pullback':
    case 'close_chase':
      return [
        t`${name} · 偏移${offsets()[method.offsetMode]} ${method.offset}`,
        t`由本机服务跟随盘口改价，请保持服务运行。`,
      ]
  }
}
