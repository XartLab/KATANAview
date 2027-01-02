// SPDX-License-Identifier: AGPL-3.0-only
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  HighlightStyle,
  indentService,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react'
import { useTuning } from '../kit/order/tuning'
import { pineAssist } from './pine-assist'
import { pineEntry } from './pine-reference'
import { showTuning, tuningMarks } from './tuning-marks'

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

/** 换行时跟上一行对齐；上一行是 if、for 或 `=>` 结尾就多缩四格（Pine 用四个空格分层）。 */
const indent = indentService.of((context, pos) => {
  const line = context.state.doc.lineAt(pos)
  const before = pos > line.from ? line.text.slice(0, pos - line.from) : ''
  const last = before.trim() || line.number === 1 ? before : context.state.doc.line(line.number - 1).text
  const width = /^ */.exec(last)![0].length
  return /^\s*(?:if|else|for|while|switch|type|enum)\b|=>\s*$/.test(last) ? width + 4 : width
})

export function CodeEditor({
  connect,
  value,
  label,
  onChange,
  problems,
  onRun,
  onSave,
  onSymbol,
  onCommands,
  onCursor,
  assist = true,
}: {
  connect: (editor: EditorView | null) => void
  value: string
  label: string
  onChange: (text: string) => void
  problems: Diagnostic[]
  onRun: () => void
  onSave: () => void
  onSymbol: (rename: boolean) => void
  onCommands: () => void
  onCursor?: (line: number, column: number) => void
  /** Pine 脚本才有补全和函数说明。 */
  assist?: boolean
}) {
  const { t } = useLingui()
  // Tab 在编辑器里是缩进；离开靠 CodeMirror 自带的做法（按 Esc 后两秒内的 Tab 交还给浏览器），这里说给读屏器听。
  const hint = useId()
  const phrases = useMemo(
    () => ({
      Find: t`查找`,
      Replace: t`替换成`,
      next: t`下一个`,
      previous: t`上一个`,
      all: t`全选`,
      'match case': t`分大小写`,
      regexp: t`正则`,
      'by word': t`整个词`,
      replace: t`替换`,
      'replace all': t`全部替换`,
      close: t`关闭`,
      'Go to line': t`跳到第几行`,
      go: t`跳转`,
      Diagnostics: t`问题`,
      'No diagnostics': t`没有问题`,
      Completions: t`补全`,
      'current match': t`当前`,
      'replaced $ matches': t`换了 $ 处`,
      'replaced match on line $': t`换了第 $ 行的一处`,
      'on line': t`在第几行`,
    }),
    [t],
  )
  const view = useRef<EditorView | null>(null)
  const parent = useRef<HTMLDivElement>(null)
  const actions = useRef({ value, onChange, onRun, onSave, onSymbol, onCommands, onCursor })
  useLayoutEffect(() => {
    actions.current = { value, onChange, onRun, onSave, onSymbol, onCommands, onCursor }
  })
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: parent.current!,
      doc: actions.current.value,
      extensions: [
        lineNumbers(),
        lintGutter(),
        EditorState.phrases.of(phrases),
        indentUnit.of('    '),
        indent,
        assist ? pineAssist() : [],
        search({ top: true }),
        highlightSelectionMatches(),
        history(),
        bracketMatching(),
        tuningMarks,
        highlightActiveLine(),
        pine,
        syntaxHighlighting(colors),
        EditorView.darkTheme.of(true),
        EditorView.contentAttributes.of({ 'aria-label': label, 'aria-describedby': hint, spellcheck: 'false' }),
        EditorView.domEventHandlers({
          // 右键点在选中的字外面：光标先跟过去，菜单里的「跳到定义」才对得上。
          contextmenu(event, editor) {
            const at = editor.posAtCoords({ x: event.clientX, y: event.clientY })
            const { from, to } = editor.state.selection.main
            if (at !== null && (at < from || at > to)) editor.dispatch({ selection: { anchor: at } })
            return false
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) actions.current.onChange(update.state.doc.toString())
          if (update.docChanged || update.selectionSet) {
            const { head } = update.state.selection.main
            const line = update.state.doc.lineAt(head)
            actions.current.onCursor?.(line.number, head - line.from + 1)
          }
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
            key: 'F1',
            run: () => {
              actions.current.onCommands()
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
          ...searchKeymap,
          ...lintKeymap,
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
  }, [label, connect, hint, phrases, assist])
  useEffect(() => {
    const editor = view.current
    if (editor) editor.dispatch(setDiagnostics(editor.state, problems))
  }, [problems, view])
  const tuning = useTuning(value)
  useEffect(() => {
    view.current?.dispatch({ effects: showTuning.of(tuning) })
  }, [tuning])
  return (
    <>
      <span id={hint} className="kc-visually-hidden">
        {t`按 Tab 缩进；按 Esc 再按 Tab 离开编辑器。`}
      </span>
      <div className="kc-editor-area" data-empty={value.trim() === '' || undefined} ref={parent} />
    </>
  )
}
