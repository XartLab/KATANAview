// SPDX-License-Identifier: AGPL-3.0-only
import 'fake-indexeddb/auto'
import { setupI18n, type Messages } from '@lingui/core'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { i18n as globalI18n } from '@lingui/core'
import { createCatalogs } from './catalogs'
import { createUserLocales } from './user-locales'
import { memoryLocaleStore, openIdbLocaleStore } from './user-locale-store'

beforeAll(() => globalI18n.loadAndActivate({ locale: 'zh-CN', messages: {} }))

const source: Messages = { 你好: '你好', 再见: '再见' }
const en: Messages = { 你好: 'Hello' }
const setup = (store = memoryLocaleStore()) => {
  const i18n = setupI18n()
  const catalogs = createCatalogs(i18n, source, {
    'zh-CN': { name: '简体中文', load: () => Promise.resolve(source) },
    en: { name: 'English', load: () => Promise.resolve(en) },
  })
  return { i18n, catalogs, store, locales: createUserLocales(catalogs, store) }
}

describe('用户新建的语言', () => {
  it('从 English 复制：条目是英文现在的译文，缺译的不复制；切过去显示英文，缺的回退到中文', async () => {
    const { i18n, catalogs, locales } = setup()
    expect(await locales.create('fr', 'en')).toEqual({ ok: true, tag: 'fr', copied: 1, skipped: 0 })
    expect(catalogs.locales().map((item) => item.tag)).toEqual(['zh-CN', 'en', 'fr'])
    await catalogs.activate('fr')
    expect(i18n._('你好')).toBe('Hello')
    expect(i18n._('再见')).toBe('再见')
    await locales.edit('fr', { 你好: 'Bonjour' })
    expect(i18n._('你好')).toBe('Bonjour')
  })

  it('空白：什么也不复制；标签不合格、已存在（含大小写不同）都拒', async () => {
    const { catalogs, locales } = setup()
    expect(await locales.create('ja', null)).toEqual({ ok: true, tag: 'ja', copied: 0, skipped: 0 })
    expect(await catalogs.rows('ja')).toHaveLength(2)
    expect(await locales.create('bad tag', null)).toEqual({ ok: false, reason: 'invalid' })
    expect(await locales.create('EN', null)).toEqual({ ok: false, reason: 'exists' })
    expect(await locales.create('JA', null)).toEqual({ ok: false, reason: 'exists' })
  })

  it('存下来：重开后 restore 登记回来，改过的条目还在；删除后没了', async () => {
    const first = setup(openIdbLocaleStore())
    await first.locales.create('fr', 'en')
    await first.locales.edit('fr', { 再见: 'Au revoir' })
    const second = setup(openIdbLocaleStore())
    await second.locales.restore()
    expect(second.catalogs.locales().map((item) => item.tag)).toContain('fr')
    expect((await second.catalogs.rows('fr')).find((row) => row.id === '再见')?.current).toBe('Au revoir')
    await second.locales.remove('fr')
    const third = setup(openIdbLocaleStore())
    await third.locales.restore()
    expect(third.catalogs.locales().map((item) => item.tag)).not.toContain('fr')
  })
})
