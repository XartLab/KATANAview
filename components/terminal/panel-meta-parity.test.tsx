import { describe, expect, it } from 'vitest'
import { PANEL_SPECS as PANEL_DATA, PANEL_META, type PanelType } from '@/lib/panel-meta'
import { COMPONENT_SPECS, PANEL_SPECS } from './panel-registry'

// CERE-505 把 type/meta/commands/quoteBound/multiInstance 抽到 lib/panel-meta.ts 作为真源，
// 但各面板组件文件里的副本还在（合成时被 lib 覆盖）。这里钉住两边不漂移：
// 有人只改组件文件里的 quoteBound / minW 而忘了 lib，这条测试先红。

const META_KEYS = ['meta', 'commands', 'quoteBound', 'multiInstance'] as const

describe('panel-meta parity (lib 真源 vs 组件副本)', () => {
  it('lib 与组件清单覆盖同一组面板类型', () => {
    const libTypes = PANEL_DATA.map((spec) => spec.type).sort()
    const componentTypes = (Object.keys(COMPONENT_SPECS) as PanelType[]).sort()
    expect(componentTypes).toEqual(libTypes)
  })

  it.each(PANEL_DATA.map((spec) => [spec.type, spec] as const))('%s：组件副本与 lib 元数据一致', (type, libSpec) => {
    const componentSpec = COMPONENT_SPECS[type] as Record<string, unknown>
    for (const key of META_KEYS) {
      if (key in componentSpec) expect(componentSpec[key], `${type}.${key}`).toEqual(libSpec[key])
    }
  })

  it('合成后的 PANEL_SPECS 以 lib 为准且 PANEL_META 与之同源', () => {
    for (const spec of PANEL_SPECS) {
      const libSpec = PANEL_DATA.find((entry) => entry.type === spec.type)
      expect(libSpec, spec.type).toBeDefined()
      expect(spec.meta).toEqual(libSpec!.meta)
      expect(spec.quoteBound).toBe(libSpec!.quoteBound)
      expect(spec.multiInstance).toBe(libSpec!.multiInstance)
      expect(PANEL_META[spec.type]).toEqual(libSpec!.meta)
      expect(typeof spec.component).toBe('function')
    }
  })
})
