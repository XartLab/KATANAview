// SPDX-License-Identifier: AGPL-3.0-only
import { i18n as globalI18n, setupI18n, type Messages } from '@lingui/core'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { createCatalogs } from './catalogs'
import { INSPECT_LOCALE } from './locale'
import { messageId } from './message-id'
import type { CatalogProblem } from './layers'

// 源码里的 t 宏用全局的 i18n；单独跑这个文件时没人激活它，这里先激活（目录里没有的文案落到源文）。
beforeAll(() => globalI18n.loadAndActivate({ locale: 'zh-CN', messages: {} }))

// 内置目录用手写的小目录代替 .po（形状同构建时的编译结果），全局的 i18n 实例不碰。
const source: Messages = {
  你好: '你好',
  再见: '再见',
  保存: '保存',
  '共 {n} 项': ['共 ', ['n'], ' 项'],
}
const en: Messages = {
  你好: 'Hello',
  再见: '', // 留空 = 缺译
  '共 {n} 项': [['n'], ' items'],
  'pack.demo.hi': 'builtin hi',
}

function setup() {
  const i18n = setupI18n()
  const reported: CatalogProblem[] = []
  let enLoads = 0
  const catalogs = createCatalogs(
    i18n,
    source,
    {
      'zh-CN': { name: '简体中文', load: () => Promise.resolve(source) },
      en: {
        name: 'English',
        load: () => {
          enLoads += 1
          return Promise.resolve(en)
        },
      },
    },
    (problem) => reported.push(problem),
  )
  return { i18n, catalogs, reported, enLoads: () => enLoads }
}

const text = (i18n: ReturnType<typeof setup>['i18n'], id: string, values?: Record<string, unknown>) =>
  i18n._(id, values)

describe('别的语言里的写法', () => {
  it('load 只加载目录不切语言；textIn 读已加载的内置目录，留空和没有的返回 null，不走回退', async () => {
    const { i18n, catalogs, enLoads } = setup()
    expect(catalogs.textIn('en', '你好')).toBeNull() // 还没加载
    expect(catalogs.textIn('zh-CN', '你好')).toBe('你好') // 源语言随时都有
    await catalogs.load('en')
    await catalogs.load('en')
    expect(enLoads()).toBe(1)
    expect(catalogs.textIn('en', '你好')).toBe('Hello')
    expect(catalogs.textIn('en', '共 {n} 项')).toBe('{n} items')
    expect(catalogs.textIn('en', '再见')).toBeNull() // 留空
    expect(catalogs.textIn('en', '保存')).toBeNull() // 没有这一条
    expect(i18n.locale).toBe('') // 没有切语言
    await catalogs.load('ja') // 没有这种内置语言：什么也不做
    expect(catalogs.textIn('ja', '你好')).toBeNull()
  })
})

describe('四层合并', () => {
  it('优先级：用户覆盖 > 扩展包 > 内置语言 > zh-CN 源文，每条取最高那层的', async () => {
    const { i18n, catalogs } = setup()
    catalogs.registerPack('demo', 'en', { 'pack.demo.hi': 'pack hi', 'pack.demo.bye': 'pack bye' })
    await catalogs.activate('en', { 'pack.demo.bye': 'user bye', 你好: 'user hello' })
    expect(text(i18n, 'pack.demo.bye')).toBe('user bye') // 用户 > 扩展包
    expect(text(i18n, 'pack.demo.hi')).toBe('pack hi') // 扩展包 > 内置（内置里也有同 id）
    expect(text(i18n, '你好')).toBe('user hello') // 用户 > 内置
    expect(catalogs.originOf('pack.demo.bye')).toBe('user')
    expect(catalogs.originOf('pack.demo.hi')).toBe('pack')
    expect(catalogs.originOf('共 {n} 项')).toBe('builtin')
    expect(catalogs.originOf('保存')).toBe('source')
  })

  it('用户只改一条，其余照常显示内置的译文', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('en', { 你好: 'Howdy' })
    expect(text(i18n, '你好')).toBe('Howdy')
    expect(text(i18n, '共 {n} 项', { n: 3 })).toBe('3 items')
    await catalogs.activate('en', {})
    expect(text(i18n, '你好')).toBe('Hello')
  })

  it('缺译逐条回退：内置缺或留空的落到源文，哪层都没有的显示 id 本身', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('en')
    expect(text(i18n, '再见')).toBe('再见') // 内置留空 → 源文
    expect(text(i18n, '保存')).toBe('保存') // 内置没有 → 源文
    expect(text(i18n, '你好')).toBe('Hello') // 有的照常
    expect(text(i18n, '谁也没有')).toBe('谁也没有')
    expect(catalogs.originOf('谁也没有')).toBeNull()
  })

  it('用户层留空的条目不盖住下一层', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('en', { 你好: '' })
    expect(text(i18n, '你好')).toBe('Hello')
  })

  it('用户的译文可以带占位符', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('en', { '共 {n} 项': 'Total: {n}' })
    expect(text(i18n, '共 {n} 项', { n: 7 })).toBe('Total: 7')
  })

  it('用户层的译文用了不支持的写法：这条不收并报告，显示下一层的', async () => {
    const { i18n, catalogs, reported } = setup()
    await catalogs.activate('en', { 你好: '{n, plural, one {a} other {b}}', 保存: '{ok' })
    expect(text(i18n, '你好')).toBe('Hello')
    expect(catalogs.problems().map((problem) => problem.id)).toEqual(['你好', '保存'])
    expect(reported.map((problem) => problem.layer)).toEqual(['user', 'user'])
  })

  it('源语言也能被用户改（id 是中文原文）', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('zh-CN', { 保存: '存盘' })
    expect(text(i18n, '保存')).toBe('存盘')
    expect(text(i18n, '你好')).toBe('你好')
  })

  it('内置目录只加载一次；加载期间又切了别的语言，以后一次为准', async () => {
    const { i18n, catalogs, enLoads } = setup()
    const slow = catalogs.activate('en')
    const later = catalogs.activate('zh-CN')
    await Promise.all([slow, later])
    expect(i18n.locale).toBe('zh-CN')
    await catalogs.activate('en')
    await catalogs.activate('en')
    expect(enLoads()).toBe(1)
  })
})

