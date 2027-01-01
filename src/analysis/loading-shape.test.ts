// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { AnalysisDefinition } from './definition'
import { loadingShape } from './loading-shape'

const made = (...names: string[]) =>
  ({
    title: '',
    components: names.map((component, id) => ({ id: String(id), component })),
  }) as unknown as AnalysisDefinition

describe('取数时画的影子', () => {
  it('跟着格子里装的件走', () => {
    expect(loadingShape(made('Column', 'BoardQuadrant', 'Text'))).toBe('dots')
    expect(loadingShape(made('Column', 'EmotionCurves'))).toBe('line')
    expect(loadingShape(made('Row', 'Histogram'))).toBe('bars')
  })
  it('又有图又有表按图画，认不出就画行', () => {
    expect(loadingShape(made('Table', 'Series'))).toBe('line')
    expect(loadingShape(made('Column', 'Table'))).toBe('rows')
    expect(loadingShape(null)).toBe('rows')
  })
})
