// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { loadEnglishCatalog, loadSourceCatalog } from './builtin-catalogs'
import { activateLocale, catalogs, i18n } from './i18n'
import { INSPECT_LOCALE } from './locale'
import { messageId } from './message-id'

afterEach(() => activateLocale('zh-CN'))

const zh = await loadSourceCatalog()

describe('真实目录（随包的 .po）', () => {
  it('英文：现有的每一条译文原样在，没被合并弄丢或改掉', async () => {
    await activateLocale('en')
    const en = await loadEnglishCatalog()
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

  it('检查模式：x-ids 只在开着时进语言清单，名字叫「文案 id」；选中后真实目录里的文案显示成 ⟦#哈希⟧，lookup 能用源文查回来', async () => {
    expect(catalogs.locales().map(({ tag }) => tag)).not.toContain(INSPECT_LOCALE)
    expect(catalogs.locales(true).at(-1)).toEqual({ tag: INSPECT_LOCALE, name: '文案 id', kind: 'inspect' })
    const id = await messageId('不延长')
    await activateLocale(INSPECT_LOCALE)
    expect(i18n._(id)).toBe(`⟦#${id}⟧`)
    expect(await catalogs.lookup('不延长')).toEqual({ id, source: '不延长', translation: '不延长', origin: 'builtin' })
    await activateLocale('zh-CN')
    expect(i18n._(id)).toBe('不延长')
  })
})
