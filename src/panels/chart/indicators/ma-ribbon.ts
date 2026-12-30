// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyDef, StudyOutput } from '@katanaview/chart'
import { MA_CROSS_SCRIPT } from '../../../analysis/script/examples'
import { withOpacity } from '../../../analysis/script/study'
import { chartColors, token } from '../appearance/css-token'

export const maExample = JSON.stringify(MA_CROSS_SCRIPT)

/** 只装饰图表副本，脚本和回测继续共用原来的两列 EMA。 */
export function ribbonOutput(output: StudyOutput, ink: string, up: string, down: string): StudyOutput {
  const [fast, slow] = output.plots
  if (!fast || !slow) return output
  const high = []
  const low = []
  const dots = []
  let previous: number | null = null
  for (let index = 0; index < fast.values.length; index++) {
    const a = fast.values[index]
    const b = slow.values[index]
    if (a === null || b === null) {
      high.push(null)
      low.push(null)
      previous = null
      continue
    }
    high.push(Math.max(a, b))
    low.push(Math.min(a, b))
    const diff = a - b
    if (previous !== null && ((previous <= 0 && diff > 0) || (previous >= 0 && diff < 0))) {
      const fraction = previous / (previous - diff)
      const before = slow.values[index - 1]!
      dots.push({ index, price: before + (b - before) * fraction, color: diff > 0 ? up : down, size: 8 })
    }
    previous = diff
  }
  return {
    ...output,
    plots: [
      { ...fast, width: 2, color: fast.color === MA_CROSS_SCRIPT.outputs[0].color ? ink : fast.color },
      {
        ...slow,
        width: 1,
        color: slow.color === MA_CROSS_SCRIPT.outputs[1].color ? withOpacity(ink, 0.55) : slow.color,
      },
    ],
    anchors: [
      { ...fast, key: 'high', values: high },
      { ...fast, key: 'low', values: low },
    ],
    bands: [
      { upper: 'high', lower: slow.key, color: withOpacity(up, 0.14) },
      { upper: slow.key, lower: 'low', color: withOpacity(down, 0.14) },
    ],
    marks: { dots },
  }
}

export function withMaRibbon(def: StudyDef, element: Element | undefined): StudyDef {
  const ink = token('--ink-100', '#ede6d6')
  let colors: { up: string; down: string } | undefined
  let previous: StudyOutput | undefined
  let decorated: StudyOutput
  return {
    ...def,
    compute(bars, inputs, env) {
      const output = def.compute(bars, inputs, env)
      if (output !== previous) {
        previous = output
        // 换品种时等图表挂上新的涨跌配色再取色。
        colors ??= chartColors(element)
        decorated = ribbonOutput(output, ink, colors.up, colors.down)
      }
      return decorated
    },
  }
}
