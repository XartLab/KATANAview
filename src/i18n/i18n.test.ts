// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { messages as en } from './locales/en.po'
import { messages as zh } from './locales/zh-CN.po'
import { activateLocale, catalogs, i18n } from './i18n'
import { messageId } from './message-id'

afterEach(() => activateLocale('zh-CN'))

describe('真实目录（随包的 .po）', () => {
  it('英文：现有的每一条译文原样在，没被合并弄丢或改掉', async () => {
    await activateLocale('en')
    const translated = Object.entries(en).filter(([, message]) => message !== '' && message.length !== 0)
    expect(translated.length).toBeGreaterThan(1000)
    for (const [id, message] of translated) expect(i18n.messages[id]).toEqual(message)
    expect(i18n._(await messageId('不延长'))).toBe("Don't extend")
  })

  it('用户改一条英文：只这条变，其余还是内置英文；源文每个 id 都在（缺译有得退）', async () => {
    const [extend, off] = await Promise.all([messageId('不延长'), messageId('不刷新')])
    await activateLocale('en', { [extend]: 'Do not extend' })
    expect(i18n._(extend)).toBe('Do not extend')
    expect(i18n._(off)).toBe('Off')
    for (const id of Object.keys(zh)) expect(i18n.messages[id]).toBeDefined()
  })

  it('语言清单是内置加用户加的', () => {
    expect(catalogs.locales().map(({ tag, name }) => [tag, name])).toEqual([
      ['zh-CN', '简体中文'],
      ['en', 'English'],
    ])
  })
})
