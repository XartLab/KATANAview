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

  it('存档里不认识的值回到跟随系统', () => {
    expect(decodeLanguage('en')).toBe('en')
    expect(decodeLanguage('fr')).toBe('system')
    expect(decodeLanguage(undefined)).toBe('system')
  })
})
