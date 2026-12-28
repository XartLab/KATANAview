// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../../panels/kit/config'
import type { PanelInstance } from '../../panels/kit/types'
import { changedCount, dayKey, decodeCloseMute, muteFor, panelHasChanges, shouldConfirmClose } from './close-confirm'

const chart = (change: Partial<PanelInstance> = {}): PanelInstance => ({
  id: 'w1',
  kind: 'chart',
  symbol: 'BTCUSDT.BINANCE',
  group: 'A',
  config: emptyConfig(),
  ...change,
})

// 本机时间 2026-10-26 15:00 与第二天 09:00（new Date(年, 月, 日, 时) 按本机时区，跟 dayKey 同一个口径）。
const TODAY = new Date(2026, 9, 26, 15).getTime()
const TOMORROW = new Date(2026, 9, 27, 9).getTime()

describe('面板有没有改动', () => {
  it('新开的图表（只选了品种）没有改动', () => {
    expect(panelHasChanges(chart())).toBe(false)
  })

  it('加了指标就算改过', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l-1', ref: 'ema', hidden: false }] }
    expect(panelHasChanges(chart({ config }))).toBe(true)
  })

  it('改了设置、画了图算改过；设置写回默认值、画图删光不算', () => {
    expect(panelHasChanges(chart({ config: { ...emptyConfig(), settings: { gridStyle: 'dashed' } } }))).toBe(true)
    expect(panelHasChanges(chart({ drawings: { 'BTCUSDT.BINANCE': [{ id: 'd1' } as never] } }))).toBe(true)
    expect(panelHasChanges(chart({ config: { ...emptyConfig(), settings: { gridStyle: 'solid' } } }))).toBe(false)
    expect(panelHasChanges(chart({ drawings: { 'BTCUSDT.BINANCE': [] } }))).toBe(false)
  })

  it('一批面板里数出改过的几个', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l-1', ref: 'ema', hidden: false }] }
    expect(changedCount([chart(), chart({ config }), chart({ config })])).toBe(2)
  })
})

describe('要不要问', () => {
  it('默认每次都问', () => {
    expect(shouldConfirmClose(null, TODAY)).toBe(true)
  })

  it('不再询问以后一直不问', () => {
    expect(shouldConfirmClose(muteFor('forever', TODAY), TODAY)).toBe(false)
    expect(shouldConfirmClose(muteFor('forever', TODAY), TOMORROW)).toBe(false)
  })

  it('今天不再问：当天不问，第二天照常问', () => {
    const mute = muteFor('today', TODAY)
    expect(mute).toBe(dayKey(TODAY))
    expect(shouldConfirmClose(mute, new Date(2026, 9, 26, 23, 59).getTime())).toBe(false)
    expect(shouldConfirmClose(mute, TOMORROW)).toBe(true)
  })

  it('存档里认不出的值当作每次都问', () => {
    expect(decodeCloseMute(undefined)).toBe(null)
    expect(decodeCloseMute('someday')).toBe(null)
    expect(decodeCloseMute(42)).toBe(null)
    expect(decodeCloseMute('forever')).toBe('forever')
    expect(decodeCloseMute('2026-10-26')).toBe('2026-10-26')
  })
})
