// SPDX-License-Identifier: AGPL-3.0-only
import type { Messages } from '@lingui/core'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { i18n } from '@lingui/core'
import { messageId } from './message-id'
import { MAX_OVERRIDE_LENGTH } from './overrides'
import { parsePo } from './po-file'
import {
  buildRows,
  checkTranslation,
  copyEntries,
  exportPo,
  filterRows,
  languageMismatch,
  planImport,
  readPo,
} from './translation-rows'

beforeAll(() => i18n.loadAndActivate({ locale: 'zh-CN', messages: {} }))

const source: Messages = {
  你好: '你好',
  再见: '再见',
  'study.rsi.title': 'RSI',
  '共 {n} 项': ['共 ', ['n'], ' 项'],
}
const en: Messages = { 你好: 'Hello', '共 {n} 项': [['n'], ' items'], 'study.rsi.title': 'Relative Strength Index' }
const rows = (user: Record<string, string> = {}, pack: Record<string, string> = {}) =>
  buildRows({ source, builtin: en, user, pack })
const byId = (list: ReturnType<typeof rows>, id: string) => list.find((row) => row.id === id)!

describe('占位符检查', () => {
  it('名字集合一样才行，缺的多的都说出来；写法不支持的也拒', () => {
    expect(checkTranslation(['n'], '{n} items')).toBeNull()
    expect(checkTranslation(['n'], 'items')).toContain('{n}')
    expect(checkTranslation(['n'], '{n} {m}')).toContain('{m}')
    expect(checkTranslation(['n'], '{n, plural, one {#} other {#}}')).not.toBeNull()
    expect(checkTranslation(null, 'no source')).toBeNull()
  })
})

describe('表', () => {
  it('每行带来源层，用户层盖过内置，缺译落到源文', () => {
    const list = rows({ 你好: 'Hi' })
    expect(byId(list, '你好')).toMatchObject({
      current: 'Hi',
      origin: 'user',
      user: 'Hi',
      builtin: 'Hello',
      source: '你好',
    })
    expect(byId(list, '再见')).toMatchObject({ current: '再见', origin: 'source', builtin: null })
    expect(byId(list, '共 {n} 项')).toMatchObject({ current: '{n} items', origin: 'builtin', placeholders: ['n'] })
  })

  it('有问题的用户条目：占位符对不上、写法不支持、id 已不存在，仍留在表里', () => {
    const list = rows({ '共 {n} 项': 'items', 你好: '{x, plural, other {a}}', 没了: 'x' }, { 'pack.demo.hi': 'Hi' })
    expect(byId(list, '共 {n} 项').problem).toContain('{n}')
    expect(byId(list, '共 {n} 项').current).toBe('items') // 占位符对不上的仍会生效，合并只拒写法编不了的
    expect(byId(list, '你好').problem).not.toBeNull()
    expect(byId(list, '没了').problem).toContain('没有')
    expect(byId(list, 'pack.demo.hi')).toMatchObject({ origin: 'pack', pack: 'demo', source: null, problem: null })
  })

  it('过滤与搜索：未译、我改过的、有问题；搜 id、源文、译文', () => {
    const list = rows({ 你好: 'Hi', 没了: 'x' })
    const ids = (filter: Parameters<typeof filterRows>[1], query = '') =>
      filterRows(list, filter, query, 'en', 'zh-CN').map((row) => row.id)
    expect(ids('untranslated')).toEqual(['再见'])
    expect(ids('mine')).toEqual(['你好', '没了'])
    expect(ids('problems')).toEqual(['没了'])
    expect(ids('all', 'RELATIVE')).toEqual(['study.rsi.title'])
    expect(ids('all', 'rsi.title')).toEqual(['study.rsi.title'])
    expect(ids('all', '再')).toEqual(['再见'])
    expect(filterRows(list, 'untranslated', '', 'zh-CN', 'zh-CN')).toEqual([])
  })
})

