import { describe, expect, it } from 'vitest'
import { LAUNCHPAD_GROUPS } from './command-bar'
import { PANEL_SPECS } from './panel-registry'

describe('terminal launchpad', () => {
  it('exposes every registered workbench category without duplicate entries', () => {
    expect(LAUNCHPAD_GROUPS.map((group) => group.label)).toEqual(['市场', '资产', '研究', '交易', '量化'])
    const registered = new Set(PANEL_SPECS.map((spec) => spec.type))
    const listed = LAUNCHPAD_GROUPS.flatMap((group) => group.types)
    expect(listed).toHaveLength(PANEL_SPECS.length)
    expect(new Set(listed).size).toBe(listed.length)
    expect(listed.every((type) => registered.has(type))).toBe(true)
  })
})
