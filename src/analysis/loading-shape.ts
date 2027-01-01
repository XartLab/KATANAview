// SPDX-License-Identifier: AGPL-3.0-only
import type { SkeletonShape } from '@katana-ui/react'
import type { AnalysisDefinition } from './definition'

// 一格还在取数时画什么影子：照它装的件的名字认，不列工具名单，加了新工具不用来这里登记。
// 顺序就是先后：一格里又有图又有表，按图画。
const SHAPES: readonly (readonly [RegExp, SkeletonShape])[] = [
  [/Quadrant|Scatter|Radar/, 'dots'],
  [/Series|Candles|Intraday|Curves|Sparkline|Plot|History|Forecast|Cycle|FocusView|DeskFocus/, 'line'],
  [/Bar$|Histogram|Outcome|Calendar|Treemap/, 'bars'],
]

export function loadingShape(definition: AnalysisDefinition | null): SkeletonShape {
  const names = (definition?.components ?? []).map((item) => item.component)
  return SHAPES.find(([name]) => names.some((item) => name.test(item)))?.[1] ?? 'rows'
}
