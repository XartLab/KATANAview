// SPDX-License-Identifier: AGPL-3.0-only
import { codeFolding, foldGutter, foldKeymap, foldService } from '@codemirror/language'
import { EditorState, type Extension, type Text } from '@codemirror/state'
import { crosshairCursor, drawSelection, keymap, rectangularSelection } from '@codemirror/view'

const depth = (text: string) => text.length - text.trimStart().length

/** 一行下面缩进更深的那几行（中间的空行算在里面，末尾的不算）能折起来；没有就是 null。 */
export function foldRange(doc: Text, number: number): { from: number; to: number } | null {
  const head = doc.line(number)
  if (!head.text.trim()) return null
  let end = number
  for (let n = number + 1; n <= doc.lines; n++) {
    const { text } = doc.line(n)
    if (!text.trim()) continue
    if (depth(text) <= depth(head.text)) break
    end = n
  }
  return end > number ? { from: head.to, to: doc.line(end).to } : null
}

/** 照 TradingView：缩进的块能折；Alt 加点多放几个光标，Alt 拖出一列，Ctrl+D 选下一个同样的词。 */
export const codeView = (foldLabel: string): Extension => [
  foldService.of((state, from) => foldRange(state.doc, state.doc.lineAt(from).number)),
  codeFolding({
    placeholderDOM: (_view, onclick) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'cm-foldPlaceholder'
      button.textContent = '⋯'
      button.ariaLabel = foldLabel
      button.onclick = onclick
      return button
    },
  }),
  foldGutter({ openText: '⌄', closedText: '›' }),
  keymap.of(foldKeymap),
  EditorState.allowMultipleSelections.of(true),
  drawSelection(),
  rectangularSelection(),
  crosshairCursor(),
]
