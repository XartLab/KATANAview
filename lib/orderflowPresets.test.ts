// orderflowPresets.ts 覆盖：≥5 内置 preset + 与 WORKSPACE_TEMPLATES 归并（不留两套）。
import { describe, expect, it } from 'vitest'
import {
  DOM_PRESETS,
  FOOTPRINT_PRESETS,
  HEATMAP_PRESETS,
  ORDERFLOW_WORKSPACE_PRESETS,
  TAPE_PRESETS,
} from './orderflowPresets'
import { WORKSPACE_TEMPLATES } from './workspace-templates'

describe('ORDERFLOW_WORKSPACE_PRESETS', () => {
  it('has at least 5 built-in workspace presets, per issue #10 acceptance criteria', () => {
    expect(ORDERFLOW_WORKSPACE_PRESETS.length).toBeGreaterThanOrEqual(5)
  })

  it('includes all 5 named presets from the issue spec', () => {
    const ids = ORDERFLOW_WORKSPACE_PRESETS.map((p) => p.id)
    expect(ids).toEqual(
      expect.arrayContaining([
        'atas_scalping_default',
        'atas_footprint_focus',
        'atas_dom_focus',
        'katana_replay_review',
        'katana_paper_trading',
      ]),
    )
  })

  it('every preset has a non-empty panels array and a layout item for every panel container', () => {
    for (const preset of ORDERFLOW_WORKSPACE_PRESETS) {
      expect(preset.panels.length).toBeGreaterThan(0)
      const containerIds = new Set(preset.panels.map((p) => p.containerId))
      const layoutIds = new Set(preset.layout.map((l) => l.i))
      expect(layoutIds).toEqual(containerIds)
    }
  })

  it('merges into WORKSPACE_TEMPLATES without a parallel/duplicate registry', () => {
    const templateIds = new Set(WORKSPACE_TEMPLATES.map((t) => t.id))
    for (const preset of ORDERFLOW_WORKSPACE_PRESETS) {
      expect(templateIds.has(preset.id)).toBe(true)
    }
  })

  it('every preset id is unique within WORKSPACE_TEMPLATES (no id collisions from the merge)', () => {
    const ids = WORKSPACE_TEMPLATES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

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
