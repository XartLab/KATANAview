// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import { labelText } from '../kit/label-text'
import { bidAskView } from './bid-ask-settings'
import { bidAskSpec } from './spec'

describe('Bid/Ask Tape 的面板契约与设置', () => {
  it('七列照 ATAS 的顺序；Bid、Ask 是固定列', () => {
    expect(bidAskSpec.columns?.map((column) => labelText(column.label))).toEqual([
      '时间',
      'Bid',
      'Ask',
      'Delta',
      'Bid 成交',
      '价差内',
      'Ask 成交',
    ])
    expect(bidAskSpec.columns?.filter((column) => column.fixed).map((column) => column.id)).toEqual(['bid', 'ask'])
  })

  it('默认：主题色、表格共用的字号行高与数字格式、时间到秒', () => {
    expect(bidAskView(resolveSettings(bidAskSpec, {}), [])).toMatchObject({
      colors: { buy: '', sell: '', between: '', outside: '' },
      background: '',
      altRow: '',
      fontSize: 12,
      rowHeight: 20,
      priceDigits: null,
      size: { abbreviate: true, digits: null },
      milliseconds: false,
    })
  })

  it('改过的四个颜色、毫秒原样带过去；每节都有设置项', () => {
    const view = bidAskView(
      {
        ...resolveSettings(bidAskSpec, {}),
        buyColor: '#0a0',
        sellColor: '#a00',
        betweenColor: '#00a',
        outsideColor: '#fa0',
        milliseconds: true,
      },
      [],
    )
    expect(view).toMatchObject({
      colors: { buy: '#0a0', sell: '#a00', between: '#00a', outside: '#fa0' },
      milliseconds: true,
    })
    for (const [id] of bidAskSpec.tabs) expect(bidAskSpec.fields.some((field) => field.tab === id)).toBe(true)
  })

  it('工具条有冻结与清空，放不下时进菜单', () => {
    expect(bidAskSpec.tools?.map((tool) => tool.id)).toEqual([
      'group',
      'symbol',
      'freeze',
      'clear',
      'templates',
      'settings',
    ])
  })
})
