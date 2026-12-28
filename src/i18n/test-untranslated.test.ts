// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { findUntranslated } from './test-untranslated'

const entry = (msgid: string, msgstr: string, context?: string) =>
  `${context ? `msgctxt "${context}"\n` : ''}msgid "${msgid}"\nmsgstr "${msgstr}"\n`

describe('找出最终没译的条目', () => {
  it('带上下文的同名条目没译，不影响已译的那条', () => {
    expect([...findUntranslated({ a: `${entry('板块', 'Sector boards')}\n${entry('板块', '', '列头')}` })]).toEqual([])
  })

  it('几份目录有同一条时，按路径次序后面的算数', () => {
    expect([...findUntranslated({ b: entry('板块', 'Sector boards'), a: entry('板块', '') })]).toEqual([])
    expect([...findUntranslated({ b: entry('板块', ''), a: entry('板块', 'Sector boards') })]).toEqual(['板块'])
  })

  it('Windows 换行的空译文也认得', () => {
    expect([...findUntranslated({ a: entry('板块', '').replaceAll('\n', '\r\n') })]).toEqual(['板块'])
  })
})
