// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { textOf } from '../../../i18n/text'
import { emptyConfig } from '../../kit/config'
import { settingsObjects } from '../../kit/settings/settings-model'
import { chartSpec } from '../spec'
import {
  indicatorBackground,
  INDICATOR_BG_OPACITY,
  instrumentDescription,
  legendItems,
  legendTitle,
  statusLineFields,
  TITLE_MODES,
} from './status-line'

describe('设置 › 状态栏', () => {
  it('什么也没设时图例跟加这些设置之前一样：全都显示，只有最后一天变化值、开市状态、指标背景默认不显示', () => {
    expect(legendItems({})).toEqual({
      logo: true,
      title: 'ticker',
      marketStatus: false,
      ohlc: true,
      barChange: true,
      dayChange: false,
      volume: true,
      tradeButtons: true,
      indicatorTitle: true,
      indicatorArgs: true,
      indicatorValues: true,
      indicatorBg: null,
    })
  })

  it('字段的默认值就是映射的默认值；字段都在「状态栏」页上，图表的设置里也有', () => {
    const defaults = Object.fromEntries(statusLineFields.map((field) => [field.key, field.default]))
    expect(legendItems(defaults)).toEqual(legendItems({}))
    expect(statusLineFields.every((field) => field.tab === 'statusLine')).toBe(true)
    for (const field of statusLineFields) expect(chartSpec.fields.some((item) => item.key === field.key)).toBe(true)
    expect(chartSpec.tabs.map(([id]) => id)).toContain('statusLine')
  })

  it('每一项照设置走；认不得的标题回到代码', () => {
    expect(
      legendItems({
        legendLogo: false,
        legendTitle: 'both',
        legendMarketStatus: true,
        legendOhlc: false,
        legendBarChange: false,
        legendDayChange: true,
        legendVolume: false,
        legendTradeButtons: false,
        legendIndicatorTitle: false,
        legendIndicatorArgs: false,
        legendIndicatorValues: false,
        legendIndicatorBg: true,
        legendIndicatorBgOpacity: 30,
      }),
    ).toEqual({
      logo: false,
      title: 'both',
      marketStatus: true,
      ohlc: false,
      barChange: false,
      dayChange: true,
      volume: false,
      tradeButtons: false,
      indicatorTitle: false,
      indicatorArgs: false,
      indicatorValues: false,
      indicatorBg: 0.3,
    })
    expect(legendItems({ legendTitle: 'name' }).title).toBe('ticker')
  })

  it('「比昨天收盘的涨跌」改叫「最后一天变化值」（照 TradingView），键不变', () => {
    const field = statusLineFields.find((item) => item.key === 'legendDayChange')
    expect(textOf(field?.label ?? '')).toBe('最后一天变化值')
  })

  it('指标背景：开了才有；不透明度默认 50、夹在 0–100 里；没填、写错回到默认', () => {
    expect(legendItems({ legendIndicatorBg: true }).indicatorBg).toBe(INDICATOR_BG_OPACITY.default / 100)
    expect(INDICATOR_BG_OPACITY).toEqual({ min: 0, max: 100, default: 50 })
    expect(legendItems({ legendIndicatorBg: true, legendIndicatorBgOpacity: 250 }).indicatorBg).toBe(1)
    expect(legendItems({ legendIndicatorBg: true, legendIndicatorBgOpacity: -5 }).indicatorBg).toBe(0)
    expect(legendItems({ legendIndicatorBg: true, legendIndicatorBgOpacity: 'x' }).indicatorBg).toBe(0.5)
    expect(legendItems({ legendIndicatorBg: false, legendIndicatorBgOpacity: 80 }).indicatorBg).toBeNull()
  })

  it('指标背景的底色：图表底色（画布设置的背景，留空用主题底色）压上不透明度', () => {
    expect(indicatorBackground({}, null)).toBeUndefined()
    expect(indicatorBackground({}, 0.5)).toBe('color-mix(in srgb, var(--kc-surface) 50%, transparent)')
    expect(indicatorBackground({ background: '#102030' }, 0.3)).toBe('color-mix(in srgb, #102030 30%, transparent)')
  })

  it('标题三选一：代码、描述（交易对加品种类型）、代码加描述；没有品种目录时退回代码', () => {
    const btc = { base: 'BTC', quote: 'USDT', product: 'perp' } as const
    expect(instrumentDescription(btc)).toBe('BTC / USDT 永续')
    expect(instrumentDescription({ ...btc, product: 'spot' })).toBe('BTC / USDT 现货')
    expect(instrumentDescription(null)).toBeNull()
    expect(legendTitle('ticker', 'BTCUSDT.P', btc)).toBe('BTCUSDT.P')
    expect(legendTitle('description', 'BTCUSDT.P', btc)).toBe('BTC / USDT 永续')
    expect(legendTitle('both', 'BTCUSDT.P', btc)).toBe('BTCUSDT.P · BTC / USDT 永续')
    expect(legendTitle('description', 'BTCUSDT.P', null)).toBe('BTCUSDT.P')
    expect(TITLE_MODES.map(([id]) => id)).toEqual(['ticker', 'description', 'both'])
  })

  it('A 股的图例标题写「名字 代码」（默认的只写代码那一档也是），别的市场不变', () => {
    const stock = { base: '002101', quote: 'CNY', product: 'spot', venue: 'XSHE', name: '广东鸿图' } as const
    expect(legendTitle('ticker', '002101', stock)).toBe('广东鸿图 002101')
    expect(legendTitle('both', '002101', stock)).toBe('广东鸿图 002101')
    expect(legendTitle('description', '002101', stock)).toBe('广东鸿图')
    // 没有简称（指数、目录没带）：照旧只有代码。
    expect(legendTitle('ticker', '000001', { ...stock, name: undefined })).toBe('000001')
    // 港股有名字也不改。
    expect(legendTitle('ticker', '00700', { ...stock, venue: 'XHKG', name: '腾讯控股' })).toBe('00700')
  })

  it('设置窗里有「状态栏」一页，每一项都在（页名、分组、项的名字）', () => {
    const page = settingsObjects(chartSpec, emptyConfig(), () => '')[0]
    const section = page.tabs.find((item) => item.id === 'statusLine')
    expect(section?.name).toBe('状态栏')
    expect(section?.groups.flatMap((group) => group.fields).map((field) => field.key)).toEqual(
      statusLineFields.map((field) => field.key),
    )
  })
})
