// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tableAppearance, tableColorFields, tableNumberFields, tableTextFields, tableStyle } from './table-appearance'
import type { Settings } from '../types'

const defaults: Settings = Object.fromEntries(
  [...tableColorFields, ...tableTextFields, ...tableNumberFields].map((field) => [field.key, field.default]),
)

describe('表格面板共用的外观设置', () => {
  it('默认：主题色、12px 字、20px 行、价格精度跟品种、数量自动缩写', () => {
    expect(tableAppearance(defaults)).toEqual({
      background: '',
      altRow: '',
      headerBackground: '',
      headerText: '',
      fontSize: 12,
      rowHeight: 20,
      priceDigits: null,
      size: { abbreviate: true, digits: null },
    })
  })

  it('改过的颜色与小数位原样带过去', () => {
    expect(
      tableAppearance({
        ...defaults,
        altBackground: ' #1a1a1a ',
        priceDigits: '0',
        sizeDigits: '2',
        abbreviate: false,
      }),
    ).toMatchObject({ altRow: '#1a1a1a', priceDigits: 0, size: { abbreviate: false, digits: 2 } })
  })

  it('行高至少比字号高 4px', () => {
    expect(tableAppearance({ ...defaults, fontSize: 20, rowHeight: 14 }).rowHeight).toBe(24)
    expect(tableAppearance({ ...defaults, fontSize: 10, rowHeight: 30 }).rowHeight).toBe(30)
  })

  it('底色与表头颜色走 CSS 变量；留空不设，回到主题色', () => {
    expect(tableStyle(tableAppearance(defaults))).toEqual({
      '--table-bg': undefined,
      '--table-head-bg': undefined,
      '--table-head-fg': undefined,
    })
    expect(tableStyle(tableAppearance({ ...defaults, background: '#000', headerText: '#fff' }))).toMatchObject({
      '--table-bg': '#000',
      '--table-head-fg': '#fff',
    })
  })
})
