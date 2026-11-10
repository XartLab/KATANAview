// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig, resolveSettings, setSetting } from '../kit/config'
import { settingsObjects } from '../kit/settings-model'
import { canvasFields, canvasOptions, withOpacity } from './canvas-appearance'
import { chartSpec } from './spec'

const family = '"Inter Variable", "Inter", system-ui, sans-serif'
const theme = { ink: '#ede6d6', fontFamily: family }
const defaults = resolveSettings(chartSpec, {})

describe('画布设置 → 引擎选项', () => {
  it('网格线型、横线步长、竖线间隔、坐标轴背景与边框', () => {
    const options = (settings: Record<string, unknown>) => canvasOptions({ ...defaults, ...settings }, theme, '')
    expect(options({ gridStyle: 'dotted' }).gridStyle).toBe('dotted')
    expect(options({ gridStyle: 'wavy' }).gridStyle).toBe('solid')
    // 0、负数、不是数：按刻度自动（null）。
    expect(options({ gridStep: 2.5, gridBars: 10 })).toMatchObject({ gridStep: 2.5, gridBars: 10 })
    expect(options({ gridStep: 0, gridBars: 0 })).toMatchObject({ gridStep: null, gridBars: null })
    expect(options({ gridStep: -1, gridBars: 'abc' })).toMatchObject({ gridStep: null, gridBars: null })
    expect(options({ axisBackground: '#0000ff' }).colors.axisBackground).toBe('#0000ff')
    expect(options({ axisBorders: false }).axisBorders).toBe(false)
  })

  it('默认设置换成的选项，跟加这些设置之前图上画的一样（以前写死在 LiveChart 里的值）', () => {
    expect(canvasOptions(defaults, theme, 'SIM1, M5')).toEqual({
      colors: {
        grid: 'rgba(255,255,255,0.045)',
        crosshair: 'rgba(237,230,214,0.4)',
        crosshairAxisLabel: null,
        crosshairAxisLabelText: null,
        axisLine: 'rgba(255,255,255,0.08)',
        axisText: null,
        paneSeparator: 'rgba(255,255,255,0.08)',
        watermark: 'rgba(237,230,214,0.1)',
        axisBackground: null,
      },
      crosshair: { width: 1, style: 'dashed' },
      gridStyle: 'solid',
      gridStep: null,
      gridBars: null,
      axisBorders: true,
      font: `11px ${family}`,
      watermark: null,
    })
    // 空设置（老存档里没有这些键）也一样。
    expect(canvasOptions({}, theme, 'SIM1, M5')).toEqual(canvasOptions(defaults, theme, 'SIM1, M5'))
  })

  it('十字线：颜色留空用主题正文色，透明度写进颜色里；粗细取整进 1–4；线型三选一', () => {
    const options = (settings: Record<string, unknown>) => canvasOptions({ ...defaults, ...settings }, theme, '')
    expect(options({ crosshairOpacity: 70 }).colors.crosshair).toBe('rgba(237,230,214,0.7)')
    expect(options({ crosshairColor: '#ff8000', crosshairOpacity: 25 }).colors.crosshair).toBe('rgba(255,128,0,0.25)')
    expect(options({ crosshairWidth: 3, crosshairStyle: 'dotted' }).crosshair).toEqual({ width: 3, style: 'dotted' })
    expect(options({ crosshairStyle: 'solid' }).crosshair.style).toBe('solid')
    expect(options({ crosshairWidth: 2.6 }).crosshair.width).toBe(3)
    // 越界与不认识的值夹回范围、回到默认。
    expect(options({ crosshairWidth: 9 }).crosshair.width).toBe(4)
    expect(options({ crosshairWidth: 0 }).crosshair.width).toBe(1)
    expect(options({ crosshairOpacity: 150 }).colors.crosshair).toBe('rgba(237,230,214,1)')
    expect(options({ crosshairOpacity: -5 }).colors.crosshair).toBe('rgba(237,230,214,0)')
    expect(options({ crosshairStyle: 'zigzag' }).crosshair.style).toBe('dashed')
    expect(options({ crosshairOpacity: 'abc' }).colors.crosshair).toBe('rgba(237,230,214,0.4)')
  })

  it('网格：留空是白色，默认 4.5% 透明度（以前写死的 rgba(255,255,255,0.045)）；颜色与透明度写进同一个颜色', () => {
    const grid = (settings: Record<string, unknown>) =>
      canvasOptions({ ...defaults, ...settings }, theme, '').colors.grid
    expect(grid({})).toBe('rgba(255,255,255,0.045)')
    expect(grid({ gridColor: '#336699' })).toBe('rgba(51,102,153,0.045)')
    expect(grid({ gridOpacity: 20 })).toBe('rgba(255,255,255,0.2)')
    expect(grid({ gridColor: '#ff8000', gridOpacity: 12.5 })).toBe('rgba(255,128,0,0.125)')
    // 越界夹回 0–100，不是数就回到默认。
    expect(grid({ gridOpacity: 300 })).toBe('rgba(255,255,255,1)')
    expect(grid({ gridOpacity: -1 })).toBe('rgba(255,255,255,0)')
    expect(grid({ gridOpacity: 'abc' })).toBe('rgba(255,255,255,0.045)')
    // 网格的颜色不碰十字线、分隔线、坐标轴线。
    const { colors } = canvasOptions({ ...defaults, gridColor: '#336699', gridOpacity: 50 }, theme, '')
    expect(colors.crosshair).toBe('rgba(237,230,214,0.4)')
    expect(colors.paneSeparator).toBe('rgba(255,255,255,0.08)')
    expect(colors.axisLine).toBe('rgba(255,255,255,0.08)')
  })

  it('十字线标签：背景与文字色留空是 null（引擎里跟主题的标签色），设了原样给引擎；两个各管各的，不碰十字线的线色', () => {
    const colors = (settings: Record<string, unknown>) => canvasOptions({ ...defaults, ...settings }, theme, '').colors
    expect(colors({})).toMatchObject({ crosshairAxisLabel: null, crosshairAxisLabelText: null })
    expect(colors({ crosshairLabelBackground: '#112233' })).toMatchObject({
      crosshairAxisLabel: '#112233',
      crosshairAxisLabelText: null,
    })
    expect(colors({ crosshairLabelText: '#ffcc00' })).toMatchObject({
      crosshairAxisLabel: null,
      crosshairAxisLabelText: '#ffcc00',
    })
    expect(colors({ crosshairLabelBackground: '#112233', crosshairLabelText: '#ffcc00' }).crosshair).toBe(
      'rgba(237,230,214,0.4)',
    )
  })

  it('窗格分隔线：留空是白色，颜色与透明度只管分隔线，不动坐标轴线', () => {
    const { colors } = canvasOptions({ ...defaults, separatorColor: '#00ff00', separatorOpacity: 50 }, theme, '')
    expect(colors.paneSeparator).toBe('rgba(0,255,0,0.5)')
    expect(colors.axisLine).toBe('rgba(255,255,255,0.08)')
    expect(canvasOptions({ ...defaults, separatorOpacity: 30 }, theme, '').colors.paneSeparator).toBe(
      'rgba(255,255,255,0.3)',
    )
  })

  it('品种水印：打开且有字才给引擎；颜色留空用主题正文色，默认 10% 透明度', () => {
    const on = { ...defaults, watermark: true }
    expect(canvasOptions(on, theme, 'SIM1USDT.P, M5').watermark).toBe('SIM1USDT.P, M5')
    expect(canvasOptions(on, theme, '').watermark).toBeNull()
    expect(canvasOptions(defaults, theme, 'SIM1USDT.P, M5').watermark).toBeNull()
    expect(canvasOptions({ ...on, watermarkColor: '#336699', watermarkOpacity: 20 }, theme, 'X').colors.watermark).toBe(
      'rgba(51,102,153,0.2)',
    )
  })

  it('坐标轴文字：字号进字体串（取整、夹在 8–14px），文字色留空是 null（引擎里跟主题文字色），线色留空用引擎默认', () => {
    const options = (settings: Record<string, unknown>) => canvasOptions({ ...defaults, ...settings }, theme, '')
    expect(options({ scalesFontSize: 13 }).font).toBe(`13px ${family}`)
    expect(options({ scalesFontSize: 12.4 }).font).toBe(`12px ${family}`)
    expect(options({ scalesFontSize: 40 }).font).toBe(`14px ${family}`)
    expect(options({ scalesFontSize: 2 }).font).toBe(`8px ${family}`)
    expect(options({ scalesTextColor: '#abcdef' }).colors.axisText).toBe('#abcdef')
    expect(options({ scalesTextColor: '' }).colors.axisText).toBeNull()
    expect(options({ scalesLineColor: '#123456' }).colors.axisLine).toBe('#123456')
  })

  it('颜色加透明度：#rrggbb 写成 rgba，别的写法交给 color-mix', () => {
    expect(withOpacity('#ede6d6', 40)).toBe('rgba(237,230,214,0.4)')
    expect(withOpacity('#FFFFFF', 8)).toBe('rgba(255,255,255,0.08)')
    expect(withOpacity('oklch(0.9 0.02 90)', 40)).toBe('color-mix(in srgb, oklch(0.9 0.02 90) 40%, transparent)')
    expect(canvasOptions(defaults, { ...theme, ink: 'oklch(0.9 0.02 90)' }, '').colors.crosshair).toContain('color-mix')
  })
})

