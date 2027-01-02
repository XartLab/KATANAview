// SPDX-License-Identifier: AGPL-3.0-only
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, type RefObject } from 'react'
import { findKnobs, spotsOf } from '../../analysis/pine/knobs'
import { usePanelHost } from '../kit/host'
import { closePaths, openPaths, type Spot } from '../kit/order/paths'
import { useStrategyRuns } from '../kit/order/strategy-runs'

// 代码里能换成别的数的地方：点一下，图上散开它的每一条走法。

const showKnobs = StateEffect.define<readonly { start: number; end: number }[]>()

export const knobMarks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = transaction.docChanged ? Decoration.none : marks
    for (const effect of transaction.effects)
      if (effect.is(showKnobs))
        next = Decoration.set(
          effect.value.map(({ start, end }, index) =>
            Decoration.mark({ class: 'kc-knob', attributes: { 'data-knob': String(index) } }).range(start, end),
          ),
          true,
        )
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** 点中的是第几个；null 是点在别处，或者改了字。 */
export type KnobPicker = { spots: readonly Spot[]; pick: (index: number | null) => void }

/** 编辑器开着的脚本正在图上跑，它里面能拧的数就能点。 */
export function useKnobPicker(script: string): KnobPicker | null {
  const runs = useStrategyRuns()
  const host = usePanelHost()
  const layers = useSelector(host.store, (state) => state.workspace.workspaces)
    .flatMap(({ layout }) => layout.panes.flatMap(({ widgets }) => widgets))
    .flatMap(({ id, config }) =>
      config.layers.flatMap((layer) => (layer.script === script ? [`${id}/${layer.id}`] : [])),
    )
  const run = runs.find(
    (item) => item.pineMarket && item.status.kind === 'done' && layers.includes(`${item.chartId}/${item.layerId}`),
  )
  const pine = run?.pineScript
  const knobs = useMemo(() => {
    // 要别的品种行情的脚本，没法在这一段上重跑。
    if (!pine || /\brequest\s*\./.test(pine.source)) return []
    const all = findKnobs(pine.source, pine.schema, pine.inputs)
    return spotsOf(script.replace(/\r\n?/g, '\n'), pine.schema, all).flatMap((spot, i) =>
      spot ? [{ knob: all[i]!, spot: { start: spot.start, end: spot.end } }] : [],
    )
  }, [pine, script])
  return useMemo(() => {
    if (!run) return null
    const code = script.replace(/\r\n?/g, '\n')
    return {
      spots: knobs.map(({ spot }) => spot),
      pick(index) {
        const picked = index === null ? undefined : knobs[index]
        if (picked) void openPaths(run, code, picked.knob, picked.spot)
        else closePaths()
      },
    }
  }, [knobs, run, script])
}

export function useKnobMarks(view: RefObject<EditorView | null>, picker: KnobPicker | null | undefined) {
  useEffect(() => {
    view.current?.dispatch({ effects: showKnobs.of(picker?.spots ?? []) })
  }, [picker, view])
  useEffect(() => {
    const dom = view.current?.contentDOM
    if (!dom || !picker) return
    const onClick = (event: MouseEvent) => {
      const index = (event.target as Element).closest<HTMLElement>('[data-knob]')?.dataset.knob
      picker.pick(index === undefined ? null : Number(index))
    }
    const onInput = () => picker.pick(null)
    dom.addEventListener('click', onClick)
    dom.addEventListener('input', onInput)
    return () => {
      dom.removeEventListener('click', onClick)
      dom.removeEventListener('input', onInput)
    }
  }, [picker, view])
}
