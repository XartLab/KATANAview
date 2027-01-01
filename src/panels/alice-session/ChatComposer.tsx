// SPDX-License-Identifier: AGPL-3.0-only
import { AuiIf, ComposerPrimitive, useAui, useAuiState } from '@assistant-ui/react'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Compartment, EditorState, StateField, Transaction } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, keymap, placeholder as hint, type DecorationSet } from '@codemirror/view'
import { useLingui } from '@lingui/react/macro'
import { ArrowUp, Square } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { draftFor, draftInput, takeDraft, useDraft } from '../kit/ask-agent'
import { type PanelRef, panelRefLabel, splitPanelRefs } from './panel-ref-text'
import { usePanelHost } from '../kit/host'

// 文档和发送内容共用原文，替换装饰只改变显示。移动光标和删除都把链接视作整体。
class RefWidget extends WidgetType {
  readonly ref: PanelRef
  readonly reveal: (ref: PanelRef) => void
  constructor(ref: PanelRef, reveal: (ref: PanelRef) => void) {
    super()
    this.ref = ref
    this.reveal = reveal
  }
  toDOM(view: EditorView) {
    const el = view.dom.ownerDocument.createElement('a')
    el.href = '#'
    el.className = 'kc-chat-ref'
    el.textContent = panelRefLabel(this.ref)
    if (this.ref.snapshot) el.setAttribute('aria-description', this.ref.snapshot)
    el.addEventListener('mousedown', (event) => event.preventDefault())
    el.addEventListener('click', (event) => {
      event.preventDefault()
      this.reveal(this.ref)
    })
    return el
  }
}

function references(reveal: (ref: PanelRef) => void) {
  const decorate = (state: EditorState) => {
    const text = state.doc.toString()
    if (!text.includes('@{')) return Decoration.none
    let offset = 0
    const ranges = []
    for (const seg of splitPanelRefs(text)) {
      const from = offset
      offset += seg.kind === 'text' ? seg.text.length : seg.raw.length
      if (seg.kind === 'ref')
        ranges.push(Decoration.replace({ widget: new RefWidget(seg.ref, reveal) }).range(from, offset))
    }
    return Decoration.set(ranges)
  }
  return StateField.define<DecorationSet>({
    create: decorate,
    update: (decos, tr) => (tr.docChanged ? decorate(tr.state) : decos),
    provide: (field) => [
      EditorView.decorations.from(field),
      EditorView.atomicRanges.of((view) => view.state.field(field)),
    ],
  })
}

const attrs = new Compartment()
const promptAttributes = (label: string, placeholder: string) => [
  hint(placeholder),
  EditorView.contentAttributes.of({ 'aria-label': label, 'data-agent-input': '', spellcheck: 'false' }),
]

export function ChatComposer({
  placeholder,
  waiting = false,
  panelId,
  recipient,
  conversation,
  onError,
}: {
  placeholder: string
  waiting?: boolean
  panelId: string
  recipient: string | undefined
  conversation: string
  onError: (message: string | null) => void
}) {
  const { t } = useLingui()
  const label = t`给 Agent 的话`
  const aui = useAui()
  const host = usePanelHost()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const actions = useRef({ aui, waiting, onError })
  useLayoutEffect(() => {
    actions.current = { aui, waiting, onError }
  })
  const text = useAuiState((s) => s.thread.composer.text)
  const draft = useDraft(panelId)
  useLayoutEffect(() => {
    const parent = hostRef.current!
    const composer = () => actions.current.aui.composer()
    const refs = references((ref) => {
      void host
        .revealWidget(ref.workspaceId, ref.widgetId, ref.kind)
        .then((result) => actions.current.onError(result.ok ? null : result.message))
    })
    const extensions = [
      EditorView.lineWrapping,
      history(),
      refs,
      attrs.of([]),
      keymap.of([
        {
          key: 'Enter',
          run: (editor) => {
            if (editor.composing) return false
            if (!actions.current.waiting && editor.state.doc.toString().trim()) composer().send()
            return true
          },
        },
        ...historyKeymap,
        ...defaultKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        const next = update.state.doc.toString()
        if (composer().getState().text !== next) composer().setText(next)
      }),
    ]
    const doc = composer().getState().text
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc, selection: { anchor: doc.length }, extensions }),
    })
    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [host, conversation])
  useLayoutEffect(() => {
    const view = viewRef.current!
    view.dispatch({ effects: attrs.reconfigure(promptAttributes(label, placeholder)) })
  }, [label, placeholder, conversation, host])
  useLayoutEffect(() => {
    const view = viewRef.current!
    const value = aui.composer().getState().text
    if (value !== view.state.doc.toString()) {
      const doc = view.state.toText(value)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: doc },
        selection: { anchor: doc.length },
        annotations: Transaction.addToHistory.of(false),
      })
    }
  }, [aui, text, conversation])
  useLayoutEffect(() => {
    if (!draft || draftFor(panelId)?.id !== draft.id) return
    const view = viewRef.current!
    let pos = draft.point ? view.posAtCoords(draft.point, false) : view.state.selection.main.head
    // 在链接上松手也不能切开传给 Agent 的定位串，取离指针较近的一边。
    if (draft.point) {
      const { x, y } = draft.point
      const hit = view.dom.ownerDocument.elementFromPoint(x, y)?.closest('.kc-chat-ref')
      if (hit && view.dom.contains(hit)) {
        const box = hit.getBoundingClientRect()
        pos = view.posAtDOM(
          hit.parentNode!,
          Array.prototype.indexOf.call(hit.parentNode!.childNodes, hit) + Number(x >= box.left + box.width / 2),
        )
      }
    }
    const value = draftInput('', draft)
    const separate = value.includes('\n') && pos > 0 && view.state.doc.lineAt(pos).from !== pos
    const insert = view.state.toText(separate ? '\n' + value : value)
    view.dispatch({
      changes: { from: pos, insert },
      selection: { anchor: pos + insert.length },
      scrollIntoView: true,
      userEvent: 'input.drop',
    })
    takeDraft(panelId, draft.id)
    view.focus()
  }, [draft, panelId])
  return (
    <ComposerPrimitive.Root
      className="kc-chat-composer"
      onSubmit={(event) => {
        if (waiting) event.preventDefault()
      }}
    >
      <div ref={hostRef} className="kc-chat-input" />
      <div className="kc-chat-composer-row">
        <span className="kc-chat-hint">{recipient ? t`发给 ${recipient} · MCP` : t`回车发送 · Shift+回车换行`}</span>
        <AuiIf condition={(state) => state.thread.isRunning}>
          <ComposerPrimitive.Cancel
            className="kc-chat-send is-stop"
            aria-label={t`停止`}
            title={t({ message: '停止这一轮', context: 'tooltip' })}
          >
            <Square aria-hidden="true" />
          </ComposerPrimitive.Cancel>
        </AuiIf>
        <AuiIf condition={(state) => !state.thread.isRunning}>
          <ComposerPrimitive.Send
            className="kc-chat-send"
            aria-label={t`发送`}
            title={t({ message: '发送', context: 'tooltip' })}
            disabled={waiting}
          >
            <ArrowUp aria-hidden="true" />
          </ComposerPrimitive.Send>
        </AuiIf>
      </div>
    </ComposerPrimitive.Root>
  )
}
