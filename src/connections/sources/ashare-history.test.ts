// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { ashareLine, parseAshareHistory } from './ashare-history'

beforeAll(() => activateLocale('zh-CN'))

const why = { id: 'test.none', message: '腾讯连不上' }
const line = (over: object) =>
  ashareLine(
    parseAshareHistory({
      state: 'ok',
      latest: '2026-12-29',
      expected: '2026-12-29',
      missing: 0,
      lastError: null,
      ...over,
    })!,
  )

describe('「A 股数据」一行的状态', () => {
  it('齐全、只差历史、还没有最新一天，三种写法不同', () => {
    expect(line({})).toEqual({ text: '更新到 12-29', warn: false, note: null })
    expect(line({ state: 'filling', missing: 40 })).toEqual({
      text: '更新到 12-29',
      warn: false,
      note: '正在补历史日 K，还差 40 天',
    })
    expect(line({ state: 'filling', latest: '2026-12-26', missing: 2 }).text).toBe('正在补')
  })
  it('停住：最新一天已有不写「停在」；没有才写停在哪天；湖打不开只写原因、不写天数', () => {
    expect(line({ state: 'down', missing: 9, lastError: why })).toEqual({
      text: '更新到 12-29',
      warn: false,
      note: '历史日 K 暂时补不上：腾讯连不上',
    })
    expect(line({ state: 'down', latest: '2026-12-26', lastError: why })).toEqual({
      text: '停在 12-26',
      warn: true,
      note: '腾讯连不上',
    })
    expect(line({ state: 'down', latest: null, missing: 260, lastError: why })).toEqual({
      text: '取不到',
      warn: true,
      note: '腾讯连不上',
    })
  })
  it('认不出的回答当没有', () => {
    expect(parseAshareHistory({ state: 'odd' })).toBeNull()
    expect(parseAshareHistory({ error: 'forbidden' })).toBeNull()
  })
})
