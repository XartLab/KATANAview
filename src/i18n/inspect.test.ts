// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'
import { describe, expect, it } from 'vite-plus/test'
import { idLabel, placeholderNames, pseudoMessage, pseudoMessages, renderMessage } from './inspect'

const plural = [['count', 'plural', { one: ['# item'], other: ['# items ', ['who']] }]] as unknown as Messages[string]

describe('检查模式的文字', () => {
  it('显式 id 显示名字本身，哈希 id 加 # 前缀', () => {
    expect(idLabel('study.rsi.title')).toBe('⟦study.rsi.title⟧')
    expect(idLabel('ab12cd')).toBe('⟦#ab12cd⟧')
    expect(idLabel('a_-9Zz')).toBe('⟦#a_-9Zz⟧')
  })

  it('带占位符的保留占位符，复数里嵌套的也找出来；没有占位符的只有 id', () => {
    expect(placeholderNames(['共 ', ['n'], ' 项，', ['m'], '、', ['n']] as unknown as Messages[string])).toEqual([
      'n',
      'm',
    ])
    expect(placeholderNames(plural)).toEqual(['count', 'who'])
    expect(placeholderNames('plain')).toEqual([])
    expect(pseudoMessage('ab12cd', ['共 ', ['count'], ' 项'] as unknown as Messages[string])).toEqual([
      '⟦#ab12cd⟧',
      ' ',
      ['count'],
    ])
    expect(pseudoMessage('study.rsi.title', ['RSI'])).toEqual(['⟦study.rsi.title⟧'])
  })

  it('整份目录逐条映射，id 不丢', () => {
    const out = pseudoMessages({ 'a.b': ['x'], ab12cd: ['y', ['n']] } as unknown as Messages)
    expect(Object.keys(out).sort()).toEqual(['a.b', 'ab12cd'])
  })

  it('译文还原成文本：占位符写成 {名字}，复数写成 ICU', () => {
    expect(renderMessage(['共 ', ['n'], ' 项'] as unknown as Messages[string])).toBe('共 {n} 项')
    expect(renderMessage(plural)).toBe('{count, plural, one {# item} other {# items {who}}}')
    expect(renderMessage('literal')).toBe('literal')
  })
})
