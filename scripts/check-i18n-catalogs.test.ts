// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  catalogFiles,
  check,
  checkUntranslated,
  findConflicts,
  findUntranslated,
  parseEntries,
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

  it('范围内的英文留空报缺；范围外、中文目录、已填的不报', () => {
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

  it('真实仓库：每个面板目录的 locales 都被扫到，且目前没有冲突', () => {
    const files = catalogFiles()
    expect(files).toContain('src/i18n/locales/en.po')
    expect(files).toContain('src/panels/dom/locales/zh-CN.po')
    expect(check()).toEqual([])
    expect(checkUntranslated()).toEqual([])
  })
})
