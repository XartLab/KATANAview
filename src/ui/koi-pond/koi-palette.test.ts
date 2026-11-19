// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vite-plus/test'
import { paletteFrom, parseColor, type PondTokens } from './koi-palette'

const css = readFileSync(createRequire(import.meta.url).resolve('@katana-ui/tokens/tokens.css'), 'utf8')

/** 从生成的 tokens.css 里取某个主题的变量：默认主题 Graphite 在 `:root`，Console 是 `:root[data-theme='console']` 里的覆盖（KatanaUI#58）。 */
function blockVars(selector: string) {
  const start = css.indexOf(`${selector} {`)
  const body = start < 0 ? '' : css.slice(start, css.indexOf('\n}', start))
  return new Map([...body.matchAll(/^\s*(--[\w-]+):\s*(.+);$/gm)].map((m) => [m[1], m[2]]))
}
function themeVars(selector: string) {
  return selector === ':root' ? blockVars(':root') : new Map([...blockVars(':root'), ...blockVars(selector)])
}

function tokensOf(selector: string): PondTokens {
  const vars = themeVars(selector)
  const color = (name: string) => {
    const parsed = parseColor(vars.get(name) ?? '')
    if (!parsed) throw new Error(`${selector} 里没有可解析的 ${name}`)
    return parsed
  }
  return {
    bg000: color('--bg-000'),
    bg100: color('--bg-100'),
    ink100: color('--ink-100'),
    ink200: color('--ink-200'),
    ink300: color('--ink-300'),
    red: color('--signal-red'),
    orange: color('--signal-orange'),
    amber: color('--signal-amber'),
  }
}

describe('parseColor', () => {
  it('认 #rgb、#rrggbb、#rrggbbaa 与 rgb() / rgba()，认不出来返回 null', () => {
    expect(parseColor('#fa0')).toEqual([255, 170, 0])
    expect(parseColor(' #EDE6D6 ')).toEqual([237, 230, 214])
    expect(parseColor('#ede6d680')).toEqual([237, 230, 214])
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30])
    expect(parseColor('rgba(10 20 30 / 0.5)')).toEqual([10, 20, 30])
    expect(parseColor('')).toBeNull()
    expect(parseColor('var(--x)')).toBeNull()
  })
})

describe('锦鲤池配色', () => {
  const console_ = paletteFrom(tokensOf(":root[data-theme='console']"))
  const graphite = paletteFrom(tokensOf(':root'))

  it('白、红、黑是互不相同的数组对象（渲染器按引用认斑纹）', () => {
    for (const palette of [console_, graphite]) {
      expect(new Set([palette.white, palette.red, palette.black, palette.karasu]).size).toBe(4)
      expect(palette.hi).toHaveLength(6)
      expect(palette.gold).toHaveLength(6)
    }
  })

  it('乌鲤的黑比普通的黑斑暗得多、远比鱼身白暗：两个主题都是', () => {
    const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    for (const palette of [console_, graphite]) {
      expect(luma(palette.karasu)).toBeLessThan(luma(palette.black) * 0.85)
      expect(luma(palette.karasu)).toBeLessThan(luma(palette.white) * 0.35)
    }
  })

  it('鱼身白、红斑、水、背景直接是 token 的值，两个主题各是各的', () => {
    const c = tokensOf(":root[data-theme='console']")
    const g = tokensOf(':root')
    expect(console_.white).toEqual(c.ink100)
    expect(console_.red).toEqual(c.orange)
    expect(console_.bg).toEqual(c.bg100)
    expect(graphite.white).toEqual(g.ink100)
    expect(graphite.red).toEqual(g.orange)
    expect(graphite.bg).toEqual(g.bg100)
    expect(console_.white).not.toEqual(graphite.white)
    expect(console_.red).not.toEqual(graphite.red)
    expect(console_.gold[3]).toEqual(c.amber)
  })

  it('红斑与金鲤的渐变由暗到亮', () => {
    const luma = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    for (const palette of [console_, graphite]) {
      for (const ramp of [palette.hi, palette.gold]) {
        const l = ramp.map(luma)
        expect(l).toEqual([...l].sort((a, b) => a - b))
        expect(l[5] - l[0]).toBeGreaterThan(80)
      }
    }
  })
})
