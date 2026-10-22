// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { APP_BUILD, APP_VERSION, CHANGELOG_URL, HELP_URL, NEW_ISSUE_URL, QUICK_START_URL, SOURCE_URL } from './app-info'

describe('产品信息', () => {
  it('版本号就是根 package.json 的 version（构建时注入）', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      version: string
    }
    expect(APP_VERSION).toBe(version)
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('测试里是开发构建', () => {
    expect(APP_BUILD).toBe('开发')
  })

  it('外链都是 https（桌面版只把 https 交给系统浏览器），文档指向仓库里真有的文件', () => {
    for (const url of [SOURCE_URL, QUICK_START_URL, HELP_URL, CHANGELOG_URL, NEW_ISSUE_URL])
      expect(new URL(url).protocol).toBe('https:')
    expect(existsSync(new URL('../../docs/user', import.meta.url))).toBe(true)
    for (const path of ['docs/user/getting-started.md', 'CHANGELOG.md'])
      expect(() => readFileSync(new URL(`../../${path}`, import.meta.url))).not.toThrow()
    expect(QUICK_START_URL.endsWith('docs/user/getting-started.md')).toBe(true)
    expect(HELP_URL.endsWith('/tree/main/docs/user')).toBe(true)
    expect(CHANGELOG_URL.endsWith('CHANGELOG.md')).toBe(true)
  })
})
