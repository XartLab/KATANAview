// SPDX-License-Identifier: AGPL-3.0-only
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentService, indentUnit } from '@codemirror/language'
import { lintGutter, lintKeymap, setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTuning } from '../kit/order/tuning'
import { codeView } from './code-view'
import { changeEditorView, useEditorView } from './editor-view'
import { pineAssist } from './pine-assist'
import { pineLanguage } from './pine-language'
import { knobMarks, useKnobMarks, type KnobPicker } from './knob-marks'
import { showTradeOrigin, tradeOriginMarks, type TradeOriginDecoration } from './trade-origin-marks'
import { showTuning, tuningMarks } from './tuning-marks'

/** 换行时跟上一行对齐；上一行是 if、for 或 `=>` 结尾就多缩四格（Pine 用四个空格分层）。 */
const indent = indentService.of((context, pos) => {
  const line = context.state.doc.lineAt(pos)
  const before = pos > line.from ? line.text.slice(0, pos - line.from) : ''
  const last = before.trim() || line.number === 1 ? before : context.state.doc.line(line.number - 1).text
  const width = /^ */.exec(last)![0].length
  return /^\s*(?:if|else|for|while|switch|type|enum)\b|=>\s*$/.test(last) ? width + 4 : width
})

/** 关掉标签再回来：光标、撤销记录和滚到哪都还在（只在这次打开里记）。 */
const left = new Map<string, { state: unknown; top: number }>()
const wrapLines = (on: boolean) => (on ? EditorView.lineWrapping : [])
const KEEP = { history: historyField }

export function CodeEditor({
  connect,
  value,
  label,
  onChange,
  problems,
  onRun,
  onSave,
  onSymbol,
  knobs,
  onCommands,
  onCursor,
  assist = true,
  memory,
  tradeOrigin = null,
}: {
  connect: (editor: EditorView | null) => void
  value: string
  label: string
  onChange: (text: string) => void
  problems: Diagnostic[]
  onRun: () => void
  onSave: () => void
  onSymbol: (rename: boolean) => void
  knobs?: KnobPicker | null
  onCommands: () => void
  onCursor?: (line: number, column: number) => void
  /** Pine 脚本才有补全和函数说明。 */
  assist?: boolean
  /** 记住光标和撤销用的名字；不给就不记。 */
  memory?: string
  /** 点选回测交易后联动高亮的进出场代码行。 */
  tradeOrigin?: (TradeOriginDecoration & { focusToken: object; scrollLine: number | null }) | null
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
      'Fold line': t`折起`,
      'Unfold line': t`展开`,
      'folded code': t`折起的代码`,
    }),
    [t],
  )
  const view = useRef<EditorView | null>(null)
  const parent = useRef<HTMLDivElement>(null)
  const look = useEditorView()
  const [wrapping] = useState(() => new Compartment())
  const [assisting] = useState(() => new Compartment())
  const assistant = useMemo(() => (assist ? pineAssist(look.suggest) : []), [assist, look.suggest])
  const first = useRef({ wrap: look.wrap, assistant })
  const wrapped = useRef(look.wrap)
  useLayoutEffect(() => {
    wrapped.current = look.wrap
  })
  const actions = useRef({ value, onChange, onRun, onSave, onSymbol, onCommands, onCursor })
  useLayoutEffect(() => {
    actions.current = { value, onChange, onRun, onSave, onSymbol, onCommands, onCursor }
  })
  useLayoutEffect(() => {
    const extensions = [
      lineNumbers(),
      lintGutter(),
      EditorState.phrases.of(phrases),
      indentUnit.of('    '),
      indent,
      assisting.of(first.current.assistant),
      wrapping.of(wrapLines(first.current.wrap)),
      codeView(phrases['folded code']),
      search({ top: true }),
      highlightSelectionMatches(),
      history(),
      bracketMatching(),
      knobMarks,
      tuningMarks,
      tradeOriginMarks,
      highlightActiveLine(),
      pineLanguage,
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
          key: 'Alt-z',
          run: () => {
            changeEditorView({ wrap: !wrapped.current })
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
    ]
    const doc = actions.current.value
    const before = memory === undefined ? undefined : left.get(memory)
    const same = (before?.state as { doc?: string } | undefined)?.doc === doc
    const editor = new EditorView({
      parent: parent.current!,
      state: same ? EditorState.fromJSON(before!.state, { extensions }, KEEP) : EditorState.create({ doc, extensions }),
    })
    if (same) editor.requestMeasure({ read: () => null, write: () => void (editor.scrollDOM.scrollTop = before!.top) })
    view.current = editor
    connect(editor)
    editor.focus()
    return () => {
      if (memory !== undefined) left.set(memory, { state: editor.state.toJSON(KEEP), top: editor.scrollDOM.scrollTop })
      connect(null)
      view.current = null
      editor.destroy()
    }
  }, [label, connect, hint, phrases, memory, assisting, wrapping])
  useEffect(() => {
    const editor = view.current
    if (editor) editor.dispatch(setDiagnostics(editor.state, problems))
  }, [problems, view])
  useEffect(() => {
    first.current = { wrap: look.wrap, assistant }
    view.current?.dispatch({ effects: [wrapping.reconfigure(wrapLines(look.wrap)), assisting.reconfigure(assistant)] })
  }, [look.wrap, assistant, wrapping, assisting])
  // 字号变了，行高要重量，光标和选中才不错位。
  useEffect(() => view.current?.requestMeasure(), [look.zoom])
  const tuning = useTuning(value)
  useEffect(() => {
    view.current?.dispatch({ effects: showTuning.of(tuning) })
  }, [tuning])
  useKnobMarks(view, knobs)
  const lastFocusToken = useRef<object | null>(null)
  useEffect(() => {
    const editor = view.current
    if (!editor) return
    const decoration = tradeOrigin
      ? {
          entryLines: tradeOrigin.entryLines,
          exitLines: tradeOrigin.exitLines,
          entryTag: tradeOrigin.entryTag,
          exitTag: tradeOrigin.exitTag,
        }
      : null
    const shouldScroll =
      tradeOrigin !== null &&
      tradeOrigin.focusToken !== lastFocusToken.current &&
      tradeOrigin.scrollLine !== null &&
      tradeOrigin.scrollLine >= 1 &&
      tradeOrigin.scrollLine <= editor.state.doc.lines
    lastFocusToken.current = tradeOrigin?.focusToken ?? null
    if (shouldScroll) {
      const targetLine = editor.state.doc.line(tradeOrigin.scrollLine!)
      editor.dispatch({
        selection: { anchor: targetLine.from },
        effects: [showTradeOrigin.of(decoration), EditorView.scrollIntoView(targetLine.from, { y: 'center' })],
      })
    } else {
      editor.dispatch({ effects: showTradeOrigin.of(decoration) })
    }
  }, [tradeOrigin])
  return (
    <>
      <span id={hint} className="kc-visually-hidden">
        {t`按 Tab 缩进；按 Esc 再按 Tab 离开编辑器。`}
      </span>
      <div
        className="kc-editor-area"
        data-empty={value.trim() === '' || undefined}
        data-ruler={look.ruler || undefined}
        style={{ '--kc-code-zoom': `${look.zoom}px` } as CSSProperties}
        ref={parent}
      />
    </>
  )
}
