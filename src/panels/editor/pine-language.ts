// SPDX-License-Identifier: AGPL-3.0-only
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'
import { pineEntry } from './pine-reference'

const pine = StreamLanguage.define({
  languageData: { commentTokens: { line: '//' } },
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match('//')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^(?:"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?)/)) return 'string'
    if (stream.match(/^\d+(?:\.\d+)?/)) return 'number'
    if (
      stream.match(
        /^(?:if|else|for|to|while|switch|var|varip|true|false|na|and|or|not|int|float|bool|string|type|import|export|method|break|continue)\b/,
      )
    )
      return 'keyword'
    if (stream.match(/^[\w.]+(?=\s*\()/)) return 'variableName.function'
    const name = stream.match(/^[\w.]+/)
    if (Array.isArray(name)) return pineEntry(name[0], false) ? 'atom' : 'variableName'
    stream.next()
    return null
  },
})
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--signal-amber)' },
  { tag: tags.comment, color: 'var(--ink-300)', fontStyle: 'italic' },
  { tag: tags.string, color: 'var(--signal-green)' },
  { tag: tags.number, color: 'var(--signal-orange)' },
  { tag: tags.atom, color: 'var(--series-3)' },
  { tag: tags.function(tags.variableName), color: 'var(--signal-blue)' },
])

/** Pine 的分词和配色：编辑区、历史版本对比用同一份。 */
export const pineLanguage: Extension = [pine, syntaxHighlighting(colors)]
