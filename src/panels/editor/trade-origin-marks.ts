// SPDX-License-Identifier: AGPL-3.0-only
import { StateEffect, StateField, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

export type TradeOriginDecoration = {
  entryLines: readonly number[]
  exitLines: readonly number[]
  entryTag: string
  exitTag: string
}

class TradeTag extends WidgetType {
  readonly role: 'entry' | 'exit'
  readonly label: string
  constructor(role: 'entry' | 'exit', label: string) {
    super()
    this.role = role
    this.label = label
  }
  override eq(other: TradeTag) {
    return other.role === this.role && other.label === this.label
  }
  toDOM() {
    const badge = document.createElement('span')
    badge.className = `kc-trade-tag kc-trade-tag-${this.role}`
    badge.dataset.tradeOrigin = this.role
    badge.textContent = this.label
    return badge
  }
}

export const showTradeOrigin = StateEffect.define<TradeOriginDecoration | null>()

export const tradeOriginMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = transaction.docChanged ? marks.map(transaction.changes) : marks
    for (const effect of transaction.effects) {
      if (!effect.is(showTradeOrigin)) continue
      const spec = effect.value
      if (!spec) {
        next = Decoration.none
        continue
      }
      const doc = transaction.state.doc
      const ranges: Range<Decoration>[] = []
      const entrySet = new Set(spec.entryLines)
      const exitSet = new Set(spec.exitLines)
      const allLines = [...new Set([...spec.entryLines, ...spec.exitLines])]
        .filter((n) => n >= 1 && n <= doc.lines)
        .sort((a, b) => a - b)

      for (const lineNo of allLines) {
        const line = doc.line(lineNo)
        const isEntry = entrySet.has(lineNo)
        const isExit = exitSet.has(lineNo)
        const role = isEntry ? 'entry' : 'exit'
        const cls =
          isEntry && isExit
            ? 'kc-trade-line kc-trade-line-entry kc-trade-line-exit'
            : isEntry
              ? 'kc-trade-line kc-trade-line-entry'
              : 'kc-trade-line kc-trade-line-exit'
        ranges.push(
          Decoration.line({
            attributes: {
              class: cls,
              'data-trade-origin': role,
            },
          }).range(line.from),
        )
        if (isEntry) {
          ranges.push(
            Decoration.widget({
              widget: new TradeTag('entry', spec.entryTag),
              side: 1,
            }).range(line.to),
          )
        }
        if (isExit) {
          ranges.push(
            Decoration.widget({
              widget: new TradeTag('exit', spec.exitTag),
              side: 1,
            }).range(line.to),
          )
        }
      }
      next = Decoration.set(ranges, true)
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})