describe('源语言目录后到', () => {
  it('先列过条目、再按 id 查，查得到', async () => {
    const catalogs = createCatalogs(
      setupI18n(),
      {},
      { 'zh-CN': { name: '简体中文', load: () => Promise.resolve(source) } },
    )
    await catalogs.activate('zh-CN')
    await catalogs.rows('zh-CN')
    expect(await catalogs.lookup('你好')).toMatchObject({ translation: '你好', origin: 'builtin' })
  })
})

describe('语言清单', () => {
  it('新加一种语言后出现在清单里，删了就没了；内置的标签不能占', async () => {
    const { i18n, catalogs } = setup()
    expect(catalogs.locales().map(({ tag }) => tag)).toEqual(['zh-CN', 'en'])
    catalogs.registerUserLocale('ja', '日本語', { 你好: 'こんにちは' })
    expect(catalogs.locales()).toContainEqual({ tag: 'ja', name: '日本語', kind: 'user' })
    await catalogs.activate('ja')
    expect(text(i18n, '你好')).toBe('こんにちは')
    expect(text(i18n, '保存')).toBe('保存') // 新语言没译的落到源文
    expect(() => catalogs.registerUserLocale('en', 'My English', {})).toThrow()
    expect(() => catalogs.registerUserLocale('not a tag', 'x', {})).toThrow()
    catalogs.removeUserLocale('ja')
    expect(catalogs.locales().map(({ tag }) => tag)).toEqual(['zh-CN', 'en'])
  })

  it('当前语言的用户语言目录变了，立刻合并重套；同一种语言上偏好里改的几条优先', async () => {
    const { i18n, catalogs } = setup()
    catalogs.registerUserLocale('ja', '日本語', { 你好: 'こんにちは', 再见: 'さようなら' })
    await catalogs.activate('ja', { 再见: 'じゃあね' })
    expect(text(i18n, '再见')).toBe('じゃあね')
    catalogs.registerUserLocale('ja', '日本語', { 你好: 'やあ' })
    expect(text(i18n, '你好')).toBe('やあ')
  })
})

describe('扩展包层', () => {
  it('id 不带 pack.<名>. 前缀的条目拒收并报错，带前缀的照收', async () => {
    const { i18n, catalogs, reported } = setup()
    const rejected = catalogs.registerPack('demo', 'en', {
      'pack.demo.ok': 'fine',
      你好: 'hijack', // 想盖内置的
      'pack.other.x': 'hijack', // 想冒充别的包
    })
    expect(rejected.map((entry) => entry.id)).toEqual(['你好', 'pack.other.x'])
    expect(reported.map((problem) => problem.id)).toEqual(['你好', 'pack.other.x'])
    await catalogs.activate('en')
    expect(text(i18n, 'pack.demo.ok')).toBe('fine')
    expect(text(i18n, '你好')).toBe('Hello')
    expect(text(i18n, 'pack.other.x')).toBe('pack.other.x')
  })

  it('包名写法不对整包拒收', () => {
    const { catalogs } = setup()
    expect(() => catalogs.registerPack('Bad Name', 'en', {})).toThrow()
    expect(() => catalogs.registerPack('a.b', 'en', {})).toThrow()
  })

  it('其它语言缺的包条目，落到包自己的源语言文案，不显示裸 id', async () => {
    const { i18n, catalogs } = setup()
    catalogs.registerPack('demo', 'zh-CN', { 'pack.demo.a': '甲', 'pack.demo.b': '乙' })
    catalogs.registerPack('demo', 'en', { 'pack.demo.a': 'A' })
    await catalogs.activate('en')
    expect(text(i18n, 'pack.demo.a')).toBe('A')
    expect(text(i18n, 'pack.demo.b')).toBe('乙')
  })

  it('包卸载后它的条目消失，当前语言立刻重套', async () => {
    const { i18n, catalogs } = setup()
    await catalogs.activate('en')
    catalogs.registerPack('demo', 'en', { 'pack.demo.ok': 'fine' })
    expect(text(i18n, 'pack.demo.ok')).toBe('fine')
    catalogs.removePack('demo')
    expect(text(i18n, 'pack.demo.ok')).toBe('pack.demo.ok')
  })
})

