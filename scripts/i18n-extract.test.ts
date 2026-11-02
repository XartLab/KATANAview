// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { extractCarrying } from './i18n-extract.mjs'
import { read, removeDir, tempDir, write } from './merge/repo-fixture.ts'

const REST = 'src/i18n/locales/en.po'
const CHART = 'src/panels/chart/locales/en.po'
const ZH = 'src/i18n/locales/zh-CN.po'
const header = 'msgid ""\nmsgstr ""\n"Language: en\\n"\n'
const po = (...entries: [string, string][]) =>
  `${header}\n${entries.map(([id, str]) => `msgid "${id}"\nmsgstr "${str}"\n`).join('\n')}`

let dir: string
beforeEach(() => {
  dir = tempDir('i18n-extract')
})
afterEach(() => removeDir(dir))

// 注意：这里的 extract 是假的（printf 写文件），不是真的 lingui：真 lingui 要整套配置与源码，太慢。
// 它只复现 lingui 的这一个行为：条目搬进面板目录后 msgstr 是空的。携带逻辑本身（收、填）是真代码。
const fakeMove = (...ids: string[]) =>
  [
    `printf '%s\\n' 'msgid ""' 'msgstr ""' '' 'msgid "杂"' 'msgstr "misc"' > ${REST}`,
    `printf '%s\\n' 'msgid ""' 'msgstr ""' ${ids.map((id) => `'' 'msgid "${id}"' 'msgstr ""'`).join(' ')} > ${CHART}`,
  ].join(' && ')

describe('i18n:extract 带走译文（#1568）', () => {
  it('条目从大目录搬进面板目录、译文被 extract 留空：补回来（手动跑也一样）', () => {
    write(dir, REST, po(['杂', 'misc'], ['图新', 'chart new']))
    write(dir, CHART, po(['图旧', 'chart old']))
    const filled = extractCarrying(dir, fakeMove('图旧', '图新'))
    expect(filled).toBe(2)
    const chart = read(dir, CHART)
    expect(chart).toContain('msgid "图新"\nmsgstr "chart new"')
    expect(chart).toContain('msgid "图旧"\nmsgstr "chart old"')
  })

  it('没有译文可带的条目保持空，不编造；其他语言各带各的', () => {
    write(dir, REST, po(['杂', 'misc']))
    write(dir, ZH, po(['图新', '图新']))
    write(dir, CHART, po())
    const filled = extractCarrying(dir, fakeMove('图新'))
    expect(filled).toBe(0)
    expect(read(dir, CHART)).toContain('msgid "图新"\nmsgstr ""')
  })

  it('extract 命令失败：返回 -1，不动文件', () => {
    write(dir, REST, po(['杂', 'misc']))
    expect(extractCarrying(dir, 'false')).toBe(-1)
    expect(read(dir, REST)).toBe(po(['杂', 'misc']))
  })
})