describe('画布设置页', () => {
  it('设置主页有「画布」一节，字段是 canvasFields 加最后的两组图上按钮；键不跟别的设置重名，默认值都在字段的范围里', () => {
    const page = settingsObjects(chartSpec, emptyConfig(), () => '')[0]
    const section = page.tabs.find((item) => item.id === 'canvas')!
    expect(section.name).toBe('画布')
    // 版面重排后画布字段按组摆（背景、网格、十字线…），页里要有按钮与滚轮这一组，canvasFields 的每个键在设置窗里都有位置。
    const shown = section.groups.flatMap((group) => group.fields).map((field) => field.key)
    expect(shown).toEqual(
      expect.arrayContaining(['gridColor', 'crosshairColor', 'navButtons', 'paneButtons', 'wheelMode']),
    )
    const all = page.tabs.flatMap((item) => item.groups.flatMap((group) => group.fields)).map((field) => field.key)
    for (const field of canvasFields) expect(all).toContain(field.key)
    const keys = chartSpec.fields.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const field of canvasFields)
      if (field.type === 'number') expect(field.default).toBeGreaterThanOrEqual(field.min ?? -Infinity)
    // 网格透明度的默认 4.5% 不是整数，字段得允许半档的步进。
    expect(canvasFields.find((field) => field.key === 'gridOpacity')).toMatchObject({ default: 4.5, step: 0.5 })
  })

  it('改设置存得进去（夹在范围里），非法的线型被拒', () => {
    const config = emptyConfig()
    const wide = setSetting(chartSpec, config, 'crosshairWidth', 9)
    expect(typeof wide === 'string' ? wide : wide.settings).toEqual({ crosshairWidth: 4 })
    const color = setSetting(chartSpec, config, 'watermarkColor', '#336699')
    expect(typeof color === 'string' ? color : color.settings).toEqual({ watermarkColor: '#336699' })
    expect(setSetting(chartSpec, config, 'crosshairStyle', 'zigzag')).toContain('不合法')
    // 设成默认值就不再存（设置只存与默认值不同的项）。
    expect(setSetting(chartSpec, config, 'crosshairWidth', 1)).toBe(config)
  })
})
