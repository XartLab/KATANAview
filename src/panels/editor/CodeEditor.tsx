// SPDX-License-Identifier: AGPL-3.0-only
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useLayoutEffect, useRef } from 'react'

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
  onRun,
  onSave,
  onSymbol,
}: {
  connect: (editor: EditorView | null) => void
  value: string
  label: string
  onChange: (text: string) => void
  problems: Diagnostic[]
  onRun: () => void
  onSave: () => void
  onSymbol: (rename: boolean) => void
}) {
  const { t } = useLingui()
  // Tab 在编辑器里是缩进；离开靠 CodeMirror 自带的做法（按 Esc 后两秒内的 Tab 交还给浏览器），这里说给读屏器听。
  const hint = useId()
  const view = useRef<EditorView | null>(null)
  const parent = useRef<HTMLDivElement>(null)
  const actions = useRef({ value, onChange, onRun, onSave, onSymbol })
  useLayoutEffect(() => {
    actions.current = { value, onChange, onRun, onSave, onSymbol }
  })
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: parent.current!,
      doc: actions.current.value,
      extensions: [
        lineNumbers(),
        EditorView.lineWrapping,
        history(),
        bracketMatching(),
        highlightActiveLine(),
        pine,
        syntaxHighlighting(colors),
        EditorView.darkTheme.of(true),
        EditorView.contentAttributes.of({ 'aria-label': label, 'aria-describedby': hint, spellcheck: 'false' }),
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
  }, [label, connect, hint])
  useEffect(() => {
    const editor = view.current
    if (editor) editor.dispatch(setDiagnostics(editor.state, problems))
  }, [problems, view])
  return (
    <>
      <span id={hint} className="kc-visually-hidden">
        {t`按 Tab 缩进；按 Esc 再按 Tab 离开编辑器。`}
      </span>
      <div className="kc-editor-area" ref={parent} />
    </>
  )
}
