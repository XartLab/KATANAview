// SPDX-License-Identifier: AGPL-3.0-only
// 主进程自己弹的对话框的文字（#1543，父票 #1522）。主进程是打成 CommonJS 的独立文件，拿不到界面的 Lingui 目录，
// 也没有现成的 IPC 把界面语言送过来（频道只有服务地址与其变更），而且「服务意外退出」「没能启动」这两处弹窗时往往一个窗口都没有，
// 所以不等界面：按系统界面语言（app.getLocale()）在中文与英文里二选一。中文是描述符里的源文，英文在下面的表里；
// 同样的英文也在 src/i18n/locales/en.po 里（抽取要求每条都有英文），shell-text.test.ts 逐条核对两处一致。
// 描述符的形状与写法见 docs/contributing/i18n.md「包里的文案」。

import type { Message } from '@katanaview/service/protocol'

export type ShellLanguage = 'zh-CN' | 'en'

/** 系统语言是中文（zh、zh-CN、zh-Hant-TW…）就用中文，其余一律英文，与界面的内置语言一致。 */
export const shellLanguage = (locale: string): ShellLanguage => (/^zh(?![a-z])/i.test(locale) ? 'zh-CN' : 'en')

/** 英文原文，按 id；占位符同中文。 */
export const SHELL_ENGLISH: Readonly<Record<string, string>> = {
  'desktop.service.crashed.title': 'KATANA local service stopped',
  'desktop.service.crashed.exited': 'The KATANA local service exited unexpectedly (exit code {code}).',
  'desktop.service.crashed.restartFailed': 'The local service could not be restarted: {reason}',
  'desktop.service.crashed.detail':
    'Market data and connections are unavailable for now; your workspaces are not lost. You can restart the local service or quit.',
  'desktop.service.crashed.restart': 'Restart local service',
  'desktop.service.crashed.quit': 'Quit',
  'desktop.boot.failed': 'KATANA Console could not start',
  'desktop.quit.engine.title': 'The strategy engine may still be running',
  'desktop.quit.engine.detail':
    'Closing KATANA requests engine shutdown. Strategies may still trade. Check the engine and your positions. Resting stop orders remain at the exchange.',
  'desktop.quit.engine.close': 'Close anyway',
  'desktop.quit.engine.keep': 'Keep running',
  'desktop.vault.keychainUnavailable':
    'The system keychain is unavailable, so keys cannot be saved (on Linux, install and unlock libsecret or kwallet, then restart)',
  'desktop.vault.plaintextOnly':
    'This machine has no usable system keychain (only a plaintext fallback with a hard-coded password), so keys are not saved',
  'desktop.vault.keychainError':
    'The system keychain failed, so keys cannot be saved (see the desktop shell log for details)',
}

/** 把描述符变成这种语言的字符串。没有英文条目就退回中文源文。 */
export function shellText(message: Message, language: ShellLanguage): string {
  const source = language === 'en' ? (SHELL_ENGLISH[message.id] ?? message.message) : message.message
  return source.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = message.values?.[name]
    if (value === undefined) return whole
    return typeof value === 'object' ? shellText(value, language) : String(value)
  })
}
