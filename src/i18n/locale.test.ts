// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decodeLanguage, resolveLocale } from './locale'

describe('界面语言', () => {
  it('跟随系统：取浏览器语言列表里第一个认得的，一个都不认得用中文', () => {
    expect(resolveLocale('system', ['en-US', 'zh-CN'])).toBe('en')
    expect(resolveLocale('system', ['fr-FR', 'zh-TW', 'en'])).toBe('zh-CN')
    expect(resolveLocale('system', ['fr-FR', 'de'])).toBe('zh-CN')
    expect(resolveLocale('system', [])).toBe('zh-CN')
  })

  it('固定了语言就不看系统', () => {
    expect(resolveLocale('en', ['zh-CN'])).toBe('en')
    expect(resolveLocale('zh-CN', ['en-US'])).toBe('zh-CN')
  })

  it('存档里写法不合格的值回到跟随系统；写法合格的留着（用户可以加语言）', () => {
    expect(decodeLanguage('en')).toBe('en')
    expect(decodeLanguage('ja')).toBe('ja')
    expect(decodeLanguage('pt-BR')).toBe('pt-BR')
    expect(decodeLanguage('not a tag')).toBe('system')
    expect(decodeLanguage(3)).toBe('system')
    expect(decodeLanguage(undefined)).toBe('system')
  })

  it('语言清单里加了新语言：系统语言先找标签全同的，再找主语言相同的；固定的语言清单里没有就回中文', () => {
    const available = ['zh-CN', 'en', 'zh-TW', 'ja']
    expect(resolveLocale('system', ['zh-TW'], available)).toBe('zh-TW')
    expect(resolveLocale('system', ['ja-JP'], available)).toBe('ja')
    expect(resolveLocale('system', ['zh-HK'], ['zh-CN', 'en'])).toBe('zh-CN')
    expect(resolveLocale('ja', ['en'], available)).toBe('ja')
    expect(resolveLocale('ja', ['en'], ['zh-CN', 'en'])).toBe('zh-CN')
  })
})
