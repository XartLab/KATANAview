// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import { tableAppearance, type TableAppearance } from '../kit/table/table-appearance'
import type { Settings } from '../kit/types'
import { LIQUIDATION_TIERS, scaledTiers, TRADE_TIERS, type FlowSection } from './tl-model'

// 成交与强平的设置换成画法参数。两段的显示、分隔条的位置、门槛与倍数、提示音照 OpenMarket 的 T&L Settings；
// 外观照表格面板共用的三组（kit/table-appearance.ts），行高默认 25px（OpenMarket 的普通行高）。

export const SECTIONS = [
  ['both', msg`两段`],
  ['trades', msg({ message: '成交', context: '成交与强平' })],
  ['liquidations', msg`强平`],
] as const
export type SectionsSetting = (typeof SECTIONS)[number][0]

export const DEFAULT_ROW_HEIGHT = 25
/** 上面成交那一段占的比例（百分数），拖分隔条改它。 */
export const DEFAULT_SPLIT = 60
export const MIN_SPLIT = 15
export const MAX_SPLIT = 85

export type FlowSettings = {
  sections: SectionsSetting
  split: number
  tiers: Record<FlowSection, number[]>
  sound: Record<FlowSection, boolean>
  colors: { buy: string; sell: string }
  appearance: TableAppearance
}

const tiersOf = (settings: Settings, prefix: string, defaults: readonly number[]) =>
  defaults.map((value, index) => Number(settings[`${prefix}${index + 1}`] ?? value))

export function flowSettings(settings: Settings): FlowSettings {
  const multiplier = Number(settings.multiplier ?? 1)
  const sections = SECTIONS.find(([id]) => id === settings.sections)?.[0] ?? 'both'
  const split = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, Number(settings.split ?? DEFAULT_SPLIT)))
  return {
    sections,
    split,
    tiers: {
      trades: scaledTiers(tiersOf(settings, 'tradeTier', TRADE_TIERS), multiplier),
      liquidations: scaledTiers(tiersOf(settings, 'liquidationTier', LIQUIDATION_TIERS), multiplier),
    },
    sound: { trades: settings.tradeSound === true, liquidations: settings.liquidationSound === true },
    colors: {
      buy: typeof settings.buyColor === 'string' ? settings.buyColor.trim() : '',
      sell: typeof settings.sellColor === 'string' ? settings.sellColor.trim() : '',
    },
    appearance: tableAppearance(settings),
  }
}

/** 这一段显示不显示。 */
export const sectionShown = (sections: SectionsSetting, section: FlowSection) =>
  sections === 'both' || sections === section
