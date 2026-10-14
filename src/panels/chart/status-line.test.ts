import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../kit/config'
import { settingsPages } from '../kit/settings-model'
import { chartSpec } from './spec'
import { instrumentDescription, legendItems, legendTitle, statusLineFields, TITLE_MODES } from './status-line'

describe('设置 › 状态栏', () => {
  it('什么也没设时图例跟加这些设置之前一样：全都显示，只有比昨天收盘的涨跌默认不显示', () => {
    expect(legendItems({})).toEqual({
      logo: true,
      title: 'ticker',
      ohlc: true,
      barChange: true,
      dayChange: false,
      volume: true,
      indicatorTitle: true,
      indicatorArgs: true,
      indicatorValues: true,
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
        legendOhlc: false,
        legendBarChange: false,
        legendDayChange: true,
        legendVolume: false,
        legendIndicatorTitle: false,
        legendIndicatorArgs: false,
        legendIndicatorValues: false,
      }),
    ).toEqual({
      logo: false,
      title: 'both',
      ohlc: false,
      barChange: false,
      dayChange: true,
      volume: false,
      indicatorTitle: false,
      indicatorArgs: false,
      indicatorValues: false,
    })
    expect(legendItems({ legendTitle: 'name' }).title).toBe('ticker')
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

  it('设置窗里有「状态栏」一页，每一项都在（页名、分组、项的名字）', () => {
    const page = settingsPages(chartSpec, emptyConfig(), () => '')[0]
    const section = page.sections.find((item) => item.id === 'statusLine')
    expect(section?.name).toBe('状态栏')
    expect(section?.fields.map((field) => field.key)).toEqual(statusLineFields.map((field) => field.key))
  })
})
