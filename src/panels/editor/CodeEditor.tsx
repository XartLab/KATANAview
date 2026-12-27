// SPDX-License-Identifier: AGPL-3.0-only
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { EditorState } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { MAX_SCRIPT_CHARS } from '../../analysis/script/definition'

const pine = StreamLanguage.define({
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
    if (stream.match(/^[\w.]+/)) return 'variableName'
    stream.next()
    return null
  },
})
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--signal-amber)' },
  { tag: tags.comment, color: 'var(--ink-300)', fontStyle: 'italic' },
  { tag: tags.string, color: 'var(--pnl-up)' },
  { tag: tags.number, color: 'var(--signal-amber)' },
  { tag: tags.function(tags.variableName), color: 'var(--ink-200)' },
])

export function CodeEditor({
  connect,
  value,
  label,
  onChange,
  problems,
  onLimit,
  onRun,
  onSave,
  onSymbol,
}: {
  connect: (editor: EditorView | null) => void
  value: string
  label: string
  onChange: (text: string) => void
  problems: Diagnostic[]
  onLimit: () => void
  onRun: () => void
  onSave: () => void
  onSymbol: (rename: boolean) => void
}) {
  const view = useRef<EditorView | null>(null)
  const parent = useRef<HTMLDivElement>(null)
  const actions = useRef({ onChange, onRun, onSave, onLimit, onSymbol })
  useLayoutEffect(() => {
    actions.current = { onChange, onRun, onSave, onLimit, onSymbol }
  })
  const initial = useRef(value)
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: parent.current!,
      doc: initial.current,
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        history(),
        bracketMatching(),
        highlightActiveLine(),
        pine,
        syntaxHighlighting(colors),
        EditorView.darkTheme.of(true),
        EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false' }),
        EditorState.changeFilter.of((tr) => {
          if (tr.newDoc.length <= MAX_SCRIPT_CHARS) return true
          queueMicrotask(() => actions.current.onLimit())
          return false
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) actions.current.onChange(update.state.doc.toString())
        }),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              actions.current.onRun()
              return true
            },
          },
          {
            key: 'Mod-s',
            run: () => {
              actions.current.onSave()
              return true
            },
          },
          {
            key: 'F12',
            run: () => {
              actions.current.onSymbol(false)
              return true
            },
          },
          {
            key: 'F2',
            run: () => {
              actions.current.onSymbol(true)
              return true
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
      ],
    })
    view.current = editor
    connect(editor)
    editor.focus()
    return () => {
      connect(null)
      view.current = null
      editor.destroy()
    }
  }, [label, connect])
  useEffect(() => {
    const editor = view.current
    if (editor) editor.dispatch(setDiagnostics(editor.state, problems))
  }, [problems, view])
  return <div className="kc-editor-area" ref={parent} />
}
