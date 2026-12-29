// SPDX-License-Identifier: AGPL-3.0-only
import { studyDef } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import type { Layer } from '../../../workspace/model'
import { layerDef, layerInputs, pendingNote, studySpecs } from './studies'

// 指标库升级时上游删掉了 rma：以前存下的图层还在，图照常打开，图例和参数窗说清楚它没了。
const layer = (id: string, ref: string): Layer => ({ id, ref, hidden: false })

describe('指标库里去掉了的指标（rma）', () => {
  it('不进引擎、不影响同图的别的指标，参数窗写明可以移除', () => {
    const layers = [layer('a', 'rma'), layer('b', 'smma')]
    expect(studyDef('rma')).toBeUndefined()
    expect(layerDef(layers[0]!)).toBeUndefined()
    expect(studySpecs(layers).map((spec) => spec.id)).toEqual(['b'])
    expect(layerInputs(layers[0]!)).toBe(pendingNote())
    expect(pendingNote()).toContain('没有这个指标')
  })
})
