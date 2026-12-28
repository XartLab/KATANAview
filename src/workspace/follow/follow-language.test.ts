// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Overrides } from '../../i18n/catalogs'
import type { Locale } from '../../i18n/locale'
import type { TranslateFlags } from '../../i18n/message-class'
import { followLanguage } from './follow-language'
import type { StoragePort } from '../model'
import { createConsoleController } from '../store'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('界面语言跟着个人偏好走', () => {
  it('先按系统语言套一次；自己改的、别的标签页改的都跟上；实际语言没变不重复套；停了就不再跟', async () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: Locale[] = []
    const { ready, stop } = followLanguage(
      controller,
      async (locale) => {
        applied.push(locale)
      },
      () => ['en-US'],
    )
    await ready
    controller.setLanguage('zh-CN')
    controller.setConnection('service:sim', true)
    createConsoleController(storage).setLanguage('system')
    controller.receivePrefs()
    controller.setLanguage('en')
    expect(applied).toEqual(['en', 'zh-CN', 'en'])
    expect(controller.store.state.prefs.language).toBe('en')
    stop()
    controller.setLanguage('zh-CN')
    expect(applied).toHaveLength(3)
  })

  it('用户改的译文变了就在当前语言上重套；改的是别的语言、或内容没变不重套；清单里没有的固定语言回中文', async () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: [Locale, Overrides][] = []
    const { ready, stop } = followLanguage(
      controller,
      async (locale, overrides) => {
        applied.push([locale, overrides])
      },
      () => ['en-US'],
      () => ['zh-CN', 'en', 'ja'],
    )
    await ready
    controller.setTranslation('en', 'a', 'x')
    controller.setTranslation('ja', 'a', 'y') // 别的语言
    controller.setTranslation('en', 'a', 'x') // 没变
    controller.setTranslation('en', 'b', 'z')
    controller.setLanguage('ja')
    controller.setLanguage('ko') // 写法合格但清单里没有
    expect(applied).toEqual([
      ['en', {}],
      ['en', { a: 'x' }],
      ['en', { a: 'x', b: 'z' }],
      ['ja', { a: 'y' }],
      ['zh-CN', {}],
    ])
    stop()
  })
})

describe('检查模式与伪语言 x-ids（#1469）', () => {
  it('检查模式关着，固定成 x-ids 也回中文；开着才套 x-ids；中途关掉回到中文，偏好里的语言一并回「跟随系统」', async () => {
    const controller = createConsoleController(memory())
    const applied: Locale[] = []
    const { ready, stop } = followLanguage(
      controller,
      async (locale) => {
        applied.push(locale)
      },
      () => ['en-US'],
    )
    await ready
    controller.setLanguage('x-ids')
    expect(applied).toEqual(['en', 'zh-CN']) // 没开检查模式：认不得 x-ids，回中文
    controller.setInspect(true)
    expect(applied).toEqual(['en', 'zh-CN', 'x-ids'])
    controller.setInspect(false)
    expect(controller.store.state.prefs.language).toBe('system')
    expect(applied).toEqual(['en', 'zh-CN', 'x-ids', 'en'])
    stop()
  })
})

describe('翻译开关跟着个人偏好走（#1506）', () => {
  it('开关变了就在当前语言上重套并带上新的开关；没变不重套', async () => {
    const controller = createConsoleController(memory())
    const applied: [Locale, TranslateFlags][] = []
    const { ready, stop } = followLanguage(
      controller,
      async (locale, _overrides, translate) => {
        applied.push([locale, translate])
      },
      () => ['en-US'],
    )
    await ready
    controller.setTranslate('tooltip', false)
    controller.setTranslate('tooltip', false)
    controller.setTranslate('tooltip', true)
    expect(applied.map(([locale, flags]) => [locale, flags.tooltip])).toEqual([
      ['en', true],
      ['en', false],
      ['en', true],
    ])
    stop()
  })
})
