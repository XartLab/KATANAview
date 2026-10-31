// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { APP_BUILD, APP_VERSION, CHANGELOG_URL, NEW_ISSUE_URL, SOURCE_URL } from './app-info'

describe('产品信息', () => {
  it('版本号就是根 package.json 的 version（构建时注入）', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version: string
    }
    expect(APP_VERSION).toBe(version)
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('测试里是开发构建', () => {
    expect(i18n._(APP_BUILD)).toBe('开发')
  })

  it('外链都是 https（桌面版只把 https 交给系统浏览器），更新记录指向仓库里真有的文件；帮助文档不在外链里（#1462）', () => {
    for (const url of [SOURCE_URL, CHANGELOG_URL, NEW_ISSUE_URL]) expect(new URL(url).protocol).toBe('https:')
    expect(() => readFileSync(new URL('../../CHANGELOG.md', import.meta.url))).not.toThrow()
    expect(CHANGELOG_URL.endsWith('CHANGELOG.md')).toBe(true)
  })
})
