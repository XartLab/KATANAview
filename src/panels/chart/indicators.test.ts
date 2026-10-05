import { describe, expect, it } from 'vitest'
import { INDICATOR_CATEGORIES, INDICATORS, PRESETS, indicatorDef, requirementOf, searchIndicators } from './indicators'

describe('指标注册表', () => {
  it('ref 唯一，分类都有中文名', () => {
    expect(new Set(INDICATORS.map((item) => item.ref)).size).toBe(INDICATORS.length)
    const categories = new Set(INDICATOR_CATEGORIES.map(([id]) => id))
    for (const item of INDICATORS) expect(categories.has(item.category)).toBe(true)
  })

  it('常用组合只引用存在的指标', () => {
    for (const preset of PRESETS) for (const ref of preset.refs) expect(indicatorDef(ref), `${preset.id} → ${ref}`).toBeDefined()
  })

  it('数据需求：技术指标不需要，盘口要 L2，持仓量单列', () => {
    expect(requirementOf(indicatorDef('rsi')!)).toBeNull()
    expect(requirementOf(indicatorDef('dom-power')!)).toBe('L2')
    expect(requirementOf(indicatorDef('cvd')!)).toBe('逐笔')
    expect(requirementOf(indicatorDef('open-interest')!)).toBe('持仓量')
  })
})

describe('搜索', () => {
  it('中文名命中排在别名命中前面，名称开头命中最前', () => {
    const hits = searchIndicators('delta')
    expect(hits[0].item.ref).toBe('delta')
    expect(hits[0].alias).toBe(false)
    const cvd = hits.find((hit) => hit.item.ref === 'cvd')
    expect(cvd?.alias).toBe(true)
  })

  it('英文全名也能搜到中文名的指标', () => {
    expect(searchIndicators('bollinger').map((hit) => hit.item.ref)).toEqual(['bollinger'])
    expect(searchIndicators('布林').map((hit) => hit.item.ref)).toEqual(['bollinger'])
  })

  it('空查询返回整个池子', () => {
    expect(searchIndicators('  ')).toHaveLength(INDICATORS.length)
  })
})