// 检查模式（#1469）：伪语言 x-ids 盖在真语言的合并结果上，每条显示成 ⟦id⟧；lookup 查的是真语言的合并结果。
describe('检查模式', () => {
  async function inspectSetup() {
    const hello = await messageId('你好')
    const count = await messageId('共 {count} 项')
    const src: Messages = {
      'study.rsi.title': ['RSI'],
      [hello]: ['你好'],
      [count]: ['共 ', ['count'], ' 项'],
    }
    const english: Messages = { [hello]: ['Hello'], [count]: [['count'], ' items'] }
    const i18n = setupI18n()
    const catalogs = createCatalogs(i18n, src, {
      'zh-CN': { name: '简体中文', load: () => Promise.resolve(src) },
      en: { name: 'English', load: () => Promise.resolve(english) },
    })
    return { i18n, catalogs, hello, count }
  }

  it('语言清单：检查模式关时没有 x-ids，开时有', async () => {
    const { catalogs } = await inspectSetup()
    expect(catalogs.locales().map(({ tag }) => tag)).toEqual(['zh-CN', 'en'])
    expect(catalogs.locales(false).map(({ tag }) => tag)).not.toContain(INSPECT_LOCALE)
    const opened = catalogs.locales(true)
    expect(opened.map(({ tag }) => tag)).toEqual(['zh-CN', 'en', INSPECT_LOCALE])
    expect(opened.at(-1)).toMatchObject({ tag: INSPECT_LOCALE, kind: 'inspect' })
  })

  it('x-ids：显式 id 显示名字本身，哈希 id 显示 ⟦#哈希⟧，带占位符的保留占位符；切回去恢复原样', async () => {
    const { i18n, catalogs, hello, count } = await inspectSetup()
    await catalogs.activate('en')
    await catalogs.activate(INSPECT_LOCALE)
    expect(i18n._('study.rsi.title')).toBe('⟦study.rsi.title⟧')
    expect(i18n._(hello)).toBe(`⟦#${hello}⟧`)
    expect(i18n._(count, { count: 3 })).toBe(`⟦#${count}⟧ 3`)
    expect(i18n.locale).toBe('en') // Lingui 仍用真语言（数字、复数规则），x-ids 不是 Intl 认得的标签
    await catalogs.activate('en')
    expect(i18n._(hello)).toBe('Hello')
    expect(i18n._(count, { count: 3 })).toBe('3 items')
  })

  it('x-ids 之上扩展包和用户改的 id 也显示成 ⟦id⟧', async () => {
    const { i18n, catalogs } = await inspectSetup()
    catalogs.registerPack('demo', 'zh-CN', { 'pack.demo.hi': '嗨' })
    await catalogs.activate('zh-CN', { 'user.only': '我加的' })
    await catalogs.activate(INSPECT_LOCALE)
    expect(i18n._('pack.demo.hi')).toBe('⟦pack.demo.hi⟧')
    catalogs.registerPack('demo', 'zh-CN', { 'pack.demo.hi': '嗨', 'pack.demo.new': '新' })
    expect(i18n._('pack.demo.new')).toBe('⟦pack.demo.new⟧') // 开着时登记的包也立刻映射
  })

  it('lookup 传 id：source、translation、origin 各层都对，找不到是 null', async () => {
    const { catalogs, hello, count } = await inspectSetup()
    catalogs.registerPack('demo', 'en', { 'pack.demo.hi': 'pack hi' })
    await catalogs.activate('en', { 'study.rsi.title': 'Relative Strength Index' })
    expect(await catalogs.lookup(hello)).toEqual({ id: hello, source: '你好', translation: 'Hello', origin: 'builtin' })
    expect(await catalogs.lookup(count)).toMatchObject({ source: '共 {count} 项', translation: '{count} items' })
    expect(await catalogs.lookup('study.rsi.title')).toEqual({
      id: 'study.rsi.title',
      source: 'RSI',
      translation: 'Relative Strength Index',
      origin: 'user',
    })
    expect(await catalogs.lookup('pack.demo.hi')).toEqual({
      id: 'pack.demo.hi',
      source: null,
      translation: 'pack hi',
      origin: 'pack',
    })
    expect(await catalogs.lookup('nope.nope')).toBeNull()
    expect(await catalogs.lookup('constructor')).toBeNull()
    await catalogs.activate('zh-CN')
    expect(await catalogs.lookup(hello)).toMatchObject({ translation: '你好', origin: 'builtin' }) // zh-CN 自己的内置目录就是源文
    catalogs.removePack('demo')
    await catalogs.activate('en') // en 里没有的 id 落到源文
    expect(await catalogs.lookup('study.rsi.title')).toMatchObject({ translation: 'RSI', origin: 'source' })
  })

  it('lookup 传源文：先用 messageId 换成 id 再查；x-ids 开着时查的仍是真语言的译文', async () => {
    const { catalogs, hello } = await inspectSetup()
    await catalogs.activate('en')
    await catalogs.activate(INSPECT_LOCALE)
    expect(await catalogs.lookup('你好')).toEqual({
      id: hello,
      source: '你好',
      translation: 'Hello',
      origin: 'builtin',
    })
    expect(await catalogs.lookup('没有这句')).toBeNull()
  })
})

