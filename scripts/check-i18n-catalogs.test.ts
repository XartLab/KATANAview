// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  catalogFiles,
  check,
  checkCurlyQuotes,
  checkPlaceholders,
  checkStale,
  explicitMessages,
  extractIcuVariables,
  findConflicts,
  findCurlyQuotes,
  findPlaceholderMismatches,
  findStale,
  findUntranslated,
  parseEntries,
  sourceFiles,
} from './check-i18n-catalogs.mjs'

const po = (...entries: Array<[string, string] | [string, string, string]>) =>
  `msgid ""\nmsgstr ""\n"Language: en\\n"\n\n` +
  entries
    .map(
      ([msgid, msgstr, context]) => `${context ? `msgctxt "${context}"\n` : ''}msgid "${msgid}"\nmsgstr "${msgstr}"\n`,
    )
    .join('\n')

describe('文案目录之间的冲突检查（#1320）', () => {
  it('读条目：分行的 msgid / msgstr 拼起来，文件头和废弃条目跳过', () => {
    const text = `msgid ""\nmsgstr ""\n\nmsgctxt "tooltip"\nmsgid ""\n"工作区 "\n"{n}"\nmsgstr "Workspace "\n"{n}"\n\n#~ msgid "旧"\n#~ msgstr "old"\n`
    expect(parseEntries(text)).toEqual([{ context: 'tooltip', msgid: '工作区 {n}', msgstr: 'Workspace {n}' }])
  })

  it('同一条文案在两份目录里译文一样：没有冲突', () => {
    const files = [
      { path: 'src/panels/dom/locales/en.po', text: po(['买一', 'Bid']) },
      { path: 'src/panels/tape/locales/en.po', text: po(['买一', 'Bid']) },
    ]
    expect(findConflicts(files)).toEqual([])
  })

  it('同一条文案在两份目录里译文不一样：报冲突，写出两份各自的译文', () => {
    const files = [
      { path: 'src/panels/dom/locales/en.po', text: po(['买一', 'Bid']) },
      { path: 'src/panels/tape/locales/en.po', text: po(['买一', 'Best bid']) },
    ]
    expect(findConflicts(files)).toEqual([
      {
        locale: 'en',
        context: null,
        msgid: '买一',
        a: { path: 'src/panels/dom/locales/en.po', msgstr: 'Bid' },
        b: { path: 'src/panels/tape/locales/en.po', msgstr: 'Best bid' },
      },
    ])
  })

  it('不同上下文是两条文案，不算冲突；不同语言互不相干；留空的英文不算冲突', () => {
    const files = [
      { path: 'src/panels/dom/locales/en.po', text: po(['关闭', 'Close', '按钮'], ['买一', '']) },
      { path: 'src/panels/tape/locales/en.po', text: po(['关闭', 'Off', '开关'], ['买一', 'Bid']) },
      { path: 'src/panels/tape/locales/zh-CN.po', text: po(['关闭', '关闭', '开关']) },
    ]
    expect(findConflicts(files)).toEqual([])
  })

  it('范围内的英文留空列出来；范围外、中文目录、已填的不报', () => {
    const entry = (source: string, msgstr = '') => `#: ${source}\nmsgid "${source}"\nmsgstr "${msgstr}"\n`
    const text = [
      entry('src/shell/connections/ConnectionForm.tsx'),
      entry('src/connections/connect/connection.ts'),
      entry('src/shell/TradeLockToggle.tsx'),
      entry('src/panels/loss-limits/spec.tsx'),
      entry('src/panels/run-center/spec.tsx', 'Run center'),
      entry('src/connections/sources/dataset-names.ts'),
      entry('src/connections/agent/alice-sim.ts'),
      entry('src/panels/chart/spec.tsx'),
    ].join('\n')
    const files = [
      { path: 'src/i18n/locales/en.po', text },
      { path: 'src/i18n/locales/zh-CN.po', text },
    ]
    expect(findUntranslated(files).map((missing) => missing.msgid)).toEqual([
      'src/shell/connections/ConnectionForm.tsx',
      'src/connections/connect/connection.ts',
      'src/shell/TradeLockToggle.tsx',
      'src/panels/loss-limits/spec.tsx',
    ])
  })

  it('显式编号的文案：代码改了、中文目录没改就报；一样的、英文目录、目录里没有的不报', () => {
    const source = {
      path: 'src/a.ts',
      text: "t({ id: 'a.title', message: '新名字' }); msg({ id: 'a.same', message: \"it's\" }); t({ id: 'a.gone', message: 'x' })",
    }
    const catalogs = [
      { path: 'src/locales/en.po', text: 'msgid "a.title"\nmsgstr "Name"\n' },
      { path: 'src/locales/zh-CN.po', text: 'msgid "a.title"\nmsgstr "旧名字"\n\nmsgid "a.same"\nmsgstr "it\'s"\n' },
    ]
    expect(findStale([source], catalogs)).toEqual([
      { id: 'a.title', path: 'src/a.ts', message: '新名字', catalog: 'src/locales/zh-CN.po', msgstr: '旧名字' },
    ])
  })

  it('取文案：换行后写的、带转义的都认；带占位的模板串不比', () => {
    expect(
      explicitMessages("id: 'a',\n  message:\n    'it\\'s',\n id: 'b', message: `x${n}`, id: 'c', message: 'a\\nb'"),
    ).toEqual([
      { id: 'a', message: "it's" },
      { id: 'c', message: 'a\nb' },
    ])
  })

  it('真实仓库：代码与中文目录没有脱节的，面板目录与各个包的源码都扫到', () => {
    const files = sourceFiles()
    expect(files).toContain('src/panels/catalog.ts')
    expect(files).toContain('packages/ledger/src/actions.ts')
    expect(checkStale()).toEqual([])
  })

  it('ICU 占位符提取：嵌套 plural 正确识别，忽略 JSON 示例与单字复数分支体，残缺花括号返回 null', () => {
    expect(
      extractIcuVariables('{pending}Added {length, plural, one {# {label} record} other {# {label} records}}'),
    ).toEqual([
      'label',
      'length',
      'pending',
    ])
    expect(extractIcuVariables('{bells, plural, one {alert} other {alerts}}')).toEqual(['bells'])
    expect(extractIcuVariables('{at}: write { "name": "x" }')).toEqual(['at'])
    expect(extractIcuVariables('{date} broken {0')).toBeNull()
  })

  it('英文占位符错配、残缺花括号与弯引号都能拦截', () => {
    const files = [
      { path: 'src/panels/a/locales/zh-CN.po', text: po(['{date} 后判', '{date} 后判'], ['提示', '提示']) },
      { path: 'src/panels/a/locales/en.po', text: po(['{date} 后判', '{0} mismatch'], ['提示', 'Don’t use curly']) },
    ]
    expect(findPlaceholderMismatches(files).map((m) => m.reason)).toEqual(['placeholder-mismatch'])
    expect(findCurlyQuotes(files).map((m) => m.msgid)).toEqual(['提示'])
  })

  it('真实仓库：每个面板目录的 locales 都被扫到，且目前没有冲突、占位符错配或弯引号', () => {
    const files = catalogFiles()
    expect(files).toContain('src/i18n/locales/en.po')
    expect(files).toContain('src/panels/dom/locales/zh-CN.po')
    expect(check()).toEqual([])
    expect(checkPlaceholders()).toEqual([])
    expect(checkCurlyQuotes()).toEqual([])
  })
})