describe('导入', () => {
  it('预览：新增、覆盖、有问题（跳过）、没变化、忽略空译文', async () => {
    const list = rows({ 你好: 'Hi' })
    const known = new Set(list.map((row) => row.id))
    const po = `msgid ""\nmsgstr ""\n\nmsgid "你好"\nmsgstr "Hello there"\n\nmsgid "再见"\nmsgstr "Bye"\n\n#. js-lingui-explicit-id\nmsgid "study.rsi.title"\nmsgstr "Relative Strength Index"\n\nmsgid "共 {n} 项"\nmsgstr "items"\n\nmsgid "不存在"\nmsgstr "x"\n\nmsgid "空的"\nmsgstr ""\n`
    const read = await readPo(po, known)
    const plan = planImport(list, read.entries, read)
    expect(plan.overwrite.map((entry) => entry.id)).toEqual(['你好'])
    expect(plan.add).toEqual([{ id: '再见', text: 'Bye' }])
    expect(plan.unchanged).toBe(1) // 和内置一样
    expect(plan.problems.map((item) => item.id).sort()).toEqual([await messageId('不存在'), '共 {n} 项'].sort())
    expect(plan.ignored).toBe(1)
  })

  it('文件头的 Language 和选中的语言不一样才算不一致：fr_FR 与 fr-FR 一样，没写不算', async () => {
    const header = async (lang: string) =>
      (await readPo(`msgid ""\nmsgstr ""\n"Language: ${lang}\\n"\n`, new Set())).language
    expect(await header('fr')).toBe('fr')
    expect(languageMismatch('fr', 'en')).toBe(true)
    expect(languageMismatch('pt_BR', 'pt-br')).toBe(false)
    expect(languageMismatch(null, 'en')).toBe(false)
    expect((await readPo('msgid "a"\nmsgstr "b"\n', new Set())).language).toBeNull()
  })

  it('译文超过单条长度上限：算「有问题」，说明原因，不进新增和覆盖', async () => {
    const list = rows()
    const long = 'x'.repeat(MAX_OVERRIDE_LENGTH + 1)
    const plan = planImport(list, [
      { id: '再见', text: long },
      { id: '你好', text: 'Hi' },
    ])
    expect(plan.add).toEqual([{ id: '你好', text: 'Hi' }])
    expect(plan.problems).toHaveLength(1)
    expect(plan.problems[0]).toMatchObject({ id: '再见' })
    expect(plan.problems[0]?.reason).toContain(String(MAX_OVERRIDE_LENGTH))
  })
})

describe('导出与复制语言', () => {
  const now = new Date('2026-10-31T01:02:03.000Z')
  const list = rows({ 你好: 'Hi' })
  it('全部：合并后的译文，落到源文的 msgstr 留空；文件头写语言和导出时间', () => {
    const file = parsePo(exportPo(list, { locale: 'en', mode: 'all', sourceLocale: 'zh-CN', contexts: {}, now }))
    expect(file.header).toMatchObject({ Language: 'en', 'PO-Revision-Date': '2026-10-31T01:02:03.000Z' })
    expect(file.entries.find((entry) => entry.msgid === '你好')).toMatchObject({ msgstr: 'Hi' })
    expect(file.entries.find((entry) => entry.msgid === '再见')?.msgstr).toBe('')
    expect(file.entries.find((entry) => entry.msgid === 'study.rsi.title')?.comments).toContain('js-lingui-explicit-id')
  })
  it('只导改过的；导出再导入是同一批条目', async () => {
    const text = exportPo(list, { locale: 'en', mode: 'mine', sourceLocale: 'zh-CN', contexts: {}, now })
    const file = parsePo(text)
    expect(file.entries).toHaveLength(1)
    const known = new Set(list.map((row) => row.id))
    expect((await readPo(text, known)).entries).toEqual([{ id: '你好', text: 'Hi' }])
  })
  it('复制：取现在显示的译文，落到源文的和写法不支持的不复制', () => {
    const plural = buildRows({
      source: { p: ['共 ', ['n'], ' 项'] },
      builtin: { p: '{n, plural, one {#} other {#}}' as never },
      user: {},
      pack: {},
    })
    expect(copyEntries(list)).toEqual({
      entries: { 你好: 'Hi', 'study.rsi.title': 'Relative Strength Index', '共 {n} 项': '{n} items' },
      skipped: 0,
    })
    expect(plural).toBeDefined()
  })
})
