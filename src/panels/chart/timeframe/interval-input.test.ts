// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import { editIntervalText, MAX_BARE_MINUTES, parseIntervalInput, typingRoute } from './interval-input'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 「改周期」小框的文法（#225 PR 4）：数字是分钟，后缀 s m h d w 加大写 M（月）；解析后走规范写法。

const id = (text: string) => {
  const parsed = parseIntervalInput(text)
  return parsed.ok ? parsed.id : `✗ ${parsed.reason}`
}

describe('合法的写法', () => {
  it.each([
    ['7', 'M7'],
    ['45s', 'S45'],
    ['3h', 'H3'],
    ['3H', 'H3'],
    ['2w', 'W2'],
    ['2W', 'W2'],
    ['6M', 'MN6'],
    ['90', 'M90'],
    ['60', 'H1'],
    ['1440', 'D'],
    ['5d', 'D5'],
    ['5D', 'D5'],
    ['6m', 'M6'],
    ['45S', 'S45'],
  ])('%s → %s', (text, expected) => expect(id(text)).toBe(expected))

  it('规范写法：60 秒是 1 分钟，60 分钟是 1 小时，24 小时是 1 日，7 日是 1 周，12 个月是 1 年', () => {
    expect(id('60s')).toBe('M1')
    expect(id('60m')).toBe('H1')
    expect(id('24h')).toBe('D')
    expect(id('7d')).toBe('W')
    expect(id('12M')).toBe('Y')
    expect(id('1d')).toBe('D')
    expect(id('1w')).toBe('W')
    expect(id('1M')).toBe('MN')
  })

  it('各单位的上限那一档都收：59 秒、23 小时、365 日、52 周、120 月；前后的空白和数字与单位间的空格不碍事', () => {
    for (const text of ['59s', '23h', '365d', '52w', '120M']) expect(parseIntervalInput(text).ok, text).toBe(true)
    expect(id(' 45 s ')).toBe('S45')
    expect(id('007')).toBe('M7')
  })

  it('给人看的名字', () => {
    expect(parseIntervalInput('7')).toEqual({ ok: true, id: 'M7', label: '7 分钟' })
    expect(parseIntervalInput('1440')).toEqual({ ok: true, id: 'D', label: '1 日' })
    expect(parseIntervalInput('6M')).toEqual({ ok: true, id: 'MN6', label: '6 月' })
  })
})

describe('不合法的写法给原因', () => {
  it.each([
    ['', '先输入周期'],
    ['   ', '先输入周期'],
    ['0', '周期要大于 0'],
    ['0h', '周期要大于 0'],
    ['1441', '不带单位的数字是分钟，最大 1440'],
    ['7x', '不认识的单位 x'],
    ['7mm', '不认识的单位 mm'],
    ['7constructor', '不认识的单位 constructor'],
    ['h', '只能写数字加一个单位'],
    ['abc', '只能写数字加一个单位'],
    ['1.5', '只能写数字加一个单位'],
    ['3 4', '只能写数字加一个单位'],
    ['301s', '秒最大 299'],
    ['1500m', '分钟最大 1440'],
    ['25h', '小时最大 23'],
    ['366d', '日最大 365'],
    ['53w', '周最大 52'],
    ['121M', '月最大 120'],
    ['99999999999999999999', '数字太大'],
  ])('“%s” → %s', (text, reason) => {
    const parsed = parseIntervalInput(text)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.reason).toContain(reason)
  })

  it('不带单位最大 1440，1441 不行', () => {
    expect(MAX_BARE_MINUTES).toBe(1440)
    expect(parseIntervalInput('1440').ok).toBe(true)
    expect(parseIntervalInput('1441').ok).toBe(false)
  })

  it('月必须大写 M：小写 m 是分钟，不是月', () => {
    expect(id('6m')).toBe('M6')
    expect(id('6M')).toBe('MN6')
  })
})

describe('框还没拿到焦点时到的键', () => {
  it('数字、字母接在后面，Backspace 去掉最后一个，别的键不管', () => {
    expect(editIntervalText('4', '5')).toBe('45')
    expect(editIntervalText('45', 's')).toBe('45s')
    expect(editIntervalText('45s', 'Backspace')).toBe('45')
    expect(editIntervalText('', 'Backspace')).toBe('')
    expect(editIntervalText('45', 'ArrowLeft')).toBeNull()
    expect(editIntervalText('45', 'Tab')).toBeNull()
    expect(editIntervalText('45', ',')).toBeNull()
  })
})

// 图上敲的数字什么时候不再是周期而是股票代码（A 股代码 6 位，000、002、300、600 开头）。
describe('敲的数字转成品种搜索', () => {
  it.each([
    ['1', 'interval'],
    ['15', 'interval'],
    ['120', 'interval'],
    ['1440', 'interval'],
    ['9999', 'search'],
    ['1441', 'search'],
    ['0', 'search'],
    ['00', 'search'],
    ['002', 'search'],
    ['0021', 'search'],
    ['00210', 'search'],
    ['00210', 'search'],
    ['12345', 'search'],
    ['600519', 'search'],
    ['', 'interval'],
    ['45s', 'interval'],
    ['3h', 'interval'],
    ['9999s', 'interval'],
  ] as const)('“%s” → %s', (text, route) => expect(typingRoute(text)).toBe(route))
})
