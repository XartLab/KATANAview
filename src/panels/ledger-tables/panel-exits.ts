// SPDX-License-Identifier: AGPL-3.0-only
import { msg, t } from '@lingui/core/macro'
import type { OrderRequest } from '../../execution/client'
import type { FieldSpec } from '../kit/types'
import { loadExitTemplates } from './exit-templates'
import { priceFrom } from './position-levels'
import { resolveRule } from './auto-rule'

/** 下拉不收空值，不带止盈止损也要有个编号。 */
export const NO_EXITS = 'none'
const simple = () => loadExitTemplates().filter((x) => !x.levels)
export function exitOptions(): readonly (readonly [string, string])[] {
  return [
    [NO_EXITS, t`不带止盈止损`],
    ...simple().map(
      (x) =>
        [
          x.id,
          x.builtIn
            ? x.mode === 'ticks'
              ? t`止盈 ${x.takeProfit} 跳，止损 ${x.stopLoss} 跳`
              : t`止盈 ${x.takeProfit}%，止损 ${x.stopLoss}%`
            : x.name,
        ] as const,
    ),
  ]
}
export const exitField = (tab: string): FieldSpec => ({
  key: 'exitTemplate',
  label: msg`随单止盈止损`,
  tab,
  type: 'enum',
  default: NO_EXITS,
  get options() {
    return exitOptions()
  },
})
export function attachExits(
  request: OrderRequest,
  id: unknown,
  last: number | null,
  tick: string,
): OrderRequest | string {
  if (!id || id === NO_EXITS) return request
  const template = simple().find((x) => x.id === id)
  if (!template) return t`未找到选中的止盈止损模板`
  const ref =
    request.type === 'market' ? last?.toString() : request.type === 'limit' ? request.price : request.stopPrice
  if (!ref) return t`还没有最新价，无法计算止盈止损`
  const at = (leg: 'stopLoss' | 'takeProfit') =>
    priceFrom(leg, template[leg], template.mode, ref, request.side === 'buy', tick)
  const stopLoss = at('stopLoss'),
    takeProfit = at('takeProfit'),
    autoStop = resolveRule(template.autoStop, request.qty, tick)
  if ((template.stopLoss && !stopLoss) || (template.takeProfit && !takeProfit) || (template.autoStop && !autoStop))
    return t`无法换算随单止盈止损`
  return {
    ...request,
    ...(stopLoss ? { stopLoss } : {}),
    ...(takeProfit ? { takeProfit } : {}),
    ...(autoStop ? { autoStop } : {}),
  }
}
