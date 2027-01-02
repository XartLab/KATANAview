// SPDX-License-Identifier: AGPL-3.0-only
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { Tuning } from '../kit/order/tuning'

// 地形上能拧的数在代码里划一道线；拖着试的时候，旧数变淡，新数跟在后面。

class Trying extends WidgetType {
  readonly value: number
  constructor(value: number) {
    super()
    this.value = value
  }
  override eq(other: Trying) {
    return other.value === this.value
  }
  toDOM() {
    const element = document.createElement('span')
    element.className = 'kc-tuning-next'
    element.textContent = String(this.value)
    return element
  }
}

export const showTuning = StateEffect.define<Tuning | null>()

export const tuningMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = transaction.docChanged ? Decoration.none : marks
    for (const effect of transaction.effects) {
      if (!effect.is(showTuning)) continue
      const spots = [...(effect.value?.spots ?? [])].sort((a, b) => a.start - b.start)
      next = Decoration.set(
        spots.flatMap(({ start, end, trying }) => [
          Decoration.mark({ class: trying === null ? 'kc-tuning' : 'kc-tuning kc-tuning-old' }).range(start, end),
          ...(trying === null ? [] : [Decoration.widget({ widget: new Trying(trying), side: 1 }).range(end)]),
        ]),
      )
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})
