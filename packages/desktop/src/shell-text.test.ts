// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import { loadVaultInit } from './master-key.ts'
import { SHELL_ENGLISH, shellLanguage, shellText } from './shell-text.ts'

const EN_PO = new URL('../../../src/i18n/locales/en.po', import.meta.url)

describe('主进程弹窗的文字', () => {
  it('系统语言是中文用中文，其余用英文', () => {
    expect(['zh-CN', 'zh', 'zh-TW', 'zh-Hant-TW'].map(shellLanguage)).toEqual(['zh-CN', 'zh-CN', 'zh-CN', 'zh-CN'])
    expect(['en-US', 'en', 'de', 'ja', 'zhx', ''].map(shellLanguage)).toEqual(Array(6).fill('en'))
  })

  it('语言是 en 时选英文并填上占位符，是 zh-CN 时用中文源文', () => {
    const message = {
      id: 'desktop.service.crashed.exited',
      message: 'KATANA 本机服务意外退出了（退出码 {code}）。',
      values: { code: 3 },
    }
    expect(shellText(message, 'en')).toBe('The KATANA local service exited unexpectedly (exit code 3).')
    expect(shellText(message, 'zh-CN')).toBe('KATANA 本机服务意外退出了（退出码 3）。')
  })

  it('没有英文条目就退回中文源文', () => {
    expect(shellText({ id: 'desktop.nope', message: '源文' }, 'en')).toBe('源文')
  })

  it('这张英文表与 en.po 里 desktop.* 的条目逐条一致', () => {
    const po = readFileSync(EN_PO, 'utf8')
    const catalog = Object.fromEntries(
      [...po.matchAll(/^msgid "(desktop\.[^"]+)"\nmsgstr "((?:[^"\\]|\\.)*)"/gm)].map((m) => [m[1], m[2]]),
    )
    expect(catalog).toEqual(SHELL_ENGLISH)
  })

  it('保险箱用不了的原因是带 desktop. 前缀 id 的消息描述符', () => {
    const result = loadVaultInit({
      directory: '/nonexistent',
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: () => Buffer.alloc(0),
        decryptString: () => '',
      },
      platform: 'win32',
    })
    expect(result).toEqual({
      unavailable: expect.objectContaining({ id: 'desktop.vault.keychainUnavailable' }) as unknown,
    })
    expect(SHELL_ENGLISH['desktop.vault.keychainUnavailable']).toMatch(/^The system keychain is unavailable/)
  })
})
