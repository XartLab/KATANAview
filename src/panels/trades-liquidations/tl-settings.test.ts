// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { Settings } from '../kit/types'
import { tradesLiquidationsSpec } from './spec'
import { flowSettings, sectionShown } from './tl-settings'

const settingsOf = (patch: Settings = {}) => flowSettings(resolveSettings(tradesLiquidationsSpec, patch))

describe('成交与强平的设置（照 OpenMarket 的 T&L Settings）', () => {
  it('默认：两段都显示，成交占 60%，门槛照 OpenMarket，提示音关着，行高 25px', () => {
    const settings = settingsOf()
    expect(settings.sections).toBe('both')
    expect(settings.split).toBe(60)
    expect(settings.tiers).toEqual({ trades: [500, 1_300, 5_000, 50_000], liquidations: [250, 500, 1_000, 10_000] })
    expect(settings.sound).toEqual({ trades: false, liquidations: false })
    expect(settings.appearance.rowHeight).toBe(25)
  })

  it('倍数一起乘两段的门槛；改过的门槛照用', () => {
    expect(settingsOf({ multiplier: 2, tradeTier1: 1_000 }).tiers).toEqual({
      trades: [2_000, 2_600, 10_000, 100_000],
      liquidations: [500, 1_000, 2_000, 20_000],
    })
  })

  it('只看一段；比例夹在 15%–85%', () => {
    expect(sectionShown('trades', 'liquidations')).toBe(false)
    expect(sectionShown('both', 'liquidations')).toBe(true)
    expect(settingsOf({ split: 99 }).split).toBe(85)
  })
})
