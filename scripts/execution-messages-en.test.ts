// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { checkLimit, LIMIT_INFO } from '@katanaview/execution'
import { isMessage } from '@katanaview/ledger'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { messages as en } from '../src/i18n/locales/en.po'
import { messages as zh } from '../src/i18n/locales/zh-CN.po'
import { translateMessage } from '../src/i18n/translate-message'

// 放在 scripts/：界面代码不许引入执行包（决策记录 0029），这个测试要把包里的描述符交给界面的翻译函数。
// 执行包给的是消息描述符（#1540）：包不引 Lingui，应用在显示处翻。英文断言的是英文目录里的译文。

beforeEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))
afterEach(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: zh }))

const zero = { kind: 'dailyLoss', accountId: 'a1', value: '0', action: 'lock', lossThreshold: null }

describe('执行包的消息按界面语言翻', () => {
  it('英文：限额校验的原因，里层的限额名也翻（嵌套的消息）', () => {
    const problem = checkLimit(zero)
    if (!isMessage(problem)) throw new Error('限额 0 应该被拒')
    i18n.loadAndActivate({ locale: 'en', messages: en })
    const text = translateMessage(problem)
    expect(text).toMatch(/must be greater than 0$/)
    expect(text).toBe(`${translateMessage(LIMIT_INFO.dailyLoss.name)} must be greater than 0`)
    expect(text).not.toMatch(/[一-鿿]/)
  })

  it('中文：同一条显示中文源文', () => {
    const problem = checkLimit(zero)
    if (!isMessage(problem)) throw new Error('限额 0 应该被拒')
    expect(translateMessage(problem)).toBe('日亏限额要大于 0')
  })
})
