// 订单流具名配置快照；Workspace 模板目录由 workspace-template-catalog.test.ts 覆盖。
import { describe, expect, it } from 'vitest'
import { DOM_PRESETS, FOOTPRINT_PRESETS, HEATMAP_PRESETS, TAPE_PRESETS } from './orderflowPresets'

describe('sub-presets (Dom/Footprint/Heatmap/Tape)', () => {
  it('each sub-preset category has at least one entry with a unique id', () => {
    for (const list of [DOM_PRESETS, FOOTPRINT_PRESETS, HEATMAP_PRESETS, TAPE_PRESETS]) {
      expect(list.length).toBeGreaterThan(0)
      expect(new Set(list.map((p) => p.id)).size).toBe(list.length)
    }
  })

  it('heatmap preset intensities stay within the [0,1] range', () => {
    for (const preset of HEATMAP_PRESETS) {
      expect(preset.intensity).toBeGreaterThanOrEqual(0)
      expect(preset.intensity).toBeLessThanOrEqual(1)
    }
  })
})