describe('三个翻译开关（#1506）', () => {
  // 三类各一条：id 里带点的显式 id 按写法分类（message-class.ts），哈希 id 的按索引。
  const sourceMessages: Messages = {
    'menu.open': '打开',
    'tip.hover': '悬停',
    'newdata.tab': '工作区',
    'study.rsi.description': '相对强弱',
    abc123: '提示一',
    def456: '新名字',
    ghi789: '按钮',
  }
  const enMessages: Messages = {
    'menu.open': 'Open',
    'tip.hover': 'Hover',
    'newdata.tab': 'Workspace',
    'study.rsi.description': 'RSI',
    abc123: 'Tip one',
    def456: 'New name',
    ghi789: 'Button',
  }
  function make() {
    const i18n = setupI18n()
    const catalogs = createCatalogs(
      i18n,
      sourceMessages,
      {
        'zh-CN': { name: 'zh', load: () => Promise.resolve(sourceMessages) },
        en: { name: 'en', load: () => Promise.resolve(enMessages) },
      },
      undefined,
      { tooltip: new Set(['abc123']), newdata: new Set(['def456']) },
    )
    return { i18n, catalogs }
  }
  const shown = (i18n: ReturnType<typeof setupI18n>) => ({
    interface: [i18n._('menu.open'), i18n._('ghi789')],
    tooltip: [i18n._('abc123'), i18n._('study.rsi.description')],
    newdata: [i18n._('def456'), i18n._('newdata.tab')],
  })

  it('默认三类都翻', async () => {
    const { i18n, catalogs } = make()
    await catalogs.activate('en')
    expect(shown(i18n)).toEqual({
      interface: ['Open', 'Button'],
      tooltip: ['Tip one', 'RSI'],
      newdata: ['New name', 'Workspace'],
    })
  })

  it.each([
    [
      'interface',
      { interface: false, tooltip: true, newdata: true },
      ['打开', '按钮'],
      ['Tip one', 'RSI'],
      ['New name', 'Workspace'],
    ],
    [
      'tooltip',
      { interface: true, tooltip: false, newdata: true },
      ['Open', 'Button'],
      ['提示一', '相对强弱'],
      ['New name', 'Workspace'],
    ],
    [
      'newdata',
      { interface: true, tooltip: true, newdata: false },
      ['Open', 'Button'],
      ['Tip one', 'RSI'],
      ['新名字', '工作区'],
    ],
  ] as const)('只关「%s」：这一类回源文，另两类不受影响', async (_name, flags, ui, tip, name) => {
    const { i18n, catalogs } = make()
    await catalogs.activate('en', {}, flags)
    expect(shown(i18n)).toEqual({ interface: ui, tooltip: tip, newdata: name })
  })

  it('再打开就翻回来；关掉的那类在 lookup 里也是源文', async () => {
    const { i18n, catalogs } = make()
    await catalogs.activate('en', {}, { interface: true, tooltip: false, newdata: true })
    expect((await catalogs.lookup('abc123'))?.origin).toBe('source')
    await catalogs.activate('en')
    expect(i18n._('abc123')).toBe('Tip one')
    expect((await catalogs.lookup('abc123'))?.origin).toBe('builtin')
  })

  it('源文里没有的条目（扩展包自己的）关了开关也照常显示', async () => {
    const { i18n, catalogs } = make()
    catalogs.registerPack('demo', 'en', { 'pack.demo.description': 'pack text' })
    await catalogs.activate('en', {}, { interface: false, tooltip: false, newdata: false })
    expect(i18n._('pack.demo.description')).toBe('pack text')
  })
})
