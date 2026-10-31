// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_OVERRIDE_LENGTH,
  MAX_OVERRIDES_PER_LOCALE,
  decodeTranslationOverrides,
  sameOverrides,
  setOverride,
  setOverrides,
} from './overrides'

describe('用户改过的译文（偏好）', () => {
  it('存档里读出来的只留合格的', () => {
    expect(
      decodeTranslationOverrides({
        en: { 你好: 'Hi', 空: '', 数: 3 },
        'bad tag': { a: 'b' },
        ja: [],
        fr: { x: 'y' },
      }),
    ).toEqual({ en: { 你好: 'Hi' }, fr: { x: 'y' } })
    expect(decodeTranslationOverrides(null)).toEqual({})
    expect(decodeTranslationOverrides([])).toEqual({})
    // JSON.parse 会造出名叫 __proto__ 的自有键
    const evil = decodeTranslationOverrides(JSON.parse('{"en":{"__proto__":"x","ok":"y"}}'))
    expect(Object.keys(evil.en ?? {})).toEqual(['ok'])
  })

  it('改一条、删一条（删空了语言也去掉）、没变化返回原对象', () => {
    const one = setOverride({}, 'en', '你好', 'Hi')
    expect(one).toEqual({ en: { 你好: 'Hi' } })
    expect(setOverride(one, 'en', '你好', 'Hi')).toBe(one)
    expect(setOverride(one, 'en', '再见', null)).toBe(one)
    expect(setOverride(one, 'en', '你好', 'Yo')).toEqual({ en: { 你好: 'Yo' } })
    expect(setOverride(one, 'en', '你好', null)).toEqual({})
    expect(setOverride(one, 'bad tag', 'a', 'b')).toBe(one)
  })

  it('每种语言有条数上限，超了的新条目不收，已有的还能改', () => {
    let overrides = {}
    for (let index = 0; index < MAX_OVERRIDES_PER_LOCALE; index += 1)
      overrides = setOverride(overrides, 'en', `id${index}`, 'x')
    expect(setOverride(overrides, 'en', 'extra', 'x')).toBe(overrides)
    expect(setOverride(overrides, 'en', 'id0', 'changed')).not.toBe(overrides)
  })

  it('比内容，不比对象', () => {
    expect(sameOverrides({ a: 'x' }, { a: 'x' })).toBe(true)
    expect(sameOverrides({ a: 'x' }, { a: 'y' })).toBe(false)
    expect(sameOverrides(undefined, {})).toBe(true)
    expect(sameOverrides({ a: 'x' }, undefined)).toBe(false)
  })
})

describe('一批改动', () => {
  it('一次改完：加、改、删；超出上限的新条目不收并计数，先删后加', () => {
    const start = setOverride({}, 'en', 'a', 'A')
    const result = setOverrides(start, 'en', { a: null, b: 'B', c: 'C' })
    expect(result).toEqual({ overrides: { en: { b: 'B', c: 'C' } }, rejected: 0, tooLong: 0 })
    const many = Object.fromEntries(Array.from({ length: MAX_OVERRIDES_PER_LOCALE + 3 }, (_, i) => [`k${i}`, 'v']))
    const capped = setOverrides({}, 'en', many)
    expect(Object.keys(capped.overrides.en ?? {})).toHaveLength(MAX_OVERRIDES_PER_LOCALE)
    expect(capped.rejected).toBe(3)
  })

  it('单条超长的不收，单独计数，不算成超出条数上限', () => {
    const result = setOverrides({}, 'en', { a: 'x'.repeat(MAX_OVERRIDE_LENGTH + 1), b: 'ok' })
    expect(result).toEqual({ overrides: { en: { b: 'ok' } }, rejected: 0, tooLong: 1 })
  })
})
