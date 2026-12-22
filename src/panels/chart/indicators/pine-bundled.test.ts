// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { BUNDLED_SOURCES, loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { indicatorDef, INDICATORS } from './indicators'
import { bundledPineSource, PINE_BUNDLED } from './pine-bundled'

const wasm = readFileSync(new URL('../../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

describe('自带的 Pine 指标在指标库里', () => {
  it('跟引擎交回的清单一一对应：id、画在哪', async () => {
    const pine = await loadPine(wasm)
    const list = pine.bundled()
    expect(PINE_BUNDLED.map((item) => item.id).sort()).toEqual(list.map((item) => item.id).sort())
    for (const item of list) {
      const info = PINE_BUNDLED.find((entry) => entry.id === item.id)!
      expect(info.overlay, item.id).toBe(item.overlay)
      expect(bundledPineSource(info.ref), item.id).toBe(item.source)
    }
  })

  it('每个都有中文名、说明和完整的说明，归在技术指标，名字里标着 Pine', () => {
    for (const info of PINE_BUNDLED) {
      const item = indicatorDef(info.ref)
      expect(item, info.ref).toBeDefined()
      expect(item!.category).toBe('technical')
      expect(item!.source).toBe('Pine')
      expect(item!.placement).toBe(info.overlay ? 'overlay' : 'pane')
      expect(item!.name).toMatch(/[一-鿿]/)
      expect(item!.name).toContain('Pine')
      expect(item!.summary).toMatch(/[一-鿿]/)
      expect(item!.description!.length).toBeGreaterThan(20)
    }
    expect(INDICATORS.filter((item) => item.source === 'Pine')).toHaveLength(20)
    expect(Object.keys(BUNDLED_SOURCES)).toHaveLength(20)
  })

  it('不是自带 Pine 的 ref 取不到源码', () => {
    expect(bundledPineSource('macd')).toBeUndefined()
    expect(bundledPineSource('pine')).toBeUndefined()
    expect(bundledPineSource('pine-nope')).toBeUndefined()
  })
})
