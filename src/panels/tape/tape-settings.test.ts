// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import { tapeSpec } from './spec'
import { tapeView } from './tape-settings'

describe('磁带设置 → 显示参数', () => {
  const defaults = resolveSettings(tapeSpec, {})

  it('默认：主题色、12px 字、20px 行、价格精度跟品种、数量自动缩写、时间到秒', () => {
    const view = tapeView(defaults, [])
    expect(view).toMatchObject({
      colors: { buy: '', sell: '' },
      background: '',
      altRow: '',
      headerBackground: '',
      headerText: '',
      fontSize: 12,
      rowHeight: 20,
      priceDigits: null,
      size: { abbreviate: true, digits: null },
      milliseconds: false,
      side: 'all',
      minNotional: 0,
      units: 'usd',
    })
  })

  it('改过的颜色、小数位、毫秒原样带过去', () => {
    const view = tapeView(
      {
        ...defaults,
        buyColor: '#00aaff',
        altBackground: '#1a1a1a',
        priceDigits: '0',
        sizeDigits: '2',
        abbreviate: false,
        milliseconds: true,
      },
      [],
    )
    expect(view).toMatchObject({
      colors: { buy: '#00aaff', sell: '' },
      altRow: '#1a1a1a',
      priceDigits: 0,
      size: { abbreviate: false, digits: 2 },
      milliseconds: true,
    })
  })

  it('外观在前、筛选在后、速率与强弱最后，每节都有设置项', () => {
    expect(tapeSpec.tabs.map(([id]) => id)).toEqual(['colors', 'text', 'numbers', 'filters', 'indicators'])
    for (const [id] of tapeSpec.tabs) expect(tapeSpec.fields.some((field) => field.tab === id)).toBe(true)
  })

  it('第二批：价差内外与单笔高亮的颜色、成交前的买一卖一、累计成交与它的量范围、单笔高亮、Level 1 过滤', () => {
    expect(tapeView(defaults, [])).toMatchObject({
      colors: { between: '', outside: '', separated: '' },
      previousLevel1: false,
      cumulative: false,
      cumulativeMin: 0,
      cumulativeMax: 0,
      separatedMin: 0,
      separatedMax: 0,
      level1BidMin: 0,
      level1AskMin: 0,
      showBest: true,
      speedThreshold: 5,
    })
    expect(
      tapeView(
        {
          ...defaults,
          betweenColor: '#00f',
          previousLevel1: true,
          cumulative: true,
          cumulativeMin: 2,
          separatedMax: 9,
          level1BidMin: 3,
          level1AskMin: 4,
          showBest: false,
          speedThreshold: 8,
        },
        [],
      ),
    ).toMatchObject({
      colors: { between: '#00f' },
      previousLevel1: true,
      cumulative: true,
      cumulativeMin: 2,
      separatedMax: 9,
      level1BidMin: 3,
      level1AskMin: 4,
      showBest: false,
      speedThreshold: 8,
    })
  })

  it('ATAS 的五列默认不显示，在列设置里打开；冻结与清空在工具条上', () => {
    expect(tapeSpec.columns?.filter((column) => column.visible === false).map((column) => column.id)).toEqual([
      'tick',
      'bids',
      'asks',
      'sizes',
      'avg',
    ])
    expect(tapeSpec.tools?.map((tool) => tool.id).slice(0, 4)).toEqual(['group', 'symbol', 'freeze', 'clear'])
  })

  it('速率窗口与强弱半衰期按秒设、换成毫秒；强弱默认显示', () => {
    expect(tapeView(defaults, [])).toMatchObject({
      speedWindowMs: 10_000,
      strengthHalfLifeMs: 10_000,
      showStrength: true,
    })
    expect(tapeView({ ...defaults, speedWindow: 3, strengthWindow: 30, showStrength: false }, [])).toMatchObject({
      speedWindowMs: 3_000,
      strengthHalfLifeMs: 30_000,
      showStrength: false,
    })
  })

  it('提醒存成图层：一条一页，开关与删除的说法是提醒的', () => {
    expect(tapeSpec.layerName?.({ id: 'l-1', ref: 'alert', hidden: false })).toBe('提醒')
    expect(tapeSpec.layerCopy).toEqual({ show: '启用这条提醒', remove: '删掉这条提醒' })
    expect(tapeSpec.layerInputs?.({ id: 'l', ref: 'alert', hidden: false })).not.toBeTypeOf('string')
    expect(tapeSpec.layerInputs?.({ id: 'l', ref: 'rsi', hidden: false })).toBeTypeOf('string')
    expect(tapeSpec.indicatorLayers).toBeUndefined()
  })
})
